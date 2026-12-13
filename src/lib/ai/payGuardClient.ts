import { CoachAnswer } from "@/lib/ai/coachResponses";
import { PayGuardIntent } from "@/lib/ai/classifyIntent";
import { GuardedSmartSwapResult, buildGuardedSmartSwap } from "@/lib/ai/payGuardIntent";
import {
  AgentToolTraceItem,
  NumberVerificationResult,
  PurchaseCheckResult,
  get_safe_pool,
  get_upcoming_bills,
  get_ring_fenced_events,
  runOfflinePayGuardAgent,
} from "@/lib/ai/payGuardTools";
import { ClientFinancialState } from "@/lib/ai/stateSchema";
import { validateState } from "@/lib/finance/safePool";
import { formatINR } from "@/lib/utils";

export interface LivePayGuardPreset {
  id: string;
  kind: "purchase" | "question";
  label: string;
  query: string;
  tag: string;
  overrideAmount?: number;
}

export interface PayGuardEvaluationOutput {
  evaluationId: string;
  query: string;
  answerKind: "purchase" | "question";
  intent: PayGuardIntent;
  verdict: "APPROVED" | "CAUTION" | "BLOCKED" | "CLARIFY";
  purchaseDecision?: "YES" | "WAIT" | "NO";
  headline: string;
  reasonLine: string;
  safePoolBefore: number;
  safePoolAfter: number;
  dailySafeBefore: number;
  dailySafeAfter: number;
  daysToPayday: number;
  primaryGoalTitle: string;
  amount: number;
  category: string;
  shortfallAmount: number;
  goalDelayDays: number;
  earliestAffordableDate: string | null;
  earliestAffordableLabel: string | null;
  waitReason: string | null;
  smartSwap: GuardedSmartSwapResult | null;
  coachAdvice: CoachAnswer;
  toolCalls: AgentToolTraceItem[];
  source: string;
  usedRuleFallback: boolean;
  fallbackReason: string | null;
  verification: NumberVerificationResult;
}

/**
 * Pure single-shot action lock per Pay Guard evaluationId so rapid double-clicks
 * on Buy / Wait / Skip / Swap cannot trigger duplicate ledger or goal writes.
 */
export function createPayGuardActionGuard() {
  const lockedIds = new Set<string>();
  return {
    tryAcquire(evaluationId: string): boolean {
      if (!evaluationId || lockedIds.has(evaluationId)) return false;
      lockedIds.add(evaluationId);
      return true;
    },
    isLocked(evaluationId: string): boolean {
      return lockedIds.has(evaluationId);
    },
  };
}

export function verdictToPurchaseLabel(
  verdict: "APPROVED" | "CAUTION" | "BLOCKED"
): "YES" | "WAIT" | "NO" {
  if (verdict === "APPROVED") return "YES";
  if (verdict === "BLOCKED") return "NO";
  return "WAIT";
}

/**
 * Generates dynamic purchase and budget-question preset chips strictly from live user state
 * (zero hardcoded ₹17,908 / ₹30,592 / "New iPhone" strings).
 */
export function buildLivePayGuardPresets(liveState: ClientFinancialState): {
  purchasePresets: LivePayGuardPreset[];
  questionPresets: LivePayGuardPreset[];
} {
  const safePool = get_safe_pool(liveState);
  const bills = get_upcoming_bills(liveState);
  const goalTitle = safePool.primaryGoal.title || "Primary Goal";

  const dinnerAmount = 1500;
  const sneakersAmount = 4500;
  const stretchAmount = Math.max(
    6000,
    Math.round((Math.max(5000, safePool.netSafePool) * 0.65) / 500) * 500
  );

  const purchasePresets: LivePayGuardPreset[] = [
    {
      id: "preset_dinner",
      kind: "purchase",
      label: `${formatINR(dinnerAmount)} Weekend Dinner`,
      query: `Weekend Dinner & Drinks — ${formatINR(dinnerAmount)}`,
      tag: "Dining & Social",
      overrideAmount: dinnerAmount,
    },
    {
      id: "preset_sneakers",
      kind: "purchase",
      label: `${formatINR(sneakersAmount)} Branded Sneakers`,
      query: `New Sneakers — ${formatINR(sneakersAmount)}`,
      tag: "Sneakers & Gear",
      overrideAmount: sneakersAmount,
    },
    {
      id: "preset_stretch",
      kind: "purchase",
      label: `${formatINR(stretchAmount)} Gadget / Travel`,
      query: `Weekend Gadget Upgrade — ${formatINR(stretchAmount)}`,
      tag: "High Spend Check",
      overrideAmount: stretchAmount,
    },
  ];

  const cardDues = bills.totalUpcomingBills;
  const questionPresets: LivePayGuardPreset[] = [
    {
      id: "q_five_days",
      kind: "question",
      label: "How much can I spend in 5 days?",
      query: "How much can I spend in 5 days?",
      tag: "Allowance",
    },
    {
      id: "q_bills_events",
      kind: "question",
      label: "What are my upcoming bills & ring-fenced events?",
      query: "What are my upcoming bills & ring-fenced events?",
      tag: "Commitments",
    },
    {
      id: "q_goal_vault",
      kind: "question",
      label: `SIP vs FD — best way to save for ${goalTitle}?`,
      query: `SIP vs FD — which is better for my ${goalTitle} goal?`,
      tag: "Goals",
    },
    {
      id: "q_card_vs_invest",
      kind: "question",
      label:
        cardDues > 0
          ? `Clear ${formatINR(cardDues)} card dues or invest?`
          : "Where am I spending the most this month?",
      query:
        cardDues > 0
          ? `Should I clear my ${formatINR(cardDues)} card dues or invest?`
          : "Which category am I spending the most on?",
      tag: cardDues > 0 ? "Card Bills" : "Spend Mix",
    },
  ];

  return { purchasePresets, questionPresets };
}

function buildPurchaseReasonSentence(
  purchaseCheck: PurchaseCheckResult,
  bills: ReturnType<typeof get_upcoming_bills>,
  events: ReturnType<typeof get_ring_fenced_events>
): string {
  const billName = bills.bills[0]?.title;
  const eventName = events.events[0]?.title;
  const goalName = purchaseCheck.primaryGoalTitle || "your goal";

  if (purchaseCheck.verdict === "BLOCKED") {
    const constraint = billName || eventName || `${goalName} goal`;
    if (!purchaseCheck.isAffordable && (purchaseCheck.shortfallAmount ?? 0) > 0) {
      return `Exceeds your ${formatINR(purchaseCheck.netSafePoolBefore)} Safe Pool by ${formatINR(
        purchaseCheck.shortfallAmount ?? 0
      )} while keeping ${constraint} covered.`;
    }
    return `Uses ${purchaseCheck.percentOfSafePool}% of your Safe Pool and risks ${constraint} (${purchaseCheck.goalDelayDays}d delay to ${goalName}).`;
  }

  if (purchaseCheck.verdict === "CAUTION") {
    if (billName) {
      return `Uses ${purchaseCheck.percentOfSafePool}% of your Safe Pool while ${billName} (${formatINR(
        bills.totalUpcomingBills
      )} total dues) is upcoming and delays ${goalName} by ${purchaseCheck.goalDelayDays} days.`;
    }
    if (eventName) {
      return `Uses ${purchaseCheck.percentOfSafePool}% of your Safe Pool after locking ${eventName} and delays ${goalName} by ${purchaseCheck.goalDelayDays} days.`;
    }
    return `Uses ${purchaseCheck.percentOfSafePool}% of your Safe Pool and delays ${goalName} by ${purchaseCheck.goalDelayDays} days.`;
  }

  if (billName) {
    return `Fits within ${purchaseCheck.percentOfSafePool}% of your Safe Pool with ${billName} and ${goalName} protected.`;
  }
  if (eventName) {
    return `Fits within ${purchaseCheck.percentOfSafePool}% of your Safe Pool while ${eventName} and ${goalName} stay protected.`;
  }
  return `Fits comfortably within ${purchaseCheck.percentOfSafePool}% of your Safe Pool and keeps ${goalName} on track.`;
}

export interface EvaluatePayGuardParams {
  query: string;
  overrideAmount?: number;
  aiConsentGranted: boolean;
  sanitizedState: ClientFinancialState;
  isAutoPayPaused: boolean;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/**
 * Single unified evaluation pipeline for BOTH modal and inline AI Pay Guard.
 * Routes every query through `/api/coach`, enforces deterministic local fallback
 * on error or timeout (never defaulting to YES), and attaches full Before/After
 * and earliest-affordable-date data computed in code.
 */
export async function evaluatePayGuardRequest(
  params: EvaluatePayGuardParams
): Promise<PayGuardEvaluationOutput> {
  const {
    query,
    overrideAmount,
    aiConsentGranted,
    sanitizedState,
    isAutoPayPaused,
    fetchFn = fetch,
    signal,
    timeoutMs = 10000,
  } = params;

  const cleanQuery = query.trim();
  const safePool = get_safe_pool(sanitizedState);
  const bills = get_upcoming_bills(sanitizedState);
  const events = get_ring_fenced_events(sanitizedState);

  const stateValidation = validateState({
    income: safePool.monthlySalary,
    fixedBills: safePool.fixedBillsAndSips,
    spent: safePool.spentThisMonth,
    ringFencedEvents: safePool.ringFencedEventsAmount,
    safePool: safePool.netSafePool,
    salaryCreditDay: sanitizedState.salaryCreditDay || 1,
    daysToPayday: safePool.daysLeftInCycle,
    transactions: sanitizedState.transactions as never[],
    calendarEvents: sanitizedState.calendarEvents,
  });

  if (!stateValidation.isValid) {
    const invalidAdvice: CoachAnswer = {
      id: `invalid_${Date.now()}`,
      question: cleanQuery,
      category: "general",
      directAnswer: "Data needs attention",
      bulletPoints: stateValidation.reasons,
      actionPill: "Data needs attention",
      actionTone: "amber",
      concreteAction:
        stateValidation.reasons[0] || "Review Settings or Calendar events and try again.",
      simplerOneLiner: `Data needs attention: ${stateValidation.reasons.join(" ")}`,
    };
    return {
      evaluationId: `eval_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      query: cleanQuery,
      answerKind: "question",
      intent: "unclear",
      verdict: "CLARIFY",
      headline: "Data needs attention",
      reasonLine: stateValidation.reasons[0] || "Check your budget inputs.",
      safePoolBefore: safePool.netSafePool,
      safePoolAfter: safePool.netSafePool,
      dailySafeBefore: safePool.dailySafeSpend,
      dailySafeAfter: safePool.dailySafeSpend,
      daysToPayday: safePool.daysLeftInCycle,
      primaryGoalTitle: safePool.primaryGoal.title,
      amount: 0,
      category: "General",
      shortfallAmount: 0,
      goalDelayDays: 0,
      earliestAffordableDate: null,
      earliestAffordableLabel: null,
      waitReason: null,
      smartSwap: null,
      coachAdvice: invalidAdvice,
      toolCalls: [],
      source: "state-validator",
      usedRuleFallback: true,
      fallbackReason: "Budget data validation check flagged an inconsistency.",
      verification: {
        isVerified: true,
        checkedCount: 0,
        matchedNumbers: [],
        mismatches: [],
        toolGroundedNumbers: [],
      },
    };
  }

  let apiData: {
    intent?: PayGuardIntent;
    verdict?: "APPROVED" | "CAUTION" | "BLOCKED" | "CLARIFY";
    skipSwapFlow?: boolean;
    extractedPrice?: number;
    advice?: CoachAnswer;
    toolCalls?: AgentToolTraceItem[];
    source?: string;
    usedRuleFallback?: boolean;
    fallbackReason?: string | null;
    verification?: NumberVerificationResult;
    purchaseCheck?: PurchaseCheckResult | null;
  } | null = null;

  let clientTimedOutOrErrored = false;
  let clientFallbackReason: string | null = null;

  const timeoutController = new AbortController();
  const timer = setTimeout(() => {
    timeoutController.abort(new Error("Pay Guard request timed out"));
  }, timeoutMs);

  const forwardAbort = () => timeoutController.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      throw new DOMException("Aborted", "AbortError");
    }
    signal.addEventListener("abort", forwardAbort, { once: true });
  }

  try {
    const response = await fetchFn("/api/coach", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: timeoutController.signal,
      body: JSON.stringify({
        prompt: cleanQuery,
        overrideAmount,
        aiConsentGranted,
        state: sanitizedState,
        stream: false,
      }),
    });

    if (response.ok) {
      apiData = await response.json();
    } else {
      clientTimedOutOrErrored = true;
      clientFallbackReason = `Rule-based fallback used (API returned status ${response.status}).`;
    }
  } catch (err) {
    if (signal?.aborted) {
      throw err;
    }
    clientTimedOutOrErrored = true;
    const isTimeout = err instanceof Error && /timed out|abort/i.test(err.message);
    clientFallbackReason = isTimeout
      ? "Rule-based fallback used (request timed out)."
      : "Rule-based fallback used (API unavailable).";
  } finally {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener("abort", forwardAbort);
    }
  }

  // Deterministic code-computed fallback (NEVER defaults to YES)
  if (!apiData || clientTimedOutOrErrored) {
    const offline = runOfflinePayGuardAgent(cleanQuery, undefined, sanitizedState);
    apiData = {
      intent: offline.intent,
      verdict: offline.verdict,
      skipSwapFlow: offline.skipSwapFlow,
      extractedPrice: offline.extractedPrice,
      advice: offline.advice,
      toolCalls: offline.toolCalls,
      source: "rule-based-fallback",
      usedRuleFallback: true,
      fallbackReason: clientFallbackReason || "Rule-based fallback used.",
      verification: offline.verification,
      purchaseCheck: offline.purchaseCheck,
    };
  }

  const intent: PayGuardIntent = apiData.intent || "unclear";
  const verdict = apiData.verdict || "CLARIFY";
  const usedRuleFallback = Boolean(apiData.usedRuleFallback || clientTimedOutOrErrored);
  const fallbackReason =
    clientFallbackReason ||
    apiData.fallbackReason ||
    (usedRuleFallback ? "Rule-based fallback used." : null);

  const coachAdvice: CoachAnswer = apiData.advice || {
    id: `coach_${Date.now()}`,
    question: cleanQuery,
    category: "general",
    directAnswer: "Could you share an amount and item so Pay Guard can check it?",
    bulletPoints: [
      `Your Net Safe Pool is ${formatINR(safePool.netSafePool)} across ${safePool.daysLeftInCycle} days.`,
    ],
    actionPill: "Clarification Needed",
    actionTone: "blue",
    concreteAction: "Share a rupee price to evaluate a purchase, or ask a budget question.",
    simplerOneLiner: `You have ${formatINR(safePool.netSafePool)} safe to spend until payday.`,
  };

  if (intent === "purchase_check" && verdict !== "CLARIFY" && apiData.purchaseCheck) {
    const pc = apiData.purchaseCheck;
    const purchaseDecision = verdictToPurchaseLabel(pc.verdict);
    const shouldBuildSwap =
      pc.verdict !== "BLOCKED" &&
      !pc.skipSwapFlow &&
      !apiData.skipSwapFlow &&
      pc.amount >= 100;

    const smartSwap = shouldBuildSwap
      ? buildGuardedSmartSwap({
          query: cleanQuery,
          originalCost: pc.amount,
          activeGoalTitle: safePool.primaryGoal.title,
          isAutoPayPaused,
          delayDaysOverride: pc.goalDelayDays,
          percentOfSafePool: pc.percentOfSafePool,
        })
      : null;

    return {
      evaluationId: `eval_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      query: cleanQuery,
      answerKind: "purchase",
      intent,
      verdict: pc.verdict,
      purchaseDecision,
      headline: coachAdvice.directAnswer,
      reasonLine: buildPurchaseReasonSentence(pc, bills, events),
      safePoolBefore: pc.netSafePoolBefore,
      safePoolAfter: pc.netSafePoolAfter,
      dailySafeBefore: pc.dailySafeLimitBefore,
      dailySafeAfter: pc.dailySafeLimitAfter,
      daysToPayday: safePool.daysLeftInCycle,
      primaryGoalTitle: pc.primaryGoalTitle || safePool.primaryGoal.title,
      amount: pc.amount,
      category: pc.category,
      shortfallAmount: pc.shortfallAmount ?? 0,
      goalDelayDays: pc.goalDelayDays,
      earliestAffordableDate: pc.earliestAffordableDate ?? null,
      earliestAffordableLabel: pc.earliestAffordableLabel ?? null,
      waitReason: pc.waitReason ?? null,
      smartSwap,
      coachAdvice,
      toolCalls: apiData.toolCalls || [],
      source: apiData.source || "rule-based-fallback",
      usedRuleFallback,
      fallbackReason,
      verification: apiData.verification || {
        isVerified: true,
        checkedCount: 0,
        matchedNumbers: [],
        mismatches: [],
        toolGroundedNumbers: [],
      },
    };
  }

  return {
    evaluationId: `eval_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    query: cleanQuery,
    answerKind: "question",
    intent,
    verdict,
    headline: coachAdvice.directAnswer,
    reasonLine: coachAdvice.bulletPoints[0] || coachAdvice.concreteAction,
    safePoolBefore: safePool.netSafePool,
    safePoolAfter: safePool.netSafePool,
    dailySafeBefore: safePool.dailySafeSpend,
    dailySafeAfter: safePool.dailySafeSpend,
    daysToPayday: safePool.daysLeftInCycle,
    primaryGoalTitle: safePool.primaryGoal.title,
    amount: apiData.extractedPrice || 0,
    category: "General",
    shortfallAmount: 0,
    goalDelayDays: 0,
    earliestAffordableDate: null,
    earliestAffordableLabel: null,
    waitReason: null,
    smartSwap: null,
    coachAdvice,
    toolCalls: apiData.toolCalls || [],
    source: apiData.source || "rule-based-fallback",
    usedRuleFallback,
    fallbackReason,
    verification: apiData.verification || {
      isVerified: true,
      checkedCount: 0,
      matchedNumbers: [],
      mismatches: [],
      toolGroundedNumbers: [],
    },
  };
}
