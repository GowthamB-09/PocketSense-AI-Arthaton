import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRelativeDemoCalendarEvents,
  calculateDaysToPayday,
  computeSafePool,
  computeSafePoolFromState,
  formatLocalDateISO,
  sanitizeCalendarEventsRelativeToToday,
  validateState,
} from "@/lib/finance/safePool";
import { get_safe_pool, runOfflinePayGuardAgent } from "@/lib/ai/payGuardTools";
import { INITIAL_CALENDAR_EVENTS, SYNTHETIC_DEMO_PROFILE, SYNTHETIC_TRANSACTIONS } from "@/lib/demo/syntheticStudentData";

test("calculateDaysToPayday computes from today & rolls payday to next month once passed", () => {
  // Before payday in same month (Dec 5 -> payday on 10th = 5 days)
  const beforePayday = calculateDaysToPayday(10, new Date(2026, 11, 5));
  assert.equal(beforePayday.daysRemaining, 5);
  assert.equal(beforePayday.nextPaydayISO, "2026-12-10");

  // Passed payday (Dec 10 -> payday on 1st rolls to Jan 1 = 22 days)
  const passedPayday = calculateDaysToPayday(1, new Date(2026, 11, 10));
  assert.equal(passedPayday.daysRemaining, 22);
  assert.equal(passedPayday.nextPaydayISO, "2027-01-01");

  // Exactly on payday (Dec 1 -> rolls next payday to Jan 1 = 31 days)
  const onPayday = calculateDaysToPayday(1, new Date(2026, 11, 1));
  assert.equal(onPayday.daysRemaining, 31);
  assert.equal(onPayday.isPayday, true);
  assert.equal(onPayday.nextPaydayISO, "2027-01-01");

  // Handles 31st credit day clamping in short month (Feb)
  const jan31Rollover = calculateDaysToPayday(31, new Date(2026, 0, 31));
  assert.equal(jan31Rollover.nextPaydayISO, "2026-02-28");
  assert.equal(jan31Rollover.daysRemaining, 28);
});

test("computeSafePool enforces income - fixedBills - spent - ringFencedEvents without double-counting cards", () => {
  const pool = computeSafePoolFromState(SYNTHETIC_DEMO_PROFILE, SYNTHETIC_TRANSACTIONS);
  // 75,000 - 32,000 - 12,408 - 2,500 = 28,092
  assert.equal(pool.income, 75000);
  assert.equal(pool.fixedBills, 32000);
  assert.equal(pool.spent, 12408);
  assert.equal(pool.ringFencedEvents, 2500);
  assert.equal(pool.safePool, 28092);
  assert.equal(pool.cardBillsAccountedInFixedOrSpent, true);
  assert.match(pool.cardBillsAccountingNote, /without deducting twice/i);

  // Matches get_safe_pool() 1:1
  const toolPool = get_safe_pool();
  assert.equal(toolPool.netSafePool, pool.safePool);

  // Adding a credit card transaction reduces Safe Pool via spent, never via double-deduction
  const extraCardSpend = computeSafePoolFromState(SYNTHETIC_DEMO_PROFILE, [
    ...SYNTHETIC_TRANSACTIONS,
    {
      id: "tx_extra_cc",
      date: formatLocalDateISO(new Date()),
      amount: 1000,
      merchant: "Amazon",
      category: "Shopping & Gear",
      spendingType: "Impulse Want",
      bank: "ICICI Credit Card",
    },
  ]);
  assert.equal(extraCardSpend.safePool, 27092);
});

test("demo calendar events are generated relative to today and never in the past", () => {
  const ref = new Date(2026, 11, 10);
  const todayISO = formatLocalDateISO(ref);
  const events = buildRelativeDemoCalendarEvents(ref);
  assert.ok(events.length > 0);
  for (const evt of events) {
    assert.ok(evt.date >= todayISO, `Expected ${evt.id} (${evt.date}) >= ${todayISO}`);
  }

  // Sanitizing stale past November events shifts them relative to today
  const stale = sanitizeCalendarEventsRelativeToToday(
    [
      {
        id: "evt_icici_autopay",
        title: "ICICI Card AutoPay Due",
        date: "2026-11-24",
        budget: 9800,
        category: "autopay",
        isPreLocked: false,
        isPaid: false,
      },
    ],
    ref
  );
  assert.ok(stale[0].date >= todayISO);
});

test("validateState passes valid state and returns 'Data needs attention' before Pay Guard answers when invalid", () => {
  const pool = get_safe_pool();
  const valid = validateState({
    income: pool.monthlySalary,
    fixedBills: pool.fixedBillsAndSips,
    spent: pool.spentThisMonth,
    ringFencedEvents: pool.ringFencedEventsAmount,
    safePool: pool.netSafePool,
    salaryCreditDay: SYNTHETIC_DEMO_PROFILE.salaryCreditDay,
    daysToPayday: pool.daysLeftInCycle,
    transactions: SYNTHETIC_TRANSACTIONS,
    calendarEvents: INITIAL_CALENDAR_EVENTS,
  });
  assert.equal(valid.isValid, true);
  assert.equal(valid.statusLabel, "OK");

  // Past unpaid calendar event -> "Data needs attention"
  const badAgentResult = runOfflinePayGuardAgent("Can I spend 3000 on shoes?", {
    calendarEvents: [
      {
        id: "evt_past_bill",
        title: "Old Stale Event",
        date: "2020-01-01",
        budget: 2000,
        category: "birthday",
        isPreLocked: true,
        isPaid: false,
      },
    ],
  });
  assert.equal(badAgentResult.stateValidation.isValid, false);
  assert.equal(badAgentResult.stateValidation.statusLabel, "Data needs attention");
  assert.match(badAgentResult.reply, /Data needs attention/);
  assert.match(badAgentResult.reply, /Old Stale Event/);

  // Safe Pool formula mismatch -> "Data needs attention"
  const mismatchResult = computeSafePool({
    income: 75000,
    fixedBills: 32000,
    spent: 12408,
    ringFencedEvents: 2500,
  });
  const invalidPool = validateState({
    income: 75000,
    fixedBills: 32000,
    spent: 12408,
    ringFencedEvents: 2500,
    safePool: mismatchResult.safePool + 2500, // stale/inconsistent value
    salaryCreditDay: 1,
    daysToPayday: 22,
  });
  assert.equal(invalidPool.isValid, false);
  assert.equal(invalidPool.statusLabel, "Data needs attention");
  assert.match(invalidPool.reasons[0], /does not match/i);
});
