"use client";

import React, { useState } from "react";
import { AgentToolTraceItem, NumberVerificationResult } from "@/lib/ai/payGuardTools";
import {
  Wrench,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  Cpu,
  ShieldCheck,
  AlertTriangle,
} from "lucide-react";

interface AgentToolTraceProps {
  toolCalls: AgentToolTraceItem[];
  source?: string | null;
  verification?: NumberVerificationResult | null;
  usedRuleFallback?: boolean;
  fallbackReason?: string | null;
}

/**
 * Compact Linear-style inspector showing which financial-state functions the AI Pay Guard
 * agent called and whether every number in the AI's reply matched tool outputs.
 */
export const AgentToolTrace: React.FC<AgentToolTraceProps> = ({
  toolCalls,
  source,
  verification,
  usedRuleFallback = false,
  fallbackReason = null,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [selectedIdx, setSelectedIdx] = useState<number>(0);

  if (!toolCalls || toolCalls.length === 0) return null;

  const formatSignature = (tc: AgentToolTraceItem) => {
    const entries = Object.entries(tc.args || {});
    if (entries.length === 0) return `${tc.toolName}()`;
    const argStr = entries
      .map(([, val]) => (typeof val === "string" ? `"${val}"` : String(val)))
      .join(", ");
    return `${tc.toolName}(${argStr})`;
  };

  const activeCall = toolCalls[selectedIdx] || toolCalls[0];

  return (
    <div className="rounded-xl bg-slate-50/90 border border-slate-200 p-3 space-y-2 text-xs">
      {/* Number Grounding Check Banner when Mismatch Flagged */}
      {verification && !verification.isVerified && verification.mismatches.length > 0 && (
        <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-300 text-rose-900 space-y-1 animate-fade-in">
          <div className="flex items-center gap-1.5 font-bold text-[11px]">
            <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            <span>
              Number Mismatch Flagged ({verification.mismatches.length}{" "}
              {verification.mismatches.length === 1 ? "figure" : "figures"} not in tool outputs)
            </span>
          </div>
          <ul className="list-disc pl-5 text-[10px] font-mono text-rose-800 space-y-0.5">
            {verification.mismatches.map((m, idx) => (
              <li key={`${m.rawText}-${idx}`}>{m.reason}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold uppercase tracking-wider text-slate-700">
            <Wrench className="w-3 h-3 text-emerald-600" />
            <span>How was this decided? ({toolCalls.length} {toolCalls.length === 1 ? "tool" : "tools"})</span>
          </span>
          {source && (
            <span
              className={`inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                usedRuleFallback
                  ? "bg-amber-50 border-amber-200 text-amber-800 font-semibold"
                  : "bg-white border-slate-200 text-slate-500"
              }`}
            >
              <Cpu className={`w-2.5 h-2.5 ${usedRuleFallback ? "text-amber-600" : "text-indigo-500"}`} />
              <span>
                {usedRuleFallback
                  ? "Rule-based fallback"
                  : source === "gemini-tool-agent"
                  ? "Gemini Tool Agent"
                  : "Live Tool Agent"}
              </span>
            </span>
          )}
          {verification && verification.isVerified && verification.checkedCount > 0 && (
            <span className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
              <ShieldCheck className="w-2.5 h-2.5 text-emerald-600" />
              <span>{verification.checkedCount} numbers verified</span>
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer"
        >
          <span>{isOpen ? "Hide Tool Output" : "Inspect Tool Data"}</span>
          {isOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        </button>
      </div>

      {/* Fallback reason note if AI was unavailable/paused */}
      {usedRuleFallback && fallbackReason && (
        <div className="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-[10px] font-mono text-amber-900">
          {fallbackReason}
        </div>
      )}

      {/* Tool Pills Row */}
      <div className="flex flex-wrap gap-1.5">
        {toolCalls.map((tc, idx) => (
          <button
            key={`${tc.toolName}-${idx}`}
            type="button"
            onClick={() => {
              setSelectedIdx(idx);
              setIsOpen(true);
            }}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg font-mono text-[10px] border transition-colors cursor-pointer ${
              isOpen && selectedIdx === idx
                ? "bg-slate-900 text-white border-slate-900 font-semibold"
                : "bg-white text-slate-700 border-slate-200 hover:border-emerald-300"
            }`}
          >
            <CheckCircle2
              className={`w-2.5 h-2.5 shrink-0 ${
                isOpen && selectedIdx === idx ? "text-emerald-400" : "text-emerald-600"
              }`}
            />
            <span>{formatSignature(tc)}</span>
          </button>
        ))}
      </div>

      {/* Expandable JSON Output Viewer */}
      {isOpen && activeCall && (
        <div className="mt-2 rounded-lg bg-slate-900 text-slate-100 p-2.5 font-mono text-[10px] overflow-x-auto border border-slate-800 animate-fade-in">
          <div className="flex items-center justify-between text-slate-400 pb-1.5 mb-1.5 border-b border-slate-800">
            <span>
              Output from <strong className="text-emerald-400">{formatSignature(activeCall)}</strong>
            </span>
            <span>Code-Computed Financial Data</span>
          </div>
          <pre className="whitespace-pre-wrap break-words leading-relaxed">
            {JSON.stringify(activeCall.result, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
};
