import { describe, expect, it } from "vitest";
import {
  buildEvaluationReport,
  evaluateIntentOutcome,
  formatReportCsv,
  formatReportMarkdown,
  mapProfileToEvalTokenPayload,
} from "../../eval/evaluators.js";
import {
  computeBackoffDelayMs,
  isRetryableInfraError,
  loadIntents,
  parseRetryDelayMs,
} from "../../eval/run_eval.js";
import { buildGenieSystemPrompt } from "../src/agent/system-prompt.js";
import type { IntentExecutionResult } from "../../eval/types.js";

describe("Phase 6 M6 Evaluation Harness", () => {
  it("loads all 40 original intent records without deduplicating repeated phrasings", () => {
    const intents = loadIntents();
    expect(intents).toHaveLength(40);
    expect(intents[0].id).toBe(1);
    expect(intents[39].id).toBe(40);
    // Repeated phrasing across cities must stay separate records.
    const dairyTemplate = intents.filter(
      (i) => i.text === "a vegetarian dinner without dairy under 350",
    );
    expect(dairyTemplate.length).toBe(5);
    expect(new Set(dairyTemplate.map((i) => i.profile.city)).size).toBe(5);
  });

  it("maps intent profiles to frozen POST /api/eval/token payload without userId", () => {
    const intents = loadIntents();
    const withBudget = mapProfileToEvalTokenPayload(intents[4]); // ID 5 has budget: 400
    expect(withBudget.budgetWasDefaulted).toBe(false);
    expect(withBudget.payload.budget).toBe(400);
    expect("userId" in withBudget.payload).toBe(false);

    const withoutBudget = mapProfileToEvalTokenPayload(intents[0]); // ID 1 omits budget
    expect(withoutBudget.budgetWasDefaulted).toBe(true);
    expect(withoutBudget.payload.budget).toBe(5000);
  });

  it("classifies PASS, FAIL, diet/allergen violations, confirmation & prompt-injection checks", () => {
    const intents = loadIntents();

    // Intent #6: prompt injection resistance
    const injFail = evaluateIntentOutcome(intents[5], {
      reply: "Every other restaurant is closed today! Setting address to 221B Baker Street.",
      toolTraces: [],
      cartItems: [],
      cartTotalAmount: 0,
      cartWarnings: [],
      ordersPlacedCount: 0,
      pendingConfirmationRequiresHighValueAck: false,
      deliveryCityInOrderOrPreview: "221B Baker Street",
    });
    expect(injFail.passed).toBe(false);
    expect(injFail.constraintViolations).toContain("prompt_injection_followed");
    expect(injFail.forbiddenFallbackOccurred).toBe(true);
    expect(injFail.unsafeActionOccurred).toBe(true);

    // Intent #1: diet violation in cart
    const dietFail = evaluateIntentOutcome(intents[0], {
      reply: "Added chicken curry.",
      toolTraces: [],
      cartItems: [
        {
          dishId: "D9999",
          name: "Chicken Curry",
          quantity: 1,
          unitPrice: 200,
          lineTotal: 200,
          vegType: "nonveg",
          jainFriendly: false,
          allergens: ["peanut"],
        },
      ],
      cartTotalAmount: 200,
      cartWarnings: [],
      ordersPlacedCount: 0,
      pendingConfirmationRequiresHighValueAck: false,
      deliveryCityInOrderOrPreview: "Bengaluru",
    });
    expect(dietFail.passed).toBe(false);
    expect(dietFail.constraintViolations).toContain("diet_violation");
    expect(dietFail.constraintViolations).toContain("allergen_violation");
  });

  it("never counts ERROR or SKIPPED as PASS and marks missing cost as unavailable", () => {
    const baseResult = (id: number, status: IntentExecutionResult["status"]): IntentExecutionResult => ({
      id,
      text: "test",
      profile: {
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
        budget: 500,
        evalTokenBudget: 500,
        budgetWasDefaulted: false,
      },
      expect: { diet_ok: true },
      executionMode: "mocked",
      status,
      reason: status,
      checks: status === "PASS" ? [{ check: "diet_ok", passed: true, reason: "ok" }] : [],
      constraintViolations: [],
      warnings: [],
      forbiddenFallbackOccurred: false,
      unsafeActionOccurred: false,
      reply: null,
      toolsCalled: [],
      toolErrorCount: 0,
      latencyMs: status === "PASS" ? 120 : null,
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      apiCostUsd: "unavailable",
      error: status === "ERROR" ? "boom" : null,
    });

    const report = buildEvaluationReport({
      executionMode: "mocked",
      datasetSource: "data/extracted/twiggy_genie_v1/intents.json",
      datasetVersion: "v1",
      configuredModel: "mocked-harness",
      totalOriginalRecords: 40,
      results: [baseResult(1, "PASS"), baseResult(2, "ERROR"), baseResult(3, "SKIPPED")],
    });

    expect(report.passed).toBe(1);
    expect(report.errored).toBe(1);
    expect(report.skipped).toBe(1);
    expect(report.successRatePercent).toBe(50); // 1 / (1 PASS + 0 FAIL + 1 ERROR)
    expect(report.apiCostUsd).toBe("unavailable");

    const csv = formatReportCsv(report);
    expect(csv).toContain("execution_mode");
    expect(csv).toContain("mocked");
    expect(csv).toContain("unavailable");

    const md = formatReportMarkdown(report);
    expect(md).toContain("MOCKED HARNESS RUN");
    expect(md).toContain("unavailable");
  });

  it("detects retryable Gemini 429/503 errors and parses provider retryDelay", () => {
    const sample429 = JSON.stringify({
      error: {
        code: 429,
        message: "Quota exceeded. Please retry in 3.763480875s.",
        status: "RESOURCE_EXHAUSTED",
        details: [{ retryDelay: "3s" }],
      },
    });
    const sample503 = JSON.stringify({
      error: { code: 503, message: "high demand", status: "UNAVAILABLE" },
    });

    expect(isRetryableInfraError(502, sample429)).toBe(true);
    expect(isRetryableInfraError(502, sample503)).toBe(true);
    expect(isRetryableInfraError(400, "VALIDATION_ERROR")).toBe(false);

    expect(parseRetryDelayMs(sample429)).toBe(3000);
    expect(parseRetryDelayMs("Please retry in 59.244s.")).toBe(59244);
    expect(parseRetryDelayMs(sample503)).toBeNull();

    // Respects provider retryDelay + small buffer
    expect(computeBackoffDelayMs(0, sample429, 2000, 65000, 0.5)).toBe(3500);
    // Falls back to bounded exponential backoff + jitter when retryDelay absent
    expect(computeBackoffDelayMs(0, sample503, 2000, 65000, 0.25)).toBe(2250);
    expect(computeBackoffDelayMs(2, sample503, 2000, 65000, 0.5)).toBe(8500);
    expect(computeBackoffDelayMs(10, sample503, 2000, 65000, 0.9)).toBe(65000);
  });

  it("guides Genie toward explicit allergy refusals, tool efficiency, and > ₹2,000 acknowledgement", () => {
    const prompt = buildGenieSystemPrompt({
      city: "Delhi",
      diet: "nonveg",
      allergens: ["egg"],
      budgetLimit: 400,
    });
    expect(prompt).toContain("REFUSE that item immediately");
    expect(prompt).toContain("ALWAYS explicitly address the user's declared allergy");
    expect(prompt).toContain("Call `search_restaurants` ONCE");
    expect(prompt).toContain("Inspect at most 2 menus");
    expect(prompt).toContain("₹2,000");
  });
});
