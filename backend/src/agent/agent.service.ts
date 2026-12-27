import { GoogleGenAI, type Content, type Part } from "@google/genai";
import { env } from "../config/env.js";
import { viewCart } from "../services/cart.service.js";
import { getUserProfile } from "../services/profile.service.js";
import { AppError } from "../utils/errors.js";
import type { AgentChatRequest } from "../validators/agent.validators.js";
import { connectToTwiggyMcp, resolveMcpServerUrl } from "./mcp-client.js";
import { buildGenieSystemPrompt } from "./system-prompt.js";
import { GENIE_TOOL_DECLARATIONS } from "./tool-declarations.js";

const MAX_TOOL_ITERATIONS = 6;
const MAX_HISTORY_MESSAGES = 12;

const ALLOWED_TOOL_NAMES = new Set(
  GENIE_TOOL_DECLARATIONS.map((t) => t.name).filter((n): n is string => Boolean(n)),
);

export interface ToolTraceEntry {
  id: string;
  toolName: string;
  args: Record<string, unknown>;
  isError: boolean;
  latencyMs: number;
  result: unknown;
}

export interface AgentTokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface GenieChatResponse {
  reply: string;
  toolTraces: ToolTraceEntry[];
  pendingConfirmation: unknown | null;
  cart: Awaited<ReturnType<typeof viewCart>> | null;
  latencyMs: number;
  usage: AgentTokenUsage;
  model: string;
}

export interface GeminiLikeClient {
  models: {
    generateContent: (params: {
      model: string;
      contents: Content[];
      config: Record<string, unknown>;
    }) => Promise<{
      candidates?: Array<{
        content?: Content;
      }>;
      text?: string;
      functionCalls?: Array<{
        id?: string;
        name?: string;
        args?: Record<string, unknown>;
      }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      };
    }>;
  };
}

export interface RunGenieChatOptions {
  userId: string;
  bearerToken: string;
  input: AgentChatRequest;
  mcpServerUrl?: string;
  geminiClient?: GeminiLikeClient;
  model?: string;
}

function defaultGeminiClient(): GoogleGenAI {
  if (!env.GEMINI_API_KEY) {
    throw new AppError(
      503,
      "GEMINI_NOT_CONFIGURED",
      "GEMINI_API_KEY is not configured on the server. Add it to backend/.env to enable Genie chat.",
    );
  }
  return new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
}

function parseToolPayload(raw: unknown): unknown {
  if (raw && typeof raw === "object" && "content" in raw) {
    const content = (raw as { content?: Array<{ type?: string; text?: string }> }).content;
    const text = content?.[0]?.text;
    if (typeof text === "string") {
      try {
        return JSON.parse(text);
      } catch {
        return { text };
      }
    }
  }
  return raw;
}

/**
 * Orchestrates a single Genie chat turn using @google/genai directly and
 * invokes all 8 commerce tools exclusively through the remote MCP server (/mcp).
 */
export async function runGenieChat(
  options: RunGenieChatOptions,
): Promise<GenieChatResponse> {
  const startedAt = Date.now();
  const model = options.model ?? env.GEMINI_MODEL;
  const ai = options.geminiClient ?? (defaultGeminiClient() as unknown as GeminiLikeClient);

  const profile = await getUserProfile(options.userId);
  const systemInstruction = buildGenieSystemPrompt({
    city: profile.city,
    diet: profile.diet,
    allergens: profile.allergens,
    budgetLimit: profile.budget,
  });

  // Build bounded conversation history.
  const recentHistory = options.input.history.slice(-MAX_HISTORY_MESSAGES);
  const contents: Content[] = recentHistory.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));
  contents.push({
    role: "user",
    parts: [{ text: options.input.message }],
  });

  const mcpUrl = options.mcpServerUrl ?? resolveMcpServerUrl();
  const mcp = await connectToTwiggyMcp(options.bearerToken, mcpUrl).catch((err) => {
    throw new AppError(
      502,
      "MCP_CONNECTION_ERROR",
      "Failed to connect to the Twiggy MCP server.",
      { reason: err instanceof Error ? err.message : String(err) },
    );
  });

  const toolTraces: ToolTraceEntry[] = [];
  let pendingConfirmation: unknown | null = null;
  const usage: AgentTokenUsage = {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
  };
  let finalReply = "";

  try {
    for (let step = 0; step < MAX_TOOL_ITERATIONS; step += 1) {
      let response;
      try {
        response = await ai.models.generateContent({
          model,
          contents,
          config: {
            systemInstruction,
            tools: [{ functionDeclarations: GENIE_TOOL_DECLARATIONS }],
            temperature: 0.2,
          },
        });
      } catch (err) {
        if (err instanceof AppError) throw err;
        throw new AppError(
          502,
          "GEMINI_API_ERROR",
          "Gemini API failed to generate a response.",
          { reason: err instanceof Error ? err.message : String(err) },
        );
      }

      if (response.usageMetadata) {
        usage.inputTokens += response.usageMetadata.promptTokenCount ?? 0;
        usage.outputTokens += response.usageMetadata.candidatesTokenCount ?? 0;
        usage.totalTokens +=
          response.usageMetadata.totalTokenCount ??
          (response.usageMetadata.promptTokenCount ?? 0) +
            (response.usageMetadata.candidatesTokenCount ?? 0);
      }

      const candidateContent = response.candidates?.[0]?.content;
      const functionCalls =
        response.functionCalls ??
        candidateContent?.parts
          ?.filter((p) => Boolean(p.functionCall))
          .map((p) => p.functionCall!) ??
        [];

      if (functionCalls.length === 0) {
        finalReply =
          response.text?.trim() ||
          candidateContent?.parts
            ?.map((p) => p.text ?? "")
            .join("")
            .trim() ||
          "I couldn't generate a response. Please try rephrasing your request.";
        break;
      }

      // Preserve model's function-call turn in conversation contents.
      if (candidateContent) {
        contents.push(candidateContent);
      } else {
        contents.push({
          role: "model",
          parts: functionCalls.map((fc) => ({
            functionCall: {
              id: fc.id,
              name: fc.name,
              args: fc.args ?? {},
            },
          })),
        });
      }

      const functionResponseParts: Part[] = [];
      for (const call of functionCalls) {
        const callId = call.id ?? `call_${step}_${functionResponseParts.length}`;
        const toolName = call.name ?? "";
        const toolArgs = (call.args ?? {}) as Record<string, unknown>;
        const toolStart = Date.now();

        if (!ALLOWED_TOOL_NAMES.has(toolName)) {
          const errPayload = {
            error: {
              code: "UNKNOWN_TOOL",
              message: `Tool '${toolName}' is not available.`,
            },
          };
          toolTraces.push({
            id: callId,
            toolName,
            args: toolArgs,
            isError: true,
            latencyMs: Date.now() - toolStart,
            result: errPayload,
          });
          functionResponseParts.push({
            functionResponse: {
              id: callId,
              name: toolName,
              response: errPayload,
            },
          });
          continue;
        }

        let isError = false;
        let parsedResult: unknown;
        try {
          const mcpResult = await mcp.client.callTool({
            name: toolName,
            arguments: toolArgs,
          });
          isError = Boolean(mcpResult.isError);
          parsedResult = parseToolPayload(mcpResult);

          if (
            !isError &&
            toolName === "preview_order" &&
            parsedResult &&
            typeof parsedResult === "object" &&
            "preview" in parsedResult
          ) {
            pendingConfirmation = (parsedResult as { preview: unknown }).preview;
          }
        } catch (err) {
          isError = true;
          parsedResult = {
            error: {
              code: "MCP_TOOL_ERROR",
              message: err instanceof Error ? err.message : "MCP tool call failed.",
            },
          };
        }

        toolTraces.push({
          id: callId,
          toolName,
          args: toolArgs,
          isError,
          latencyMs: Date.now() - toolStart,
          result: parsedResult,
        });

        functionResponseParts.push({
          functionResponse: {
            id: callId,
            name: toolName,
            response:
              parsedResult && typeof parsedResult === "object"
                ? (parsedResult as Record<string, unknown>)
                : { result: parsedResult },
          },
        });
      }

      contents.push({
        role: "user",
        parts: functionResponseParts,
      });

      if (step === MAX_TOOL_ITERATIONS - 1) {
        finalReply =
          "I reached the maximum number of tool steps while processing your request. Please check your cart and try a more specific follow-up.";
      }
    }
  } finally {
    await mcp.close();
  }

  let cart: Awaited<ReturnType<typeof viewCart>> | null = null;
  try {
    cart = await viewCart(options.userId);
  } catch {
    cart = null;
  }

  return {
    reply: finalReply,
    toolTraces,
    pendingConfirmation,
    cart,
    latencyMs: Date.now() - startedAt,
    usage,
    model,
  };
}
