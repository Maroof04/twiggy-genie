"use client";

import React, { useState } from "react";
import type { ToolTraceEntry } from "@/lib/types";

interface ToolTraceProps {
  traces: ToolTraceEntry[];
}

export function ToolTrace({ traces }: ToolTraceProps) {
  const [openId, setOpenId] = useState<string | null>(null);

  if (traces.length === 0) return null;

  return (
    <div className="mt-2 space-y-1.5">
      <p className="text-[11px] font-medium uppercase tracking-wide text-navy/50">
        MCP tools called ({traces.length})
      </p>
      <div className="flex flex-col gap-1.5">
        {traces.map((trace) => {
          const isOpen = openId === trace.id;
          return (
            <div
              key={trace.id}
              className={`rounded-lg border text-xs ${
                trace.isError
                  ? "border-red-200 bg-red-50/70"
                  : "border-sand bg-cream/80"
              }`}
            >
              <button
                type="button"
                onClick={() => setOpenId(isOpen ? null : trace.id)}
                className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left"
              >
                <span className="font-mono font-semibold text-navy">
                  {trace.toolName}
                </span>
                <span className="flex items-center gap-2 text-[11px] text-navy/60">
                  <span
                    className={
                      trace.isError ? "font-medium text-red-700" : "text-emerald-700"
                    }
                  >
                    {trace.isError ? "error" : "ok"}
                  </span>
                  <span>{trace.latencyMs}ms</span>
                  <span>{isOpen ? "▲" : "▼"}</span>
                </span>
              </button>
              {isOpen && (
                <div className="space-y-2 border-t border-sand px-3 py-2">
                  <div>
                    <p className="text-[10px] font-semibold uppercase text-navy/50">
                      Arguments
                    </p>
                    <pre className="mt-0.5 max-h-28 overflow-auto rounded bg-white p-2 text-[11px] text-navy/80">
                      {JSON.stringify(trace.args, null, 2)}
                    </pre>
                  </div>
                  <div>
                    <p className="text-[10px] font-semibold uppercase text-navy/50">
                      Result
                    </p>
                    <pre className="mt-0.5 max-h-40 overflow-auto rounded bg-white p-2 text-[11px] text-navy/80">
                      {JSON.stringify(trace.result, null, 2)}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
