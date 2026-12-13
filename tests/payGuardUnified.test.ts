import test from "node:test";
import assert from "node:assert/strict";
import {
  buildLivePayGuardPresets,
  createPayGuardActionGuard,
  evaluatePayGuardRequest,
} from "@/lib/ai/payGuardClient";
import { ClientFinancialState } from "@/lib/ai/stateSchema";
import { buildRelativeDemoCalendarEvents } from "@/lib/finance/safePool";
import { POST as coachPost } from "@/app/api/coach/route";
import { clearRateLimitStore } from "@/lib/security/apiGuards";

function makeTestState(): ClientFinancialState {
  const demoEvents = buildRelativeDemoCalendarEvents();
  const futureBirthday = demoEvents.find((e) => e.category !== "autopay");
  const nextBillDate = new Date();
  nextBillDate.setDate(nextBillDate.getDate() + 4);
  const billISO = nextBillDate.toISOString().split("T")[0];

  const customEvents = [
    {
      id: "evt_custom_bill",
      title: "Axis Card Bill",
      date: billISO,
      budget: 9500,
      category: "autopay" as const,
      isPreLocked: true,
      isPaid: false,
    },
    ...(futureBirthday ? [{ ...futureBirthday, budget: 2500 }] : []),
  ];

  return {
    monthlySalary: 90000,
    fixedEssentials: 35000,
    salaryCreditDay: 1,
    creditCardDues: 9500,
    totalLinkedBankCash: 55000,
    transactions: [
      {
        id: "tx_pg_1",
        date: new Date().toISOString().split("T")[0],
        amount: 5000,
        merchant: "Swiggy",
        category: "Dining & Social",
        spendingType: "Impulse Want",
      },
    ],
    calendarEvents: customEvents,
    goals: [
      {
        id: "goal_trip",
        title: "Japan Trip",
        targetAmount: 150000,
        currentAmount: 45000,
        category: "Travel",
      },
    ],
  };
}

function makeLocalCoachFetcher(): typeof fetch {
  return (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request("http://localhost/api/coach", {
      method: init?.method || "POST",
      headers: init?.headers,
      body: init?.body,
    });
    return coachPost(req);
  }) as unknown as typeof fetch;
}

test("PayGuard unified evaluator: YES purchase returns YES badge, before/after numbers, and estimate swap", async () => {
  clearRateLimitStore();
  const state = makeTestState();

  const res = await evaluatePayGuardRequest({
    query: "Can I spend ₹800 on dinner?",
    aiConsentGranted: false,
    sanitizedState: state,
    isAutoPayPaused: false,
    fetchFn: makeLocalCoachFetcher(),
  });

  assert.equal(res.answerKind, "purchase");
  assert.equal(res.purchaseDecision, "YES");
  assert.equal(res.verdict, "APPROVED");
  assert.ok(res.safePoolAfter === res.safePoolBefore - 800);
  assert.ok(res.dailySafeBefore >= res.dailySafeAfter);
  assert.ok(res.reasonLine.length > 10);
  assert.ok(res.smartSwap);
  assert.equal(res.smartSwap?.isEstimate, true);
  assert.ok((res.smartSwap?.swapCost ?? 9999) < 800);
});

test("PayGuard unified evaluator: WAIT purchase includes earliest affordable date & wait reason", async () => {
  clearRateLimitStore();
  const state = makeTestState();

  const res = await evaluatePayGuardRequest({
    query: "Can I spend ₹4,500 on sneakers?",
    aiConsentGranted: false,
    sanitizedState: state,
    isAutoPayPaused: false,
    fetchFn: makeLocalCoachFetcher(),
  });

  assert.equal(res.answerKind, "purchase");
  assert.equal(res.purchaseDecision, "WAIT");
  assert.equal(res.verdict, "CAUTION");
  assert.match(res.earliestAffordableDate || "", /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(res.earliestAffordableLabel && res.earliestAffordableLabel.length > 4);
  assert.ok(res.waitReason && res.waitReason.length > 10);
  assert.ok(res.smartSwap?.isEstimate);
});

test("PayGuard unified evaluator: NO purchase blocks unaffordable spend and omits swap", async () => {
  clearRateLimitStore();
  const state = makeTestState();

  const res = await evaluatePayGuardRequest({
    query: "Can I spend ₹95,000 on a bike?",
    aiConsentGranted: false,
    sanitizedState: state,
    isAutoPayPaused: false,
    fetchFn: makeLocalCoachFetcher(),
  });

  assert.equal(res.answerKind, "purchase");
  assert.equal(res.purchaseDecision, "NO");
  assert.equal(res.verdict, "BLOCKED");
  assert.ok(res.shortfallAmount > 0);
  assert.equal(res.smartSwap, null);
});

test("PayGuard unified evaluator: budget question returns question answer without purchase verdict badge or swap", async () => {
  clearRateLimitStore();
  const state = makeTestState();

  const res = await evaluatePayGuardRequest({
    query: "How much can I spend in 5 days?",
    aiConsentGranted: false,
    sanitizedState: state,
    isAutoPayPaused: false,
    fetchFn: makeLocalCoachFetcher(),
  });

  assert.equal(res.answerKind, "question");
  assert.equal(res.intent, "budget_question");
  assert.equal(res.purchaseDecision, undefined);
  assert.equal(res.smartSwap, null);
  assert.ok(res.coachAdvice.bulletPoints.length >= 2);
  assert.ok(res.coachAdvice.concreteAction.length > 5);
});

test("PayGuard unified evaluator: missing price asks clarifying question without defaulting to YES", async () => {
  clearRateLimitStore();
  const state = makeTestState();

  const res = await evaluatePayGuardRequest({
    query: "Should I buy sneakers?",
    aiConsentGranted: false,
    sanitizedState: state,
    isAutoPayPaused: false,
    fetchFn: makeLocalCoachFetcher(),
  });

  assert.equal(res.answerKind, "question");
  assert.equal(res.intent, "unclear");
  assert.equal(res.verdict, "CLARIFY");
  assert.equal(res.purchaseDecision, undefined);
  assert.equal(res.smartSwap, null);
});

test("PayGuard API failure / timeout fallback: labels Rule-based fallback and NEVER defaults to YES", async () => {
  const state = makeTestState();

  // Simulated hung API request that exceeds client timeout
  const hangingFetcher = ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("Aborted", "AbortError"));
      });
    })) as unknown as typeof fetch;

  const blockedRes = await evaluatePayGuardRequest({
    query: "Can I buy a ₹95,000 bike?",
    aiConsentGranted: true,
    sanitizedState: state,
    isAutoPayPaused: false,
    fetchFn: hangingFetcher,
    timeoutMs: 25,
  });

  assert.equal(blockedRes.usedRuleFallback, true);
  assert.match(blockedRes.fallbackReason || "", /Rule-based fallback/i);
  assert.equal(blockedRes.purchaseDecision, "NO", "Timed-out fallback must never default to YES");
  assert.equal(blockedRes.verdict, "BLOCKED");

  // Simulated HTTP 500 on WAIT item
  const errorFetcher = (async () =>
    new Response(JSON.stringify({ error: "Server down" }), {
      status: 500,
    })) as unknown as typeof fetch;

  const waitRes = await evaluatePayGuardRequest({
    query: "New sneakers ₹4,500",
    aiConsentGranted: true,
    sanitizedState: state,
    isAutoPayPaused: false,
    fetchFn: errorFetcher,
  });

  assert.equal(waitRes.usedRuleFallback, true);
  assert.equal(waitRes.purchaseDecision, "WAIT");
});

test("PayGuard stale request cancellation rejects earlier aborted request cleanly", async () => {
  const state = makeTestState();
  const controller = new AbortController();

  const slowFetcher = ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("Aborted", "AbortError"));
      });
    })) as unknown as typeof fetch;

  const pending = evaluatePayGuardRequest({
    query: "Can I buy ₹3,000 shoes?",
    aiConsentGranted: false,
    sanitizedState: state,
    isAutoPayPaused: false,
    fetchFn: slowFetcher,
    signal: controller.signal,
    timeoutMs: 5000,
  });

  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
});

test("PayGuard modal vs inline parity & dynamic presets from live state", async () => {
  clearRateLimitStore();
  const customState = makeTestState();

  const presets = buildLivePayGuardPresets(customState);
  const allLabels = [...presets.purchasePresets, ...presets.questionPresets]
    .map((p) => p.label)
    .join(" | ");
  assert.doesNotMatch(allLabels, /17,908|30,592|New iPhone/);
  assert.match(allLabels, /Japan Trip/);
  assert.match(allLabels, /9,500/);

  // Double-click action guard blocks duplicate ledger / sweep writes per evaluationId
  const actionGuard = createPayGuardActionGuard();
  let writes = 0;
  const triggerAction = (evalId: string) => {
    if (!actionGuard.tryAcquire(evalId)) return;
    writes += 1;
  };
  triggerAction("eval_1");
  triggerAction("eval_1"); // rapid second click ignored
  assert.equal(writes, 1);
  assert.equal(actionGuard.isLocked("eval_1"), true);

  // Same evaluator powers both modal and inline variants
  const modalCall = await evaluatePayGuardRequest({
    query: "Can I buy ₹4,500 sneakers?",
    aiConsentGranted: false,
    sanitizedState: customState,
    isAutoPayPaused: false,
    fetchFn: makeLocalCoachFetcher(),
  });
  const inlineCall = await evaluatePayGuardRequest({
    query: "Can I buy ₹4,500 sneakers?",
    aiConsentGranted: false,
    sanitizedState: customState,
    isAutoPayPaused: false,
    fetchFn: makeLocalCoachFetcher(),
  });

  assert.equal(modalCall.purchaseDecision, inlineCall.purchaseDecision);
  assert.equal(modalCall.safePoolBefore, inlineCall.safePoolBefore);
  assert.equal(modalCall.safePoolAfter, inlineCall.safePoolAfter);
  assert.equal(modalCall.dailySafeBefore, inlineCall.dailySafeBefore);
  assert.equal(modalCall.dailySafeAfter, inlineCall.dailySafeAfter);
  assert.equal(modalCall.earliestAffordableDate, inlineCall.earliestAffordableDate);
  assert.equal(modalCall.reasonLine, inlineCall.reasonLine);
});
