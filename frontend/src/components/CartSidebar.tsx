"use client";

import React from "react";
import type { CartState } from "@/lib/types";

interface CartSidebarProps {
  cart: CartState | null;
  busy: boolean;
  onPreviewOrder: () => void;
  onClearCart: () => void;
}

export function CartSidebar({
  cart,
  busy,
  onPreviewOrder,
  onClearCart,
}: CartSidebarProps) {
  const hasItems = Boolean(cart && cart.items.length > 0);

  return (
    <aside className="flex flex-col rounded-2xl border border-sand bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between border-b border-sand pb-3">
        <h2 className="text-base font-semibold text-navy">Your Cart</h2>
        {hasItems && (
          <button
            type="button"
            onClick={onClearCart}
            disabled={busy}
            className="text-xs font-medium text-navy/50 hover:text-red-600 disabled:opacity-50"
          >
            Clear
          </button>
        )}
      </div>

      {!hasItems ? (
        <div className="py-10 text-center text-sm text-navy/50">
          Your cart is empty. Ask Genie to search restaurants and add dishes.
        </div>
      ) : (
        <div className="mt-4 flex flex-1 flex-col justify-between gap-4">
          <div className="space-y-3">
            {cart?.restaurant && (
              <div className="rounded-lg bg-cream px-3 py-2">
                <p className="text-xs font-semibold text-navy">
                  {cart.restaurant.name}
                </p>
                <p className="text-[11px] text-navy/60">
                  {cart.restaurant.id} · {cart.restaurant.city} ·{" "}
                  {cart.restaurant.cuisine}
                </p>
              </div>
            )}

            <ul className="space-y-2">
              {cart?.items.map((item) => (
                <li
                  key={item.dishId}
                  className="flex items-start justify-between gap-2 text-sm"
                >
                  <div>
                    <p className="font-medium text-navy">
                      {item.quantity}× {item.name}
                    </p>
                    <p className="text-[11px] text-navy/50">
                      {item.dishId} · ₹{item.unitPrice} each
                    </p>
                  </div>
                  <span className="font-semibold text-navy">
                    ₹{item.lineTotal}
                  </span>
                </li>
              ))}
            </ul>

            {cart && cart.warnings.length > 0 && (
              <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-3">
                <p className="text-[11px] font-semibold text-amber-800">
                  Warnings
                </p>
                {cart.warnings.map((w, idx) => (
                  <p key={idx} className="text-[11px] text-amber-800/90">
                    {w}
                  </p>
                ))}
              </div>
            )}

            {cart?.requiresHighValueAck && (
              <div className="rounded-lg border border-coral/30 bg-coral/10 px-3 py-2 text-[11px] text-navy">
                Orders above <strong>₹2,000</strong> require a separate explicit
                acknowledgement during checkout.
              </div>
            )}
          </div>

          <div className="space-y-3 border-t border-sand pt-3">
            <div className="flex items-center justify-between text-sm">
              <span className="text-navy/70">Total</span>
              <span className="text-lg font-bold text-navy">
                ₹{cart?.totalAmount ?? 0}
              </span>
            </div>
            {cart?.budgetLimit !== null && cart?.budgetLimit !== undefined && (
              <p className="text-[11px] text-navy/55">
                Profile budget limit: ₹{cart.budgetLimit}
              </p>
            )}
            {cart?.eta?.etaAvailable && cart.eta.etaMinutes !== null && (
              <p className="text-[11px] text-navy/55">
                Estimated ETA: ~{cart.eta.etaMinutes} min
              </p>
            )}
            <button
              type="button"
              onClick={onPreviewOrder}
              disabled={busy}
              className="w-full rounded-lg bg-coral py-2.5 text-sm font-semibold text-white transition hover:bg-coral-dark disabled:opacity-60"
            >
              Preview & Confirm Order
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}
