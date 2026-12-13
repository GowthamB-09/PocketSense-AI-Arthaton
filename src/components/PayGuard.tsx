"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useFinancialMemory } from "@/lib/memory/memoryContext";
import { buildSanitizedClientState } from "@/lib/ai/stateSchema";
import {
  PayGuardEvaluationOutput,
  buildLivePayGuardPresets,
  createPayGuardActionGuard,
  evaluatePayGuardRequest,
} from "@/lib/ai/payGuardClient";
import { AgentToolTrace } from "@/components/AgentToolTrace";
import { PlaceSwapItem, fetchNearbyBudgetPlaces, getUserCoordinates } from "@/lib/maps/placesService";
import { formatINR } from "@/lib/utils";
import { Transaction, TransactionCategory } from "@/types";
import {
  AlertTriangle,
  ArrowRight,
  ArrowRightLeft,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CornerDownLeft,
  ExternalLink,
  Lightbulb,
  MapPin,
  MessageSquare,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Star,
  Target,
  Zap,
} from "lucide-react";
import confetti from "canvas-confetti";

interface PayGuardProps {
  variant: "modal" | "inline";
  isOpen?: boolean;
  onClose?: () => void;
  onSwitchToGoals?: () => void;
}

function mapCategoryToTransactionCategory(rawCat: string): TransactionCategory {
  if (/dining|food|dinner|coffee|drink|restaurant|swiggy|zomato/i.test(rawCat)) {
    return "Dining & Social";
  }
  if (/grocery|groceries|zepto|blinkit/i.test(rawCat)) {
    return "Quick Commerce & Groceries";
  }
  if (/commute|uber|ola|fuel|ride|travel/i.test(rawCat)) {
    return "Commute & Rides";
  }
  if (/subscription|netflix|spotify|cloud/i.test(rawCat)) {
    return "Subscriptions & Cloud";
  }
  if (/health|medical|gym|pharmacy/i.test(rawCat)) {
    return "Health & Wellness";
  }
  return "Shopping & Gear";
}

export const PayGuard: React.FC<PayGuardProps> = ({
  variant,
  isOpen = true,
  onClose,
  onSwitchToGoals,
}) => {
  const {
    profile,
    analysis,
    transactions,
    isAutoPayPaused,
    addBatchTransactions,
    recordSmartSwap,
    aiConsentGranted,
    grantAiConsent,
    revokeAiConsent,
    addAiSuggestion,
  } = useFinancialMemory();

  const [prompt, setPrompt] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [result, setResult] = useState<PayGuardEvaluationOutput | null>(null);
  const [showSimpler, setShowSimpler] = useState(false);
  const [showBufferTooltip, setShowBufferTooltip] = useState(false);
  const [actionSuccessMessage, setActionSuccessMessage] = useState<string | null>(null);
  const [recordedByEvalId, setRecordedByEvalId] = useState<Record<string, string>>({});

  const inputRef = useRef<HTMLInputElement>(null);
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const actionGuardRef = useRef(createPayGuardActionGuard());

  const sanitizedState = useMemo(
    () => buildSanitizedClientState(profile, transactions),
    [profile, transactions]
  );

  const { purchasePresets, questionPresets } = useMemo(
    () => buildLivePayGuardPresets(sanitizedState),
    [sanitizedState]
  );

  const safePoolAmount = analysis.remainingMonthlyPool;
  const daysToPayday = analysis.daysRemaining;
  const activeGoal =
    profile.goals && profile.goals.length > 0
      ? profile.goals[0]
      : { id: "goal_primary", title: "Primary Goal", targetAmount: 0, currentAmount: 0 };

  useEffect(() => {
    if (variant === "modal") {
      if (isOpen) {
        const focusTimer = setTimeout(() => inputRef.current?.focus(), 80);
        return () => clearTimeout(focusTimer);
      } else {
        abortControllerRef.current?.abort();
        requestSeqRef.current += 1;
        setResult(null);
        setActionSuccessMessage(null);
        setShowSimpler(false);
        setIsLoading(false);
      }
    }
  }, [variant, isOpen]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const handleEvaluate = async (textToSubmit?: string, overrideAmount?: number) => {
    const query = (textToSubmit ?? prompt).trim();
    if (!query && !overrideAmount) return;

    // Cancel any in-flight request & advance request counter so stale responses are ignored
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const mySeq = ++requestSeqRef.current;

    setIsLoading(true);
    setActionSuccessMessage(null);
    setShowSimpler(false);
    setShowBufferTooltip(false);

    try {
      const evaluated = await evaluatePayGuardRequest({
        query,
        overrideAmount,
        aiConsentGranted,
        sanitizedState,
        isAutoPayPaused,
        signal: controller.signal,
      });

      // Discard stale async responses if a newer query has already been dispatched
      if (mySeq !== requestSeqRef.current) return;

      setResult(evaluated);
      setIsLoading(false);

      // Optional live Google Places enrichment for estimated dining swaps
      if (
        evaluated.answerKind === "purchase" &&
        evaluated.smartSwap?.isFoodOrHangout &&
        evaluated.amount >= 100
      ) {
        getUserCoordinates().then(async (coords) => {
          try {
            const { places, isLive } = await fetchNearbyBudgetPlaces({
              query,
              lat: coords.lat,
              lng: coords.lng,
              originalPrice: evaluated.amount,
            });
            if (mySeq !== requestSeqRef.current) return;

            const cheaperPlaces = (places || []).filter(
              (p) => p.estimatedCost > 0 && p.estimatedCost < evaluated.amount
            );
            if (cheaperPlaces.length > 0) {
              const topPlace = cheaperPlaces[0];
              const runners = cheaperPlaces.slice(1, 3);
              const cost = topPlace.estimatedCost;
              const saved = evaluated.amount - cost;

              setResult((prev) => {
                if (!prev || prev.evaluationId !== evaluated.evaluationId || !prev.smartSwap) {
                  return prev;
                }
                return {
                  ...prev,
                  smartSwap: {
                    ...prev.smartSwap,
                    swapTitle: topPlace.displayName,
                    swapCost: cost,
                    savedDifference: saved,
                    swapDescription: `Estimated cheaper option: dine at ${topPlace.displayName} (${topPlace.rating}★ on Google, estimated ~${formatINR(topPlace.estimatedCost)} for one) instead of ${formatINR(evaluated.amount)}—save ~${formatINR(saved)} toward ${activeGoal.title}.`,
                    simplerText: `Estimated ~${formatINR(topPlace.estimatedCost)} at ${topPlace.displayName} instead of ${formatINR(evaluated.amount)} saves ~${formatINR(saved)} for ${activeGoal.title}.`,
                    swapButtonText: isAutoPayPaused
                      ? `Take Estimated Swap • Keep ${formatINR(saved)} in Safe Pool`
                      : `Take Estimated Swap & Sweep ${formatINR(saved)}`,
                    primaryPlace: topPlace,
                    runnerUpPlaces: runners,
                    isLivePlaces: isLive,
                    isEstimate: true,
                  },
                };
              });
            }
          } catch (err) {
            console.warn("Places lookup failed:", err);
          }
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      if (mySeq === requestSeqRef.current) {
        setIsLoading(false);
      }
    }
  };

  const handleSelectRunnerUp = (place: PlaceSwapItem) => {
    if (!result || !result.smartSwap) return;
    const origCost = result.amount;
    const newCost = place.estimatedCost;
    if (newCost >= origCost) return;
    const newSaved = origCost - newCost;

    setResult({
      ...result,
      smartSwap: {
        ...result.smartSwap,
        swapTitle: place.displayName,
        swapCost: newCost,
        savedDifference: newSaved,
        swapDescription: `Estimated cheaper option: dine at ${place.displayName} (${place.rating}★ on Google, estimated ~${formatINR(place.estimatedCost)} for one) instead of ${formatINR(origCost)}—save ~${formatINR(newSaved)} toward ${activeGoal.title}.`,
        simplerText: `Estimated ~${formatINR(place.estimatedCost)} at ${place.displayName} instead of ${formatINR(origCost)} saves ~${formatINR(newSaved)}.`,
        swapButtonText: isAutoPayPaused
          ? `Take Estimated Swap • Keep ${formatINR(newSaved)} in Safe Pool`
          : `Take Estimated Swap & Sweep ${formatINR(newSaved)}`,
        primaryPlace: place,
        isEstimate: true,
      },
    });
  };

  const isDecisionRecorded = Boolean(result && recordedByEvalId[result.evaluationId]);

  const handlePurchaseAction = (action: "buy" | "wait" | "skip" | "swap") => {
    if (!result || result.answerKind !== "purchase") return;
    // Double-click & repeat-recording guard per evaluationId
    if (
      !actionGuardRef.current.tryAcquire(result.evaluationId) ||
      recordedByEvalId[result.evaluationId]
    ) {
      return;
    }

    const evalId = result.evaluationId;
    setRecordedByEvalId((prev) => ({ ...prev, [evalId]: action }));

    if (action === "buy") {
      const tx: Transaction = {
        id: `tx_pg_${Date.now()}`,
        date: new Date().toISOString().split("T")[0],
        amount: result.amount,
        merchant: result.query.slice(0, 80) || result.category,
        category: mapCategoryToTransactionCategory(result.category),
        spendingType: "Impulse Want",
        bank: "Pay Guard Log",
        triggerTag: "pay-guard-buy",
      };
      addBatchTransactions([tx]);
      addAiSuggestion({
        feature: "scan_guard",
        title: `Bought ${formatINR(result.amount)} (${result.purchaseDecision})`,
        summary: result.query,
        source: result.usedRuleFallback ? "rule_fallback" : "gemini",
        status: "rejected",
        dataSnapshot: {
          verdict: result.purchaseDecision,
          amount: result.amount,
          safePoolBefore: result.safePoolBefore,
          safePoolAfter: result.safePoolAfter,
        },
      });
      setActionSuccessMessage(
        `Logged ${formatINR(result.amount)} spend. Remaining Safe Pool: ${formatINR(
          Math.max(0, result.safePoolBefore - result.amount)
        )}.`
      );
      return;
    }

    if (action === "wait") {
      addAiSuggestion({
        feature: "scan_guard",
        title: `Waiting on ${formatINR(result.amount)}`,
        summary: result.earliestAffordableLabel || "Held until safer date",
        source: result.usedRuleFallback ? "rule_fallback" : "gemini",
        status: "accepted",
        dataSnapshot: {
          verdict: result.purchaseDecision,
          amount: result.amount,
          earliestAffordableDate: result.earliestAffordableDate,
        },
      });
      setActionSuccessMessage(
        `Paused ${formatINR(result.amount)} spend. Earliest safer date: ${
          result.earliestAffordableLabel || "Next Payday"
        }. Safe Pool stays at ${formatINR(result.safePoolBefore)}.`
      );
      return;
    }

    if (action === "skip") {
      recordSmartSwap({
        goalId: activeGoal.id,
        originalCost: result.amount,
        swapCost: 0,
        savedDifference: result.amount,
        originalItem: result.query,
        swapTitle: "Skipped Full Purchase",
        query: result.query,
        isPaused: isAutoPayPaused,
      });
      addAiSuggestion({
        feature: "scan_guard",
        title: `Skipped ${formatINR(result.amount)} • Saved ${formatINR(result.amount)}`,
        summary: result.query,
        source: result.usedRuleFallback ? "rule_fallback" : "gemini",
        status: "accepted",
        dataSnapshot: {
          verdict: result.purchaseDecision,
          amountSaved: result.amount,
          goalTitle: activeGoal.title,
        },
      });
      setActionSuccessMessage(
        isAutoPayPaused
          ? `Skipped ${formatINR(result.amount)}! Kept ${formatINR(result.amount)} protected in your Safe Pool while card bills are high.`
          : `Skipped ${formatINR(result.amount)} and swept ${formatINR(result.amount)} into your ${activeGoal.title} Goal Jar!`
      );
      confetti({ particleCount: 40, spread: 55, origin: { y: 0.5 } });
      return;
    }

    if (action === "swap" && result.smartSwap) {
      const { swapCost, savedDifference, swapTitle, originalItem, originalCost } = result.smartSwap;
      const { oldAmountSaved, netAdjustment } = recordSmartSwap({
        goalId: activeGoal.id,
        originalCost,
        swapCost,
        savedDifference,
        originalItem,
        swapTitle,
        query: result.query,
        isPaused: isAutoPayPaused,
      });
      addAiSuggestion({
        feature: "scan_guard",
        title: `Swapped to ${swapTitle} (~${formatINR(swapCost)})`,
        summary: `Saved ~${formatINR(savedDifference)} vs ${formatINR(originalCost)}`,
        source: result.usedRuleFallback ? "rule_fallback" : "gemini",
        status: "accepted",
        dataSnapshot: {
          verdict: result.purchaseDecision,
          swapCost,
          savedDifference,
        },
      });
      const newPool = Math.max(0, safePoolAmount - swapCost);
      setActionSuccessMessage(
        isAutoPayPaused
          ? `Swap recorded (~${formatINR(swapCost)} spent). Kept +${formatINR(savedDifference)} buffer in your Safe Pool (Goal sweeps paused for card bills).`
          : oldAmountSaved > 0
          ? `Swap recorded! Adjusted sweep (+${netAdjustment >= 0 ? formatINR(netAdjustment) : formatINR(0)}) toward ${activeGoal.title}. Safe Pool: ${formatINR(newPool)}.`
          : `Swap recorded (~${formatINR(swapCost)}) and swept +${formatINR(savedDifference)} to your ${activeGoal.title} jar!`
      );
      confetti({ particleCount: 45, spread: 60, origin: { y: 0.45 } });
    }
  };

  const verdictBadgeStyles =
    result?.purchaseDecision === "YES"
      ? "bg-emerald-600 text-white border-emerald-700"
      : result?.purchaseDecision === "NO"
      ? "bg-rose-600 text-white border-rose-700"
      : "bg-amber-500 text-slate-950 border-amber-600";

  return (
    <div className="space-y-4">
      {/* Unified Header / Status Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono text-slate-600">
        <div className="flex items-center gap-3 flex-wrap">
          <span>
            Safe Pool: <strong className="text-slate-900">{formatINR(safePoolAmount)}</strong>
          </span>
          <span>•</span>
          <span>
            Daily Safe: <strong className="text-emerald-700">{formatINR(analysis.dailySafeToSpend)}/day</strong>
          </span>
          <span>•</span>
          <span>{daysToPayday}d to Payday</span>
        </div>
        {activeGoal.targetAmount > 0 && (
          <span className="text-[11px]">
            Protecting: <strong className="text-slate-900">{activeGoal.title}</strong>
          </span>
        )}
      </div>

      {/* Consent Strip before sending data to AI */}
      <div className="px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="flex items-center gap-1.5 text-slate-600">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          <span>
            {aiConsentGranted
              ? "AI Consent Granted: Masked prompt & Safe Pool figures sent to server AI."
              : "Consent required for AI wording: currently using local rules without calling Gemini AI."}
          </span>
        </span>
        <button
          type="button"
          onClick={() => (aiConsentGranted ? revokeAiConsent() : grantAiConsent())}
          className={`px-2.5 py-1 rounded-lg font-mono font-semibold transition-colors cursor-pointer ${
            aiConsentGranted
              ? "bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100"
              : "bg-slate-900 text-white hover:bg-black"
          }`}
        >
          {aiConsentGranted ? "Masked AI: ON" : "Allow Masked AI"}
        </button>
      </div>

      {/* One Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleEvaluate();
        }}
        className="relative"
      >
        <input
          ref={inputRef}
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="What do you want to buy, or ask about your money?"
          className="w-full pl-4 pr-28 py-3.5 text-base sm:text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 shadow-inner font-sans transition-all min-h-[48px]"
        />
        <button
          type="submit"
          disabled={isLoading || !prompt.trim()}
          className="absolute right-1.5 top-1.5 bottom-1.5 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all shadow-sm active:scale-95 cursor-pointer"
        >
          {isLoading ? (
            <>
              <Sparkles className="w-3.5 h-3.5 animate-spin" />
              <span className="hidden sm:inline">Checking...</span>
            </>
          ) : (
            <>
              <span>Ask Pay Guard</span>
              <CornerDownLeft className="w-3.5 h-3.5 hidden sm:inline" />
            </>
          )}
        </button>
      </form>

      {/* Preset Chips (Purchases + Money Questions calculated from live state) */}
      <div className="space-y-2">
        <div className="flex flex-wrap gap-1.5">
          {purchasePresets.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setPrompt(item.query);
                handleEvaluate(item.query, item.overrideAmount);
              }}
              className="px-2.5 py-1.5 rounded-xl bg-slate-50 hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 text-xs font-medium text-slate-800 flex items-center gap-1.5 transition-all active:scale-98 cursor-pointer"
            >
              <ShoppingBag className="w-3 h-3 text-amber-600 shrink-0" />
              <span>{item.label}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {questionPresets.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setPrompt(item.query);
                handleEvaluate(item.query);
              }}
              className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 hover:border-slate-300 text-xs text-slate-700 flex items-center gap-1.5 transition-all active:scale-98 cursor-pointer"
            >
              <MessageSquare className="w-3 h-3 text-emerald-600 shrink-0" />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Action Confirmation Banner */}
      {actionSuccessMessage && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-950 text-xs font-semibold flex items-center justify-between gap-3 animate-fade-in">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{actionSuccessMessage}</span>
          </div>
          {onSwitchToGoals && (
            <button
              type="button"
              onClick={onSwitchToGoals}
              className="text-xs font-bold text-emerald-800 underline shrink-0 hover:text-emerald-950 cursor-pointer"
            >
              View Goals
            </button>
          )}
        </div>
      )}

      {/* ANSWER TYPE 1: PURCHASE CHECK (YES / WAIT / NO) */}
      {result && result.answerKind === "purchase" && (
        <div className="rounded-2xl p-4 sm:p-5 bg-white border-2 border-slate-200 shadow-sm space-y-4 animate-fade-in">
          {/* Large YES / WAIT / NO Verdict + Fallback Label */}
          <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="flex items-start gap-3">
              <span
                data-testid="payguard-verdict-badge"
                className={`px-4 py-1.5 rounded-xl font-mono text-base font-black tracking-wider border shadow-xs shrink-0 ${verdictBadgeStyles}`}
              >
                {result.purchaseDecision}
              </span>
              <div className="space-y-1">
                <div className="text-xs font-mono text-slate-500 flex items-center gap-2 flex-wrap">
                  <span>Spend: <strong className="text-slate-900">{formatINR(result.amount)}</strong></span>
                  <span>•</span>
                  <span>{result.category}</span>
                </div>
                <p className="text-sm font-semibold text-slate-900 leading-snug">
                  {result.reasonLine}
                </p>
              </div>
            </div>

            {result.usedRuleFallback && (
              <span className="px-2.5 py-1 rounded-full text-[10px] font-mono font-bold bg-amber-50 text-amber-800 border border-amber-300 shrink-0">
                Rule-based fallback
              </span>
            )}
          </div>

          {/* Safe Pool & Daily Safe Before vs After */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 font-semibold block mb-1">
                Safe Pool (Before → After)
              </span>
              <div className="font-mono font-bold text-slate-900 flex items-center gap-2">
                <span>{formatINR(result.safePoolBefore)}</span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                <span className={result.purchaseDecision === "NO" ? "text-rose-700" : "text-emerald-700"}>
                  {formatINR(result.safePoolAfter)}
                </span>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 font-semibold block mb-1">
                Daily Safe Spend (Before → After)
              </span>
              <div className="font-mono font-bold text-slate-900 flex items-center gap-2">
                <span>{formatINR(result.dailySafeBefore)}/day</span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                <span className={result.purchaseDecision === "NO" ? "text-rose-700" : "text-emerald-700"}>
                  {formatINR(result.dailySafeAfter)}/day
                </span>
              </div>
            </div>
          </div>

          {/* Earliest Affordable Date (for WAIT / NO) */}
          {result.purchaseDecision !== "YES" && result.earliestAffordableLabel && (
            <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200 text-xs text-amber-950 flex items-start gap-2.5">
              <CalendarClock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-bold">
                  Earliest Safer Date: {result.earliestAffordableLabel}
                </div>
                {result.waitReason && (
                  <p className="text-[11px] text-amber-900 leading-snug">{result.waitReason}</p>
                )}
              </div>
            </div>
          )}

          {/* Optional Cheaper Estimated Swap */}
          {result.smartSwap && (
            <div className="p-3.5 rounded-xl bg-emerald-50/40 border border-emerald-200 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-bold text-slate-900 flex items-center gap-1.5">
                  <ArrowRightLeft className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Cheaper Option (Estimated)</span>
                </span>
                <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-white border border-emerald-200 text-emerald-800">
                  Save ~{formatINR(result.smartSwap.savedDifference)}
                </span>
              </div>

              <p className="text-slate-700 leading-relaxed">{result.smartSwap.swapDescription}</p>

              {/* Nearby Budget Food Spots */}
              {result.smartSwap.isFoodOrHangout && result.smartSwap.primaryPlace && (
                <div className="p-2.5 rounded-xl bg-white border border-emerald-200 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span className="font-bold text-slate-900">
                        {result.smartSwap.primaryPlace.displayName}
                      </span>
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900">
                        <Star className="w-2.5 h-2.5 fill-amber-500 text-amber-500" />
                        {result.smartSwap.primaryPlace.rating}★
                      </span>
                      <span className="text-[10px] font-mono text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded">
                        Est. ~{formatINR(result.smartSwap.primaryPlace.estimatedCost)}
                      </span>
                    </div>
                    <a
                      href={result.smartSwap.primaryPlace.mapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:text-emerald-900"
                    >
                      <span>Maps</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>

                  {result.smartSwap.runnerUpPlaces && result.smartSwap.runnerUpPlaces.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-100">
                      {result.smartSwap.runnerUpPlaces.map((runner) => (
                        <button
                          key={runner.id}
                          type="button"
                          onClick={() => handleSelectRunnerUp(runner)}
                          className="px-2 py-1 rounded-lg bg-slate-50 hover:bg-emerald-50 border border-slate-200 text-[10px] font-medium text-slate-700 cursor-pointer"
                        >
                          Use {runner.displayName} (~{formatINR(runner.estimatedCost)})
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Risk Guard Status on Goal Sweeps */}
              {isAutoPayPaused ? (
                <div className="relative flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-amber-200 text-[11px] text-amber-900">
                  <span className="flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span>Goal sweeps paused for card bills — swap savings stay in Safe Pool.</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowBufferTooltip(!showBufferTooltip)}
                    className="font-mono font-bold text-slate-500 hover:text-slate-900 cursor-pointer"
                    aria-label="Safe Pool buffer details"
                  >
                    ⓘ
                  </button>
                  {showBufferTooltip && (
                    <div className="absolute right-0 bottom-full mb-1 z-30 w-60 p-2 rounded-lg bg-slate-900 text-white text-[10px] shadow-lg">
                      Silent Risk Guard is active because upcoming credit card bills exceed 20% of salary.
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex items-center gap-1.5 text-[11px] text-emerald-800 font-medium">
                  <Target className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>Estimated savings can sweep straight into {result.primaryGoalTitle}.</span>
                </div>
              )}
            </div>
          )}

          {/* Buy / Wait / Skip (+ Take Estimated Swap) Action Buttons */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {result.smartSwap && (
              <button
                type="button"
                disabled={isDecisionRecorded}
                onClick={() => handlePurchaseAction("swap")}
                className="px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>{result.smartSwap.swapButtonText}</span>
              </button>
            )}
            <button
              type="button"
              disabled={isDecisionRecorded}
              onClick={() => handlePurchaseAction("buy")}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-colors disabled:opacity-45 cursor-pointer ${
                result.purchaseDecision === "YES" && !result.smartSwap
                  ? "bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600"
                  : "bg-white hover:bg-slate-50 text-slate-800 border-slate-300"
              }`}
            >
              Buy ({formatINR(result.amount)})
            </button>
            <button
              type="button"
              disabled={isDecisionRecorded}
              onClick={() => handlePurchaseAction("wait")}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-colors disabled:opacity-45 cursor-pointer ${
                result.purchaseDecision === "WAIT"
                  ? "bg-amber-500 hover:bg-amber-600 text-slate-950 border-amber-600"
                  : "bg-white hover:bg-amber-50 text-slate-800 border-slate-300"
              }`}
            >
              Wait
            </button>
            <button
              type="button"
              disabled={isDecisionRecorded}
              onClick={() => handlePurchaseAction("skip")}
              className="px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-900 hover:bg-black disabled:opacity-45 text-white transition-colors cursor-pointer"
            >
              Skip &amp; Protect {formatINR(result.amount)}
            </button>
          </div>

          {/* Simple Explanation Toggle + How Was This Decided */}
          <div className="pt-2 border-t border-slate-100 space-y-2.5">
            <button
              type="button"
              onClick={() => setShowSimpler(!showSimpler)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer"
            >
              <Lightbulb className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
              <span>{showSimpler ? "Hide Simple Explanation" : "Explain Even Simpler (1 Sentence)"}</span>
              {showSimpler ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>

            {showSimpler && (
              <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200 text-xs text-amber-950 leading-relaxed">
                {result.coachAdvice.simplerOneLiner}
              </div>
            )}

            <AgentToolTrace
              toolCalls={result.toolCalls}
              source={result.source}
              verification={result.verification}
              usedRuleFallback={result.usedRuleFallback}
              fallbackReason={result.fallbackReason}
            />
          </div>
        </div>
      )}

      {/* ANSWER TYPE 2: BUDGET / GIFT / LENDING / UNCLEAR QUESTION (NO VERDICT BADGE, NO SWAP) */}
      {result && result.answerKind === "question" && (
        <div
          data-testid="payguard-question-card"
          className="rounded-2xl p-4 sm:p-5 bg-white border-2 border-slate-200 shadow-sm space-y-3.5 animate-fade-in"
        >
          <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100">
            <div className="space-y-1">
              <div className="text-[11px] font-mono text-slate-500">
                Question: &ldquo;{result.query}&rdquo;
              </div>
              <p className="text-sm font-bold text-slate-900 leading-snug">
                {result.coachAdvice.directAnswer}
              </p>
            </div>
            {result.usedRuleFallback && (
              <span className="px-2.5 py-1 rounded-full text-[10px] font-mono font-bold bg-amber-50 text-amber-800 border border-amber-300 shrink-0">
                Rule-based fallback
              </span>
            )}
          </div>

          <ul className="space-y-1.5 text-xs text-slate-700">
            {result.coachAdvice.bulletPoints.slice(0, 3).map((pt, i) => (
              <li key={i} className="flex items-start gap-2 leading-relaxed">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0 mt-1.5" />
                <span>{pt}</span>
              </li>
            ))}
          </ul>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800 flex items-start gap-2">
            <ArrowRight className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
            <span>
              <strong>Next Step:</strong> {result.coachAdvice.concreteAction}
            </span>
          </div>

          <div className="pt-1 space-y-2.5">
            <button
              type="button"
              onClick={() => setShowSimpler(!showSimpler)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer"
            >
              <Lightbulb className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
              <span>{showSimpler ? "Hide Simple Explanation" : "Explain Even Simpler (1 Sentence)"}</span>
              {showSimpler ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>

            {showSimpler && (
              <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200 text-xs text-amber-950 leading-relaxed">
                {result.coachAdvice.simplerOneLiner}
              </div>
            )}

            <AgentToolTrace
              toolCalls={result.toolCalls}
              source={result.source}
              verification={result.verification}
              usedRuleFallback={result.usedRuleFallback}
              fallbackReason={result.fallbackReason}
            />
          </div>
        </div>
      )}

      {variant === "modal" && onClose && (
        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-mono text-slate-500 hover:text-slate-800 cursor-pointer"
          >
            Esc to close
          </button>
        </div>
      )}
    </div>
  );
};
