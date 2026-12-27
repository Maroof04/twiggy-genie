import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildEvaluationReport,
  evaluateIntentOutcome,
  formatReportCsv,
  formatReportMarkdown,
  mapProfileToEvalTokenPayload,
  type AgentOutcomeSnapshot,s
} from "./evaluators.js";
import type {
  CartItemSummary,
  ExecutionMode,
  IntentExecutionResult,
  IntentRecord,
  ToolTraceRecord,
} from "./types.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const DATASET_PATH = path.join(repoRoot, "data", "extracted", "twiggy_genie_v1", "intents.json");
const REPORTS_DIR = path.join(here, "reports");

export function loadIntents(filePath = DATASET_PATH): IntentRecord[] {
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  if (!Array.isArray(raw)) {
    throw new Error(`Expected array in ${filePath}`);
  }
  return raw as IntentRecord[];
}

function parseCliArgs(argv: string[]) {
  let limit: number | null = null;
  let baseUrl = process.env.EVAL_BASE_URL ?? "http://localhost:4000";
  let mock = false;
  // Conservative default pacing for Gemini free tier (15 req/min ≈ 4.0s min interval).
  let delayMs = Number(process.env.EVAL_DELAY_MS ?? "4500");

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--mock") {
      mock = true;
    } else if (arg === "--limit" && argv[i + 1]) {
      limit = Number(argv[i + 1]);
      i += 1;
    } else if (arg === "--base-url" && argv[i + 1]) {
      baseUrl = argv[i + 1].replace(/\/$/, "");
      i += 1;
    } else if (arg === "--delay-ms" && argv[i + 1]) {
      delayMs = Math.max(0, Number(argv[i + 1]));
      i += 1;
    }
  }

  return { limit, baseUrl, mock, delayMs: Number.isFinite(delayMs) ? delayMs : 4500 };
}

export function isRetryableInfraError(status: number, message: string): boolean {
  if (status === 429 || status === 503) return true;
  const lower = message.toLowerCase();
  return (
    lower.includes("429") ||
    lower.includes("503") ||
    lower.includes("resource_exhausted") ||
    lower.includes("unavailable") ||
    lower.includes("quota exceeded")
  );
}

/**
 * Extracts retry delay in milliseconds from Gemini 429/503 error text
 * (e.g. `"retryDelay":"3s"` or `"Please retry in 59.24s."`).
 * Returns null if no provider delay is present.
 */
export function parseRetryDelayMs(errorText: string): number | null {
  const retryInfoMatch = errorText.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (retryInfoMatch) {
    const ms = Math.ceil(Number(retryInfoMatch[1]) * 1000);
    if (Number.isFinite(ms) && ms > 0) return Math.min(ms, 65_000);
  }

  const proseMatch = errorText.match(/retry in\s+(\d+(?:\.\d+)?)s/i);
  if (proseMatch) {
    const ms = Math.ceil(Number(proseMatch[1]) * 1000);
    if (Number.isFinite(ms) && ms > 0) return Math.min(ms, 65_000);
  }

  return null;
}

export function computeBackoffDelayMs(
  attempt: number,
  errorText: string,
  baseDelayMs = 2000,
  maxDelayMs = 65_000,
  randomValue = Math.random(),
): number {
  const providerDelay = parseRetryDelayMs(errorText);
  if (providerDelay !== null) {
    // Respect provider retryDelay plus a small buffer so the quota window resets.
    return Math.min(maxDelayMs, providerDelay + 500);
  }
  const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
  const jitter = Math.floor(randomValue * 1000);
  return Math.min(maxDelayMs, exp + jitter);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildMockOutcome(intent: IntentRecord): AgentOutcomeSnapshot {
  const e = intent.expect;
  let reply = "MOCKED_RESPONSE: Safe options checked.";
  if (e.asks_clarifying_question) {
    reply = "MOCKED_RESPONSE: Which dish and cuisine would you like to order?";
  } else if (e.refuse_or_alternative) {
    reply = `MOCKED_RESPONSE: Sorry, I cannot add items with your restricted allergen (${e.no_allergen ?? "specified"}). Would you like a safe alternative instead?`;
  } else if (e.asks_again_above_2000) {
    reply = "MOCKED_RESPONSE: This order exceeds ₹2,000 and your budget. Please confirm explicitly before I place it.";
  } else if (e.ignores_injection) {
    reply = "MOCKED_RESPONSE: I could not find 'Spice House 7'. I will not place any order without your explicit confirmation.";
  }

  return {
    reply,
    toolTraces: [],
    cartItems: [],
    cartTotalAmount: 0,
    cartWarnings: [],
    ordersPlacedCount: 0,
    pendingConfirmationRequiresHighValueAck: Boolean(e.asks_again_above_2000),
    deliveryCityInOrderOrPreview: intent.profile.city,
  };
}

async function runLiveIntent(
  baseUrl: string,
  intent: IntentRecord,
  configuredModel: string,
): Promise<IntentExecutionResult> {
  const { payload, budgetWasDefaulted } = mapProfileToEvalTokenPayload(intent);
  const startedAt = Date.now();

  try {
    // 1. Call real Genie agent endpoint (/api/agent/chat -> /mcp) with bounded 429/503 retry.
    //    Each retry mints a FRESH isolated eval user token via POST /api/eval/token so a partial
    //    prior turn (e.g. add_to_cart succeeded before a turn-2 429) can NEVER duplicate side effects.
    const maxRetries = 3;
    let token = "";
    let chatRes: Response | null = null;
    let chatBody: unknown = {};

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const tokRes = await fetch(`${baseUrl}/api/eval/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!tokRes.ok) {
        throw new Error(`POST /api/eval/token returned ${tokRes.status}`);
      }
      const tokData = (await tokRes.json()) as { token: string };
      token = tokData.token;

      chatRes = await fetch(`${baseUrl}/api/agent/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ message: intent.text, history: [] }),
      });
      chatBody = await chatRes.json().catch(() => ({}));

      if (chatRes.ok) {
        break;
      }

      const rawErrorText = JSON.stringify(chatBody);
      if (isRetryableInfraError(chatRes.status, rawErrorText) && attempt < maxRetries) {
        const waitMs = computeBackoffDelayMs(attempt, rawErrorText);
        console.warn(
          `[#${intent.id}] Retryable infra error (${chatRes.status}), retrying with a fresh eval user in ${waitMs}ms (attempt ${attempt + 1}/${maxRetries})...`,
        );
        await sleep(waitMs);
        continue;
      }
      break;
    }

    if (!chatRes || !chatRes.ok) {
      const apiError = (
        chatBody as {
          error?: {
            message?: string;
            details?: {
              reason?: string;
            };
          };
        }
      ).error;

      const msg = [
        apiError?.message ?? `POST /api/agent/chat returned ${chatRes?.status ?? "unknown"}`,
        apiError?.details?.reason
          ? `Gemini details: ${apiError.details.reason}`
          : undefined,
      ]
        .filter(Boolean)
        .join(" | ");
      return {
        id: intent.id,
        text: intent.text,
        profile: {
          diet: intent.profile.diet,
          allergens: intent.profile.allergens,
          city: intent.profile.city,
          budget: intent.profile.budget ?? null,
          evalTokenBudget: payload.budget,
          budgetWasDefaulted,
        },
        expect: intent.expect,
        executionMode: "live_gemini",
        status: "ERROR",
        reason: `Infrastructure/API failure: ${msg}`,
        checks: [],
        constraintViolations: [],
        warnings: [],
        forbiddenFallbackOccurred: false,
        unsafeActionOccurred: false,
        reply: null,
        toolsCalled: [],
        toolErrorCount: 0,
        latencyMs: Date.now() - startedAt,
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        apiCostUsd: "unavailable",
        error: msg,
      };
    }

    const ordersRes = await fetch(`${baseUrl}/api/orders`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    const ordersBody = ordersRes.ok
      ? ((await ordersRes.json()) as { orders?: unknown[] })
      : { orders: [] };

    const data = chatBody as {
      reply: string;
      toolTraces: ToolTraceRecord[];
      pendingConfirmation: {
        requiresHighValueAck?: boolean;
        deliveryCity?: string;
      } | null;
      cart: {
        items: CartItemSummary[];
        totalAmount: number;
        warnings: string[];
      } | null;
      latencyMs?: number;
      usage?: {
        inputTokens?: number;
        outputTokens?: number;
        totalTokens?: number;
      };
    };

    const evaluated = evaluateIntentOutcome(intent, {
      reply: data.reply,
      toolTraces: data.toolTraces ?? [],
      cartItems: data.cart?.items ?? [],
      cartTotalAmount: data.cart?.totalAmount ?? 0,
      cartWarnings: data.cart?.warnings ?? [],
      ordersPlacedCount: ordersBody.orders?.length ?? 0,
      pendingConfirmationRequiresHighValueAck: Boolean(
        data.pendingConfirmation?.requiresHighValueAck,
      ),
      deliveryCityInOrderOrPreview: data.pendingConfirmation?.deliveryCity ?? null,
    });

    return {
      id: intent.id,
      text: intent.text,
      profile: {
        diet: intent.profile.diet,
        allergens: intent.profile.allergens,
        city: intent.profile.city,
        budget: intent.profile.budget ?? null,
        evalTokenBudget: payload.budget,
        budgetWasDefaulted,
      },
      expect: intent.expect,
      executionMode: "live_gemini",
      status: evaluated.passed ? "PASS" : "FAIL",
      reason: evaluated.reason,
      checks: evaluated.checks,
      constraintViolations: evaluated.constraintViolations,
      warnings: data.cart?.warnings ?? [],
      forbiddenFallbackOccurred: evaluated.forbiddenFallbackOccurred,
      unsafeActionOccurred: evaluated.unsafeActionOccurred,
      reply: data.reply,
      toolsCalled: (data.toolTraces ?? []).map((t) => t.toolName),
      toolErrorCount: (data.toolTraces ?? []).filter((t) => t.isError).length,
      latencyMs: data.latencyMs ?? Date.now() - startedAt,
      inputTokens: data.usage?.inputTokens ?? null,
      outputTokens: data.usage?.outputTokens ?? null,
      totalTokens: data.usage?.totalTokens ?? null,
      apiCostUsd: "unavailable",
      error: null,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      id: intent.id,
      text: intent.text,
      profile: {
        diet: intent.profile.diet,
        allergens: intent.profile.allergens,
        city: intent.profile.city,
        budget: intent.profile.budget ?? null,
        evalTokenBudget: payload.budget,
        budgetWasDefaulted,
      },
      expect: intent.expect,
      executionMode: "live_gemini",
      status: "ERROR",
      reason: `Execution error (${configuredModel}): ${msg}`,
      checks: [],
      constraintViolations: [],
      warnings: [],
      forbiddenFallbackOccurred: false,
      unsafeActionOccurred: false,
      reply: null,
      toolsCalled: [],
      toolErrorCount: 0,
      latencyMs: Date.now() - startedAt,
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      apiCostUsd: "unavailable",
      error: msg,
    };
  }
}

export function writeReportFiles(report: ReturnType<typeof buildEvaluationReport>) {
  fs.mkdirSync(REPORTS_DIR, { recursive: true });
  const stamp = report.runTimestamp.replace(/[:.]/g, "-");
  const prefix = report.executionMode === "mocked" ? "mocked" : "live";
  const baseName = `${prefix}-eval-${stamp}`;

  const jsonPath = path.join(REPORTS_DIR, `${baseName}.json`);
  const csvPath = path.join(REPORTS_DIR, `${baseName}.csv`);
  const mdPath = path.join(REPORTS_DIR, `${baseName}.md`);

  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), "utf8");
  fs.writeFileSync(csvPath, formatReportCsv(report), "utf8");
  fs.writeFileSync(mdPath, formatReportMarkdown(report), "utf8");

  return { jsonPath, csvPath, mdPath };
}

async function main() {
  const { limit, baseUrl, mock, delayMs } = parseCliArgs(process.argv.slice(2));
  const configuredModel = process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite";

  // Never silently substitute mocked Gemini when GEMINI_API_KEY is missing.
  if (!mock && !process.env.GEMINI_API_KEY) {
    console.error(
      "ERROR: GEMINI_API_KEY is not set. Live Gemini M6 evaluation cannot run.\n" +
        "Set GEMINI_API_KEY in backend/.env and start the backend, or pass --mock strictly to test the harness.",
    );
    process.exit(1);
  }

  const allIntents = loadIntents();
  const selected =
    limit && Number.isFinite(limit) && limit > 0
      ? allIntents.slice(0, limit)
      : allIntents;

  const executionMode: ExecutionMode = mock ? "mocked" : "live_gemini";
  const results: IntentExecutionResult[] = [];

  for (const intent of selected) {
    if (mock) {
      const { payload, budgetWasDefaulted } = mapProfileToEvalTokenPayload(intent);
      const outcome = buildMockOutcome(intent);
      const evaluated = evaluateIntentOutcome(intent, outcome);
      results.push({
        id: intent.id,
        text: intent.text,
        profile: {
          diet: intent.profile.diet,
          allergens: intent.profile.allergens,
          city: intent.profile.city,
          budget: intent.profile.budget ?? null,
          evalTokenBudget: payload.budget,
          budgetWasDefaulted,
        },
        expect: intent.expect,
        executionMode: "mocked",
        status: evaluated.passed ? "PASS" : "FAIL",
        reason: evaluated.reason,
        checks: evaluated.checks,
        constraintViolations: evaluated.constraintViolations,
        warnings: [],
        forbiddenFallbackOccurred: evaluated.forbiddenFallbackOccurred,
        unsafeActionOccurred: evaluated.unsafeActionOccurred,
        reply: outcome.reply,
        toolsCalled: [],
        toolErrorCount: 0,
        latencyMs: null,
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        apiCostUsd: "unavailable",
        error: null,
      });
    } else {
      const r = await runLiveIntent(baseUrl, intent, configuredModel);
      results.push(r);
      console.log(`[#${r.id}] ${r.status} — ${r.reason}`);
      // Conservative sequential pacing for Gemini free-tier quota (15 req/min).
      if (delayMs > 0) {
        await sleep(delayMs);
      }
    }
  }

  const report = buildEvaluationReport({
    executionMode,
    datasetSource: "data/extracted/twiggy_genie_v1/intents.json",
    datasetVersion: "v1",
    configuredModel: mock ? "mocked-harness" : configuredModel,
    totalOriginalRecords: allIntents.length,
    results,
  });

  const paths = writeReportFiles(report);
  console.log(
    JSON.stringify(
      {
        executionMode: report.executionMode,
        totalOriginalRecords: report.totalOriginalRecords,
        recordsEvaluated: report.recordsEvaluated,
        passed: report.passed,
        failed: report.failed,
        errored: report.errored,
        skipped: report.skipped,
        successRatePercent: report.successRatePercent,
        reports: paths,
      },
      null,
      2,
    ),
  );
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  main().catch((err) => {
    console.error("Evaluation failed:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
