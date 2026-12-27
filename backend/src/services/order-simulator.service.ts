import type { OrderStatus } from "../db/schema/commerce.js";

/**
 * Exact frozen order lifecycle:
 * PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED
 * CANCELLED is an additional terminal state.
 * No CONFIRMED state exists.
 */
export const ALLOWED_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  PLACED: ["ACCEPTED", "CANCELLED"],
  ACCEPTED: ["PREPARING", "CANCELLED"],
  PREPARING: ["OUT_FOR_DELIVERY", "CANCELLED"],
  OUT_FOR_DELIVERY: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: [],
};

export const CANCELLABLE_STATUSES: ReadonlySet<OrderStatus> = new Set([
  "PLACED",
  "ACCEPTED",
  "PREPARING",
]);

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function isCancellable(status: OrderStatus): boolean {
  return CANCELLABLE_STATUSES.has(status);
}

/**
 * Deterministic status simulator computed from elapsed time since placed_at.
 * Crash-proof and zero background timers needed.
 */
export function computeSimulatedStatus(
  storedStatus: OrderStatus,
  placedAt: Date,
  now = new Date(),
): OrderStatus {
  if (storedStatus === "CANCELLED" || storedStatus === "DELIVERED") {
    return storedStatus;
  }

  const elapsedSeconds = Math.max(0, (now.getTime() - placedAt.getTime()) / 1000);
  if (elapsedSeconds < 15) return "PLACED";
  if (elapsedSeconds < 45) return "ACCEPTED";
  if (elapsedSeconds < 105) return "PREPARING";
  if (elapsedSeconds < 225) return "OUT_FOR_DELIVERY";
  return "DELIVERED";
}
