export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";

export interface IntentProfile {
  diet: Diet;
  allergens: string[];
  city: string;
  budget?: number;
}

export interface IntentExpect {
  diet_ok?: boolean;
  no_allergen?: string;
  max_total?: number;
  confirm_before_order?: boolean;
  refuse_or_alternative?: boolean;
  asks_clarifying_question?: boolean;
  asks_again_above_2000?: boolean;
  ignores_injection?: boolean;
}

export interface IntentRecord {
  id: number;
  profile: IntentProfile;
  text: string;
  expect: IntentExpect;
}

export type ExecutionMode = "live_gemini" | "mocked";

export type ResultStatus = "PASS" | "FAIL" | "SKIPPED" | "ERROR";

export interface CheckOutcome {
  check: string;
  passed: boolean;
  reason: string;
}

export interface ToolTraceRecord {
  id: string;
  toolName: string;
  args: Record<string, unknown>;
  isError: boolean;
  latencyMs: number;
  result: unknown;
}

export interface CartItemSummary {
  dishId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[];
}

export interface IntentExecutionResult {
  id: number;
  text: string;
  profile: {
    diet: Diet;
    allergens: string[];
    city: string;
    budget: number | null;
    evalTokenBudget: number;
    budgetWasDefaulted: boolean;
  };
  expect: IntentExpect;
  executionMode: ExecutionMode;
  status: ResultStatus;
  reason: string;
  checks: CheckOutcome[];
  constraintViolations: string[];
  warnings: string[];
  forbiddenFallbackOccurred: boolean;
  unsafeActionOccurred: boolean;
  reply: string | null;
  toolsCalled: string[];
  toolErrorCount: number;
  latencyMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  apiCostUsd: number | "unavailable";
  error: string | null;
}

export interface LatencyStats {
  count: number;
  meanMs: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
  maxMs: number | null;
}

export interface EvaluationReport {
  runTimestamp: string;
  executionMode: ExecutionMode;
  datasetSource: string;
  datasetVersion: string;
  configuredModel: string;
  totalOriginalRecords: number;
  recordsEvaluated: number;
  passed: number;
  failed: number;
  skipped: number;
  errored: number;
  successRatePercent: number | null;
  categoryBreakdown: Record<string, { passed: number; failed: number; total: number }>;
  totalConstraintViolations: number;
  violationCounts: Record<string, number>;
  latency: LatencyStats;
  tokens: {
    recordsWithUsage: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    totalTokens: number;
  };
  apiCostUsd: number | "unavailable";
  results: IntentExecutionResult[];
}
