"use client";

import React from "react";
import { useFinancialMemory } from "@/lib/memory/memoryContext";
import { PayGuard } from "@/components/PayGuard";
import { GooglePlacesStatusBadge } from "@/components/GooglePlacesStatusBadge";
import { deduplicateImpulseDecisions } from "@/lib/memory/memoryStore";
import { formatINR } from "@/lib/utils";
import { CheckCircle2, History, ShieldCheck, Zap } from "lucide-react";

interface BeforeIScanSpaceProps {
  onSwitchToGoals?: () => void;
}

export const BeforeIScanSpace: React.FC<BeforeIScanSpaceProps> = ({
  onSwitchToGoals,
}) => {
  const { profile, analysis } = useFinancialMemory();

  const safePoolAmount = analysis.remainingMonthlyPool;
  const activeGoal =
    profile.goals && profile.goals.length > 0
      ? profile.goals[0]
      : { id: "goal_primary", title: "Primary Goal", targetAmount: 0, currentAmount: 0 };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Main Unified AI Pay Guard Card */}
      <div className="fintech-card rounded-2xl p-6 sm:p-8 bg-white border border-slate-200 shadow-sm relative overflow-hidden space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-100">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0 shadow-xs">
              <Zap className="w-6 h-6 fill-emerald-600" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-bold text-slate-900 tracking-tight">
                  AI Pay Guard
                </h2>
                <GooglePlacesStatusBadge />
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Check any spend or ask questions before you pay.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 bg-slate-50 border border-slate-200 px-4 py-2.5 rounded-xl text-xs font-mono self-start md:self-auto">
            <div>
              <span className="text-[10px] text-slate-500 block uppercase font-medium">
                Protecting Goal
              </span>
              <span className="font-bold text-emerald-700 text-sm truncate max-w-[130px] block">
                {activeGoal.title}
              </span>
            </div>
            <div className="h-7 w-px bg-slate-200 mx-1" />
            <div>
              <span className="text-[10px] text-slate-500 block uppercase font-medium">
                Safe Pool
              </span>
              <span className="font-bold text-slate-900 text-sm">
                {formatINR(safePoolAmount)}
              </span>
            </div>
          </div>
        </div>

        {/* Shared Pay Guard Engine & UI */}
        <PayGuard variant="inline" onSwitchToGoals={onSwitchToGoals} />
      </div>

      {/* Intercepted Impulse & Smart Swap Ledger */}
      <div className="fintech-card rounded-2xl p-6 bg-white border border-slate-200 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700">
              <History className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 tracking-tight">
                Smart Swaps &amp; Intercepted Impulse Ledger
              </h3>
              <p className="text-xs text-slate-500">
                Purchases swapped or skipped into your milestone goals or Safe Pool buffer
              </p>
            </div>
          </div>

          <span className="text-xs font-mono font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200">
            {formatINR(profile.totalSavedToJars)} Total Swept to Goals
          </span>
        </div>

        {(() => {
          const displayedDecisions = deduplicateImpulseDecisions(profile.pastImpulseDecisions);
          if (displayedDecisions.length === 0) {
            return (
              <div className="text-center py-8 text-xs text-slate-500">
                No impulse purchases intercepted yet. Try any Pay Guard preset or spend check above!
              </div>
            );
          }
          return (
            <div className="divide-y divide-slate-100">
              {displayedDecisions.map((dec) => (
                <div
                  key={dec.id}
                  className="py-3.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="flex items-start gap-3">
                    <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center shrink-0 mt-0.5">
                      {dec.isSafePoolBuffer ? (
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      )}
                    </div>
                    <div>
                      <span className="font-semibold text-slate-900 block">
                        {dec.prompt}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {dec.merchant} •{" "}
                        {dec.isSafePoolBuffer
                          ? "Retained in Safe Pool Buffer"
                          : `Swept into ${
                              profile.goals.find((g) => g.id === dec.targetGoalJarId)?.title ||
                              activeGoal.title
                            }`}
                      </span>
                    </div>
                  </div>

                  <div className="text-right font-mono shrink-0">
                    <span className="font-bold text-emerald-700 text-sm block">
                      +{formatINR(dec.amountSaved || dec.amount)}
                    </span>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded border inline-block ${
                        dec.isSafePoolBuffer
                          ? "bg-emerald-50 text-emerald-800 border-emerald-300"
                          : "text-slate-500 border-slate-200"
                      }`}
                    >
                      {dec.isSafePoolBuffer ? "+ Safe Pool Buffer" : "Swept"}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          );
        })()}
      </div>
    </div>
  );
};
