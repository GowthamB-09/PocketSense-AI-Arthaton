import test from "node:test";
import assert from "node:assert/strict";
import {
  ClientFinancialState,
  ClientFinancialStateSchema,
  buildSanitizedClientState,
} from "@/lib/ai/stateSchema";
import {
  check_purchase,
  get_safe_pool,
  runOfflinePayGuardAgent,
} from "@/lib/ai/payGuardTools";
import { buildRelativeDemoCalendarEvents } from "@/lib/finance/safePool";
import { clearRateLimitStore, checkRateLimit, readBoundedJsonBody } from "@/lib/security/apiGuards";
import { POST as coachPost } from "@/app/api/coach/route";
import { FinancialMemoryProfile, Transaction } from "@/types";

function makeCustomLiveState(): ClientFinancialState {
  const futureEvents = buildRelativeDemoCalendarEvents();
  const singleEvent = futureEvents.find((e) => e.category !== "autopay");
  return {
    monthlySalary: 120000,
    fixedEssentials: 40000,
    salaryCreditDay: 1,
    creditCardDues: 5000,
    totalLinkedBankCash: 75000,
    transactions: [
      {
        id: "tx_live_1",
        date: new Date().toISOString().split("T")[0],
        amount: 10000,
        merchant: "Swiggy Instamart",
        category: "Quick Commerce & Groceries",
        spendingType: "Impulse Want",
      },
    ],
    calendarEvents: singleEvent
      ? [
          {
            ...singleEvent,
            budget: 5000,
            isPreLocked: true,
            isPaid: false,
          },
        ]
      : [],
    goals: [
      {
        id: "goal_emergency",
        title: "Emergency Reserve",
        targetAmount: 100000,
        currentAmount: 50000,
        category: "Emergency",
      },
    ],
  };
}

test("Change 1: Pay Guard tools compute against custom live state instead of synthetic constants", () => {
  const customState = makeCustomLiveState();
  // Safe Pool = 120,000 - 40,000 - 10,000 - 5,000 = 65,000
  const pool = get_safe_pool(customState);
  assert.equal(pool.dataSource, "live_user_state");
  assert.equal(pool.monthlySalary, 120000);
  assert.equal(pool.fixedBillsAndSips, 40000);
  assert.equal(pool.spentThisMonth, 10000);
  assert.equal(pool.ringFencedEventsAmount, 5000);
  assert.equal(pool.netSafePool, 65000);
  assert.equal(pool.primaryGoal.title, "Emergency Reserve");

  const purchase = check_purchase(4500, "Sneakers & Footwear", customState);
  assert.equal(purchase.netSafePoolBefore, 65000);
  assert.equal(purchase.netSafePoolAfter, 60500);

  const agentResult = runOfflinePayGuardAgent("Can I spend 70000 on a laptop?", undefined, customState);
  assert.equal(agentResult.verdict, "BLOCKED");
  assert.match(agentResult.reply, /65,000/);
});

test("State Sanitizer & Zod Schema strip rawSms and upiRef while validating schema", () => {
  const profile: FinancialMemoryProfile = {
    userName: "Rohan",
    role: "Engineer",
    monthlySalary: 95000,
    fixedEssentials: 35000,
    salaryCreditDay: 1,
    daysInMonth: 30,
    currentDayOfMonth: 10,
    disciplineStreak: 4,
    totalSavedToJars: 12000,
    vulnerabilityZones: [],
    activeTraps: [],
    goals: [],
    knownMerchants: {},
    pastImpulseDecisions: [],
    creditCardDues: 4000,
    totalLinkedBankCash: 55000,
    calendarEvents: [],
  };

  const txs: Transaction[] = [
    {
      id: "tx_secret",
      date: "2026-12-01",
      amount: 1200,
      merchant: "Blue Tokai",
      category: "Dining & Social",
      spendingType: "Impulse Want",
      rawSms: "CONFIDENTIAL A/C 9988776655 debited",
      upiRef: "UTR99887766",
    },
  ];

  const sanitized = buildSanitizedClientState(profile, txs);
  const jsonText = JSON.stringify(sanitized);

  assert.doesNotMatch(jsonText, /CONFIDENTIAL|9988776655|UTR99887766/);
  const parsed = ClientFinancialStateSchema.safeParse(sanitized);
  assert.equal(parsed.success, true);
});

test("/api/coach validates live client state via Zod, computes answers, and flags fallback transparently", async () => {
  clearRateLimitStore();
  const customState = makeCustomLiveState();

  const okReq = new Request("http://localhost/api/coach", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.88" },
    body: JSON.stringify({
      prompt: "Can I spend 2000 on dinner?",
      aiConsentGranted: false,
      state: customState,
    }),
  });
  const okRes = await coachPost(okReq);
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.usedRuleFallback, true);
  assert.equal(okBody.dataSource, "live_user_state");
  assert.equal(okBody.purchaseCheck.netSafePoolBefore, 65000);

  // Invalid state payload must be rejected with 400
  const badStateReq = new Request("http://localhost/api/coach", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.88" },
    body: JSON.stringify({
      prompt: "Can I spend 2000?",
      state: { ...customState, monthlySalary: -100 },
    }),
  });
  const badRes = await coachPost(badStateReq);
  assert.equal(badRes.status, 400);
});

test("Security guards: rate limiter blocks after limit and bounded JSON reader rejects oversized bodies", async () => {
  clearRateLimitStore();
  const req1 = new Request("http://localhost/api/test", {
    headers: { "x-forwarded-for": "192.168.1.9" },
  });
  assert.equal(checkRateLimit(req1, { routeKey: "test", maxRequests: 2, windowMs: 60_000 }, 1000).allowed, true);
  assert.equal(checkRateLimit(req1, { routeKey: "test", maxRequests: 2, windowMs: 60_000 }, 1001).allowed, true);
  const blocked = checkRateLimit(req1, { routeKey: "test", maxRequests: 2, windowMs: 60_000 }, 1002);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 1);

  const bigReq = new Request("http://localhost/api/test", {
    method: "POST",
    body: JSON.stringify({ text: "x".repeat(500) }),
  });
  const bounded = await readBoundedJsonBody(bigReq, 100);
  assert.equal(bounded.ok, false);
  if (!bounded.ok) {
    assert.equal(bounded.status, 413);
  }
});
