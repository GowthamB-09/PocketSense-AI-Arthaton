import { CalendarEvent, FinancialMemoryProfile, Transaction } from "@/types";

const ONE_DAY_MS = 1000 * 60 * 60 * 24;
const MONTH_NAMES_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export interface SalaryCycleDetails {
  cycleDay: number;
  totalDaysInCycle: number;
  daysRemaining: number;
  dateLabel: string;
  nextPaydayLabel: string;
  nextPaydayISO: string;
  cycleStartISO: string;
  todayISO: string;
  isPayday: boolean;
}

export interface SafePoolInputs {
  income: number;
  fixedBills: number;
  spent: number;
  ringFencedEvents: number;
  upcomingCardDues?: number;
}

export interface SafePoolResultModel {
  income: number;
  fixedBills: number;
  spent: number;
  ringFencedEvents: number;
  upcomingCardDues: number;
  safePool: number;
  maxSpendableBudget: number;
  availableBeforeRingFence: number;
  cardBillsAccountedInFixedOrSpent: boolean;
  cardBillsAccountingNote: string;
}

export interface StateValidationInput {
  income: number;
  fixedBills: number;
  spent: number;
  ringFencedEvents: number;
  safePool: number;
  salaryCreditDay: number;
  daysToPayday: number;
  transactions?: Transaction[];
  calendarEvents?: CalendarEvent[];
  referenceDate?: Date;
}

export interface StateValidationResult {
  isValid: boolean;
  statusLabel: "OK" | "Data needs attention";
  reasons: string[];
}

export function formatLocalDateISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addDaysLocal(base: Date, days: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
}

/**
 * Calculates days to payday purely from today's local calendar date and the
 * next payday date. If payday has already passed (or is today) this month,
 * the next payday automatically rolls forward to next month.
 */
export function calculateDaysToPayday(
  salaryCreditDay: number = 1,
  referenceDate: Date = new Date()
): SalaryCycleDetails {
  const safeCreditDay =
    Number.isFinite(salaryCreditDay) && salaryCreditDay >= 1
      ? Math.min(31, Math.round(salaryCreditDay))
      : 1;

  const today = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );
  const y = today.getFullYear();
  const m = today.getMonth();

  const daysInThisMonth = new Date(y, m + 1, 0).getDate();
  const paydayThisMonth = Math.min(safeCreditDay, daysInThisMonth);
  const candidateThisMonth = new Date(y, m, paydayThisMonth);

  let cycleStart: Date;
  let nextPayday: Date;

  if (today.getTime() >= candidateThisMonth.getTime()) {
    // Payday is today or has already passed this month -> next payday rolls to next month
    cycleStart = candidateThisMonth;
    const daysInNextMonth = new Date(y, m + 2, 0).getDate();
    nextPayday = new Date(y, m + 1, Math.min(safeCreditDay, daysInNextMonth));
  } else {
    // Next payday is still upcoming later this month
    const daysInPrevMonth = new Date(y, m, 0).getDate();
    cycleStart = new Date(y, m - 1, Math.min(safeCreditDay, daysInPrevMonth));
    nextPayday = candidateThisMonth;
  }

  const totalDaysInCycle = Math.max(
    28,
    Math.round((nextPayday.getTime() - cycleStart.getTime()) / ONE_DAY_MS)
  );
  const daysRemaining = Math.max(
    1,
    Math.round((nextPayday.getTime() - today.getTime()) / ONE_DAY_MS)
  );
  const cycleDay = Math.min(
    totalDaysInCycle,
    Math.max(1, Math.round((today.getTime() - cycleStart.getTime()) / ONE_DAY_MS) + 1)
  );

  const isPayday = today.getDate() === paydayThisMonth;
  const formattedToday = `${MONTH_NAMES_SHORT[today.getMonth()]} ${today.getDate()}`;
  const formattedNextPayday = `${MONTH_NAMES_SHORT[nextPayday.getMonth()]} ${nextPayday.getDate()}`;

  const dateLabel = isPayday
    ? `${formattedToday} (Day 1 — Payday! 🎉)`
    : `${formattedToday} (Day ${cycleDay} of ${totalDaysInCycle})`;
  const nextPaydayLabel = `Next salary on ${formattedNextPayday} (${daysRemaining} days left)`;

  return {
    cycleDay,
    totalDaysInCycle,
    daysRemaining,
    dateLabel,
    nextPaydayLabel,
    nextPaydayISO: formatLocalDateISO(nextPayday),
    cycleStartISO: formatLocalDateISO(cycleStart),
    todayISO: formatLocalDateISO(today),
    isPayday,
  };
}

/**
 * Sums non-fixed variable spending in the ledger.
 * Card swipes and bank/UPI spends are both captured here so card bills are NOT subtracted twice.
 */
export function computeSpentFromTransactions(transactions: Transaction[] = []): number {
  return transactions.reduce((sum, tx) => {
    const isFixedCommitment =
      (tx.category === "Rent & Fixed Utilities" || tx.category === "Investments & SIPs") &&
      tx.triggerTag !== "goal-vault-topup";
    if (isFixedCommitment) {
      return sum;
    }
    return sum + (Number.isFinite(tx.amount) ? tx.amount : 0);
  }, 0);
}

/**
 * Sums active (unpaid, pre-locked, non-autopay) ring-fenced personal calendar events.
 */
export function computeRingFencedFromEvents(calendarEvents: CalendarEvent[] = []): number {
  return calendarEvents
    .filter((evt) => evt.isPreLocked && !evt.isPaid && evt.category !== "autopay")
    .reduce((sum, evt) => sum + (Number.isFinite(evt.budget) ? evt.budget : 0), 0);
}

/**
 * SINGLE SOURCE OF TRUTH for Safe Pool across UI, tools, API, and evals:
 *   Safe Pool = income − fixed bills − spent − ring-fenced events
 *
 * Credit card purchases and card commitments are already included inside Fixed Bills & Spent,
 * so `upcomingCardDues` is tracked separately for the 20% Silent Risk Guard without double-deducting.
 */
export function computeSafePool(inputs: SafePoolInputs): SafePoolResultModel {
  const income = Math.max(0, Math.round(inputs.income || 0));
  const fixedBills = Math.max(0, Math.round(inputs.fixedBills || 0));
  const spent = Math.max(0, Math.round(inputs.spent || 0));
  const ringFencedEvents = Math.max(0, Math.round(inputs.ringFencedEvents || 0));
  const upcomingCardDues = Math.max(0, Math.round(inputs.upcomingCardDues || 0));

  const maxSpendableBudget = Math.max(0, income - fixedBills);
  const availableBeforeRingFence = Math.max(0, income - fixedBills - spent);
  const safePool = Math.max(0, income - fixedBills - spent - ringFencedEvents);

  const cardBillsAccountingNote =
    upcomingCardDues > 0
      ? `Card dues (₹${upcomingCardDues.toLocaleString("en-IN")}) represent card spends already counted inside Fixed Bills & Spent—checked for the 20% Risk Guard without deducting twice.`
      : `All card bills cleared; Safe Pool equals Income − Fixed Bills − Spent − Ring-Fenced Events.`;

  return {
    income,
    fixedBills,
    spent,
    ringFencedEvents,
    upcomingCardDues,
    safePool,
    maxSpendableBudget,
    availableBeforeRingFence,
    cardBillsAccountedInFixedOrSpent: true,
    cardBillsAccountingNote,
  };
}

/**
 * Computes Safe Pool directly from profile + transactions using the single formula.
 */
export function computeSafePoolFromState(
  profile: Pick<
    FinancialMemoryProfile,
    "monthlySalary" | "fixedEssentials" | "calendarEvents" | "creditCardDues"
  >,
  transactions: Transaction[] = []
): SafePoolResultModel {
  const spent = computeSpentFromTransactions(transactions);
  const ringFencedEvents = computeRingFencedFromEvents(profile.calendarEvents || []);
  return computeSafePool({
    income: profile.monthlySalary || 0,
    fixedBills: profile.fixedEssentials || 0,
    spent,
    ringFencedEvents,
    upcomingCardDues: profile.creditCardDues ?? 0,
  });
}

/**
 * Generates demo calendar events strictly in the upcoming window relative to today,
 * preventing stale past calendar events from appearing.
 */
export function buildRelativeDemoCalendarEvents(
  referenceDate: Date = new Date()
): CalendarEvent[] {
  const today = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );

  const iciciDate = formatLocalDateISO(addDaysLocal(today, 4));
  const aaravDate = formatLocalDateISO(addDaysLocal(today, 6));
  const hdfcDate = formatLocalDateISO(addDaysLocal(today, 7));

  return [
    {
      id: "evt_icici_autopay",
      title: "ICICI Card AutoPay Due",
      date: iciciDate,
      budget: 9800,
      category: "autopay",
      isPreLocked: false,
      isPaid: false,
      notes: "Auto-debit from ICICI Salary A/c",
    },
    {
      id: "evt_aarav_bday",
      title: "Aarav's Birthday Gift",
      date: aaravDate,
      budget: 2500,
      category: "birthday",
      isPreLocked: true, // Ring-Fenced Event Shield (Auto-Pre-Lock ON)
      isPaid: false,
      notes: "Friend's birthday gift & dinner celebration",
      collisionWarning:
        "Heads up: HDFC Card AutoPay bill is due 1 day after this event—keep reserved.",
    },
    {
      id: "evt_hdfc_autopay",
      title: "HDFC Card AutoPay Due",
      date: hdfcDate,
      budget: 8108,
      category: "autopay",
      isPreLocked: false,
      isPaid: false,
      notes: "Auto-debit from HDFC Primary A/c",
    },
  ];
}

/**
 * Removes past unpaid demo events or shifts stale seeded demo events relative to today.
 */
export function sanitizeCalendarEventsRelativeToToday(
  events: CalendarEvent[],
  referenceDate: Date = new Date()
): CalendarEvent[] {
  const todayISO = formatLocalDateISO(referenceDate);
  const demoIds = new Set(["evt_icici_autopay", "evt_aarav_bday", "evt_hdfc_autopay"]);
  const hasStaleSeededDemoEvent = events.some(
    (e) => demoIds.has(e.id) && !e.isPaid && e.date < todayISO
  );

  const refreshedDemos = buildRelativeDemoCalendarEvents(referenceDate);
  const refreshedById = new Map(refreshedDemos.map((d) => [d.id, d]));

  if (hasStaleSeededDemoEvent) {
    return events
      .map((e) => (demoIds.has(e.id) && !e.isPaid && refreshedById.has(e.id) ? refreshedById.get(e.id)! : e))
      .filter((e) => e.isPaid || e.category === "payday" || e.date >= todayISO);
  }

  return events;
}

/**
 * Validates all financial state before Pay Guard answers any query.
 * If any invariant fails, returns `statusLabel: "Data needs attention"` with clear reasons.
 */
export function validateState(input: StateValidationInput): StateValidationResult {
  const reasons: string[] = [];

  if (!Number.isFinite(input.income) || input.income <= 0) {
    reasons.push("Monthly income must be greater than ₹0.");
  }
  if (!Number.isFinite(input.fixedBills) || input.fixedBills < 0) {
    reasons.push("Fixed bills cannot be negative.");
  }
  if (!Number.isFinite(input.spent) || input.spent < 0) {
    reasons.push("Spent amount cannot be negative.");
  }
  if (!Number.isFinite(input.ringFencedEvents) || input.ringFencedEvents < 0) {
    reasons.push("Ring-fenced event reserve cannot be negative.");
  }
  if (
    Number.isFinite(input.income) &&
    Number.isFinite(input.fixedBills) &&
    input.income > 0 &&
    input.fixedBills > input.income
  ) {
    reasons.push(
      `Fixed bills (₹${Math.round(input.fixedBills).toLocaleString("en-IN")}) exceed monthly income (₹${Math.round(input.income).toLocaleString("en-IN")}).`
    );
  }

  if (
    !Number.isFinite(input.salaryCreditDay) ||
    input.salaryCreditDay < 1 ||
    input.salaryCreditDay > 31
  ) {
    reasons.push("Salary credit day must be between Day 1 and Day 31.");
  }

  if (!Number.isFinite(input.daysToPayday) || input.daysToPayday < 1 || input.daysToPayday > 31) {
    reasons.push("Days to payday must be between 1 and 31 days.");
  }

  const expectedSafePool = computeSafePool({
    income: input.income,
    fixedBills: input.fixedBills,
    spent: input.spent,
    ringFencedEvents: input.ringFencedEvents,
  }).safePool;

  if (!Number.isFinite(input.safePool) || Math.abs(input.safePool - expectedSafePool) > 1) {
    reasons.push(
      `Safe Pool value (₹${Math.round(input.safePool || 0).toLocaleString("en-IN")}) does not match income − fixed bills − spent − ring-fenced events (₹${expectedSafePool.toLocaleString("en-IN")}).`
    );
  }

  if (Array.isArray(input.transactions)) {
    const invalidTx = input.transactions.find(
      (tx) => !Number.isFinite(tx.amount) || tx.amount < 0
    );
    if (invalidTx) {
      reasons.push(`Transaction "${invalidTx.merchant || invalidTx.id}" has an invalid amount.`);
    }
  }

  if (Array.isArray(input.calendarEvents)) {
    const refDate = input.referenceDate || new Date();
    const todayISO = formatLocalDateISO(refDate);
    const pastUnpaid = input.calendarEvents.find(
      (evt) => evt.category !== "payday" && !evt.isPaid && evt.date < todayISO
    );
    if (pastUnpaid) {
      reasons.push(
        `Calendar event "${pastUnpaid.title}" (${pastUnpaid.date}) is in the past—update its date or mark it settled.`
      );
    }
  }

  return {
    isValid: reasons.length === 0,
    statusLabel: reasons.length === 0 ? "OK" : "Data needs attention",
    reasons,
  };
}
