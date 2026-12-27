"use client";

import React, { useState } from "react";
import type { OrderPreview } from "@/lib/types";

interface OrderConfirmModalProps {
  preview: OrderPreview;
  busy: boolean;
  error: string | null;
  onConfirm: (acknowledgedHighValue: boolean) => void;
  onCancel: () => void;
}

export function OrderConfirmModal({
  preview,
  busy,
  error,
  onConfirm,
  onCancel,
}: OrderConfirmModalProps) {
  const [highValueAck, setHighValueAck] = useState(false);

  const canSubmit = !busy && (!preview.requiresHighValueAck || highValueAck);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy/40 px-4">
      <div className="w-full max-w-md rounded-2xl border border-sand bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between">
          <div>
            <h3 className="text-lg font-bold text-navy">Confirm Your Order</h3>
            <p className="text-xs text-navy/60">
              {preview.restaurant.name} ({preview.restaurant.id}) ·{" "}
              {preview.deliveryCity}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="text-sm text-navy/50 hover:text-navy"
          >
            ✕
          </button>
        </div>

        <ul className="mt-4 space-y-2 border-y border-sand py-3 text-sm">
          {preview.items.map((item) => (
            <li key={item.dishId} className="flex justify-between">
              <span className="text-navy">
                {item.quantity}× {item.name}
              </span>
              <span className="font-medium text-navy">₹{item.lineTotal}</span>
            </li>
          ))}
        </ul>

        <div className="mt-3 flex items-center justify-between">
          <span className="text-sm text-navy/70">Order total</span>
          <span className="text-xl font-bold text-navy">
            ₹{preview.totalAmount}
          </span>
        </div>

        <p className="mt-1 font-mono text-[11px] text-navy/50">
          Confirmation ID: {preview.confirmationId}
        </p>

        {preview.warnings.length > 0 && (
          <div className="mt-3 space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-3">
            {preview.warnings.map((w, idx) => (
              <p key={idx} className="text-[11px] text-amber-800">
                {w}
              </p>
            ))}
          </div>
        )}

        {preview.requiresHighValueAck && (
          <label className="mt-4 flex items-start gap-2.5 rounded-lg border border-coral/40 bg-coral/10 p-3 text-xs text-navy">
            <input
              type="checkbox"
              checked={highValueAck}
              onChange={(e) => setHighValueAck(e.target.checked)}
              className="mt-0.5 accent-coral"
            />
            <span>
              I explicitly acknowledge placing this high-value order totaling{" "}
              <strong>₹{preview.totalAmount}</strong> (exceeds ₹2,000), bound to
              confirmation{" "}
              <span className="font-mono">{preview.confirmationId}</span>.
            </span>
          </label>
        )}

        {error && (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}

        <div className="mt-5 flex gap-3">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="flex-1 rounded-lg border border-sand py-2.5 text-sm font-medium text-navy hover:bg-cream disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onConfirm(highValueAck)}
            disabled={!canSubmit}
            className="flex-1 rounded-lg bg-coral py-2.5 text-sm font-semibold text-white transition hover:bg-coral-dark disabled:opacity-50"
          >
            {busy ? "Placing..." : `Place Order (₹${preview.totalAmount})`}
          </button>
        </div>
      </div>
    </div>
  );
}
