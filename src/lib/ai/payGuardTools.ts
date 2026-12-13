import { tool } from "ai";
import { z } from "zod";
import {
  INITIAL_CALENDAR_EVENTS,
  SYNTHETIC_DEMO_PROFILE,
  SYNTHETIC_TRANSACTIONS,
} from "@/lib/demo/syntheticStudentData";
import { ClientFinancialState, buildSanitizedClientState } from "@/lib/ai/stateSchema";
import { CoachAnswer, translateFinanceJargon } from "@/lib/ai/coachResponses";
import { classifyIntent, PayGuardIntent } from "@/lib/ai/classifyIntent";
import {
  GIFT_CAP_SAFE_POOL_CAUTION_PERCENT,
  LEND_SAFE_POOL_WARN_PERCENT,
  classifyPurchaseVerdict,
  enforceRules,
} from "@/lib/ai/enforceRules";
import {
  StateValidationInput,
  StateValidationResult,
  calculateDaysToPayday,
  computeSafePoolFromState,
  formatLocalDateISO,
  validateState,
} from "@/lib/finance/safePool";
import {
  AgentToolTraceItem,
  NumberMismatch,
  NumberVerificationResult,
  extractToolGroundedNumbers,
  verifyReplyNumbersAgainstTools,
} from "@/lib/ai/verifyNumbers";

export type {
  AgentToolTraceItem,
  NumberMismatch,
  NumberVerificationResult,
  StateValidationInput,
  StateValidationResult,
};
export { extractToolGroundedNumbers, verifyReplyNumbersAgainstTools, validateState };

export type PayGuardDataSource =
  | "live_user_state"
  | "live_user_transactions"
  | "sample_synthetic_profile"
  | "sample_synthetic_transactions";

export function getDefaultSampleState(): ClientFinancialState {
  return buildSanitizedClientState(
    {
      ...SYNTHETIC_DEMO_PROFILE,
      calendarEvents:
        SYNTHETIC_DEMO_PROFILE.calendarEvents?.length
          ? SYNTHETIC_DEMO_PROFILE.calendarEvents
          : INITIAL_CALENDAR_EVENTS,
    },
    SYNTHETIC_TRANSACTIONS
  );
}

function resolvePayGuardState(liveState?: ClientFinancialState): {
  state: ClientFinancialState;
  isLive: boolean;
} {
  if (liveState) {
    return { state: liveState, isLive: true };
  }
  return { state: getDefaultSampleState(), isLive: false };
}

export interface SafePoolResult {
  monthlySalary: number;
  fixedBillsAndSips: number;
  fixedBillsPercentOfSalary: number;
  maxSpendableBudget: number;
  spentThisMonth: number;
  spentThisMonthPercentOfSalary: number;
  totalLinkedBankCash: number;
  upcomingCardDues: number;
  ringFencedEventsAmount: number;
  netSafePool: number;
  netSafePoolPercentOfSalary: number;
  daysLeftInCycle: number;
  dailySafeSpend: number;
  cycleDay: number;
  cardBillsAccountingNote: string;
  primaryGoal: {
    id: string;
    title: string;
    currentAmount: number;
    targetAmount: number;
    remainingToSave: number;
    percentFunded: number;
  };
  dataSource: PayGuardDataSource;
}

export interface UpcomingBillsResult {
  bills: Array<{
    id: string;
    title: string;
    dueDate: string;
    amount: number;
    percentOfTotalBills: number;
    notes: string;
    isPaid: boolean;
  }>;
  totalUpcomingBills: number;
  monthlySalary: number;
  percentOfSalary: number;
  riskThresholdPercent: number;
  riskThresholdAmount: number;
  excessOverThreshold: number;
  silentRiskGuardActive: boolean;
  note: string;
  dataSource: PayGuardDataSource;
}

export interface RingFencedEventsResult {
  events: Array<{
    id: string;
    title: string;
    date: string;
    budget: number;
    percentOfLinkedCash: number;
    category: string;
    isPreLocked: boolean;
    isPaid: boolean;
    collisionWarning?: string;
  }>;
  totalRingFencedAmount: number;
  percentOfLinkedCash: number;
  count: number;
  note: string;
  dataSource: PayGuardDataSource;
}

export interface SpendByCategoryResult {
  categories: Array<{
    category: string;
    totalSpent: number;
    transactionCount: number;
    percentOfTrackedSpend: number;
    percentOfSalary: number;
    sampleMerchants: string[];
  }>;
  totalTrackedSpend: number;
  fixedSpendTotal: number;
  discretionarySpendTotal: number;
  impulseWantSpend: number;
  impulseWantPercentOfTracked: number;
  highestDiscretionaryCategory: string;
  highestDiscretionaryAmount: number;
  dataSource: PayGuardDataSource;
}

export interface PurchaseCheckResult {
  verdict: "APPROVED" | "CAUTION" | "BLOCKED";
  amount: number;
  category: string;
  netSafePoolBefore: number;
  netSafePoolAfter: number;
  dailySafeLimitBefore: number;
  dailySafeLimitAfter: number;
  dailySafeReduction: number;
  percentOfSafePool: number;
  daysWorthOfDailySafeSpend: number;
  goalDelayDays: number;
  primaryGoalTitle: string;
  primaryGoalCurrentAmount: number;
  primaryGoalTargetAmount: number;
  primaryGoalPercentFunded: number;
  silentRiskGuardActive: boolean;
  upcomingBillsTotal: number;
  cardBillsPercentOfSalary: number;
  riskThresholdPercent: number;
  ringFencedProtectedAmount: number;
  categorySpentSoFar: number;
  skipSwapFlow: boolean;
  swapSkipThreshold: number;
  isAffordable?: boolean;
  shortfallAmount?: number;
  earliestAffordableDate?: string | null;
  earliestAffordableLabel?: string | null;
  waitReason?: string | null;
  recommendedIndianAlternative: {
    title: string;
    estimatedCost: number;
    potentialSavings: number;
    percentSaved: number;
    netSafePoolAfterSwap: number;
    dailySafeLimitAfterSwap: number;
    suggestion: string;
    isEstimate?: true;
  } | null;
  reasoning: string;
}

export interface DaysAllowanceResult {
  daysRequested: number;
  safePool: number;
  daysToPayday: number;
  dailySafeSpend: number;
  grossAllowanceForDays: number;
  ringFencedEventsAmount: number;
  spendableAllowanceForDays: number;
  working: string;
  dataSource: PayGuardDataSource;
}

export interface SkipDiningResult {
  daysSkipped: number;
  diningSpendSoFar: number;
  elapsedDays: number;
  dailyDiningAverage: number;
  estimatedSavings: number;
  safePoolBefore: number;
  safePoolAfter: number;
  goalDaysSaved: number;
  primaryGoalTitle: string;
  working: string;
  dataSource: PayGuardDataSource;
}

export interface GiftBudgetCheckResult {
  capAmount: number;
  category: string;
  counterparty: string | null;
  netSafePoolBefore: number;
  netSafePoolAfterCap: number;
  dailySafeAfterCap: number;
  ringFencedEventsAmount: number;
  upcomingCardDues: number;
  daysLeftInCycle: number;
  percentOfSafePool: number;
  cautionThresholdPercent: number;
  isAffordable: boolean;
  shortfallAmount: number;
  verdict: "APPROVED" | "CAUTION" | "BLOCKED";
  dataSource: PayGuardDataSource;
}

export interface LendTransferCheckResult {
  amount: number;
  counterparty: string | null;
  netSafePoolBefore: number;
  netSafePoolAfter: number;
  dailySafeAfterLend: number;
  percentOfSafePool: number;
  thresholdPercent: number;
  thresholdAmount: number;
  ringFencedEventsAmount: number;
  upcomingCardDues: number;
  daysLeftInCycle: number;
  isAffordable: boolean;
  shortfallAmount: number;
  riskTier: "ALLOW_WITH_CAUTION" | "HIGH_RISK_WARNING" | "BLOCKED_EXCEEDS_SAFE_POOL";
  verdict: "CAUTION" | "BLOCKED";
  dataSource: PayGuardDataSource;
}

/**
 * Computes all Safe Pool, salary breakdown, daily limit,
 * and Goal Jar totals/percentages deterministically in code from current user state.
 */
export function get_safe_pool(liveState?: ClientFinancialState): SafePoolResult {
  const { state, isLive } = resolvePayGuardState(liveState);
  const cycle = calculateDaysToPayday(state.salaryCreditDay || 1);
  const pool = computeSafePoolFromState(
    {
      monthlySalary: state.monthlySalary,
      fixedEssentials: state.fixedEssentials,
      calendarEvents: state.calendarEvents,
      creditCardDues: state.creditCardDues,
    },
    state.transactions
  );

  const monthlySalary = pool.income;
  const fixedBillsAndSips = pool.fixedBills;
  const totalLinkedBankCash = state.totalLinkedBankCash ?? 0;
  const upcomingCardDues = pool.upcomingCardDues;
  const ringFencedEventsAmount = pool.ringFencedEvents;
  const netSafePool = pool.safePool;
  const maxSpendableBudget = pool.maxSpendableBudget;
  const spentThisMonth = pool.spent;

  const fixedBillsPercentOfSalary = Math.round((fixedBillsAndSips / Math.max(1, monthlySalary)) * 100);
  const spentThisMonthPercentOfSalary = Math.round((spentThisMonth / Math.max(1, monthlySalary)) * 100);
  const netSafePoolPercentOfSalary = Math.round((netSafePool / Math.max(1, monthlySalary)) * 100);

  const daysLeftInCycle = cycle.daysRemaining;
  const dailySafeSpend = Math.floor(netSafePool / Math.max(1, daysLeftInCycle));

  const goal =
    state.goals[0] ||
    (isLive
      ? {
          id: "goal_primary",
          title: "Primary Goal",
          currentAmount: 0,
          targetAmount: 0,
        }
      : {
          id: "goal_iphone",
          title: "New iPhone",
          currentAmount: 42000,
          targetAmount: 80000,
        });

  return {
    monthlySalary,
    fixedBillsAndSips,
    fixedBillsPercentOfSalary,
    maxSpendableBudget,
    spentThisMonth,
    spentThisMonthPercentOfSalary,
    totalLinkedBankCash,
    upcomingCardDues,
    ringFencedEventsAmount,
    netSafePool,
    netSafePoolPercentOfSalary,
    daysLeftInCycle,
    dailySafeSpend,
    cycleDay: cycle.cycleDay,
    cardBillsAccountingNote: pool.cardBillsAccountingNote,
    primaryGoal: {
      id: goal.id,
      title: goal.title,
      currentAmount: goal.currentAmount,
      targetAmount: goal.targetAmount,
      remainingToSave: Math.max(0, goal.targetAmount - goal.currentAmount),
      percentFunded:
        goal.targetAmount > 0
          ? Math.round((goal.currentAmount / goal.targetAmount) * 100)
          : 0,
    },
    dataSource: isLive ? "live_user_state" : "sample_synthetic_profile",
  };
}

/**
 * Computes upcoming credit card AutoPay bills, salary percentage,
 * and Silent Risk Guard threshold numbers in code from current user state.
 */
export function get_upcoming_bills(liveState?: ClientFinancialState): UpcomingBillsResult {
  const { state, isLive } = resolvePayGuardState(liveState);
  const salary = state.monthlySalary || 75000;
  const rawBills = state.calendarEvents.filter((evt) => evt.category === "autopay" && !evt.isPaid);

  const totalUpcomingBills =
    rawBills.length > 0
      ? rawBills.reduce((sum, b) => sum + b.budget, 0)
      : state.creditCardDues;

  const bills = rawBills.map((evt) => ({
    id: evt.id,
    title: evt.title,
    dueDate: evt.date,
    amount: evt.budget,
    percentOfTotalBills: Math.round((evt.budget / Math.max(1, totalUpcomingBills)) * 100),
    notes: evt.notes || "Scheduled AutoPay bill",
    isPaid: Boolean(evt.isPaid),
  }));

  const percentOfSalary = Math.round((totalUpcomingBills / Math.max(1, salary)) * 100);
  const riskThresholdPercent = 20;
  const riskThresholdAmount = Math.round(salary * (riskThresholdPercent / 100));
  const excessOverThreshold = Math.max(0, totalUpcomingBills - riskThresholdAmount);
  const silentRiskGuardActive = percentOfSalary > riskThresholdPercent;

  return {
    bills,
    totalUpcomingBills,
    monthlySalary: salary,
    percentOfSalary,
    riskThresholdPercent,
    riskThresholdAmount,
    excessOverThreshold,
    silentRiskGuardActive,
    note: silentRiskGuardActive
      ? `Upcoming card dues (₹${totalUpcomingBills.toLocaleString("en-IN")}) are ${percentOfSalary}% of salary, above the ${riskThresholdPercent}% guard limit (₹${riskThresholdAmount.toLocaleString("en-IN")}), so Friday Goal Jar AutoPay sweeps are paused.`
      : `Upcoming card dues (₹${totalUpcomingBills.toLocaleString("en-IN")}) are safely within the ${riskThresholdPercent}% salary limit.`,
    dataSource: isLive ? "live_user_state" : "sample_synthetic_profile",
  };
}

/**
 * Returns ring-fenced personal calendar events (birthdays, weddings, outings)
 * and exact pre-locked totals/percentages computed in code from current user state.
 */
export function get_ring_fenced_events(liveState?: ClientFinancialState): RingFencedEventsResult {
  const { state, isLive } = resolvePayGuardState(liveState);
  const totalLinkedBankCash = state.totalLinkedBankCash ?? 0;
  const events = state.calendarEvents
    .filter((evt) => evt.category !== "autopay" && evt.category !== "payday" && !evt.isPaid)
    .map((evt) => ({
      id: evt.id,
      title: evt.title,
      date: evt.date,
      budget: evt.budget,
      percentOfLinkedCash:
        totalLinkedBankCash > 0 ? Math.round((evt.budget / totalLinkedBankCash) * 100) : 0,
      category: evt.category,
      isPreLocked: evt.isPreLocked,
      isPaid: Boolean(evt.isPaid),
      collisionWarning: evt.collisionWarning,
    }));

  const totalRingFencedAmount = events
    .filter((evt) => evt.isPreLocked)
    .reduce((sum, evt) => sum + evt.budget, 0);

  const percentOfLinkedCash =
    totalLinkedBankCash > 0 ? Math.round((totalRingFencedAmount / totalLinkedBankCash) * 100) : 0;

  return {
    events,
    totalRingFencedAmount,
    percentOfLinkedCash,
    count: events.length,
    note: "Pre-locked event budgets are already deducted from your Net Safe Pool so daily spends cannot touch them.",
    dataSource: isLive ? "live_user_state" : "sample_synthetic_profile",
  };
}

/**
 * Aggregates transactions by spending category with exact INR totals and percentages computed in code.
 */
export function get_spend_by_category(liveState?: ClientFinancialState): SpendByCategoryResult {
  const { state, isLive } = resolvePayGuardState(liveState);
  const salary = state.monthlySalary || 75000;
  const grouped = new Map<
    string,
    { totalSpent: number; transactionCount: number; merchants: Set<string> }
  >();

  let totalTrackedSpend = 0;
  let fixedSpendTotal = 0;
  let impulseWantSpend = 0;

  for (const tx of state.transactions) {
    totalTrackedSpend += tx.amount;
    if (tx.category === "Rent & Fixed Utilities" || tx.category === "Investments & SIPs") {
      fixedSpendTotal += tx.amount;
    }
    if (tx.spendingType === "Impulse Want") {
      impulseWantSpend += tx.amount;
    }
    const existing = grouped.get(tx.category) || {
      totalSpent: 0,
      transactionCount: 0,
      merchants: new Set<string>(),
    };
    existing.totalSpent += tx.amount;
    existing.transactionCount += 1;
    existing.merchants.add(tx.merchant);
    grouped.set(tx.category, existing);
  }

  const discretionarySpendTotal = Math.max(0, totalTrackedSpend - fixedSpendTotal);
  const impulseWantPercentOfTracked =
    totalTrackedSpend > 0 ? Math.round((impulseWantSpend / totalTrackedSpend) * 100) : 0;

  const categories = Array.from(grouped.entries())
    .map(([category, data]) => ({
      category,
      totalSpent: data.totalSpent,
      transactionCount: data.transactionCount,
      percentOfTrackedSpend:
        totalTrackedSpend > 0 ? Math.round((data.totalSpent / totalTrackedSpend) * 100) : 0,
      percentOfSalary: Math.round((data.totalSpent / Math.max(1, salary)) * 100),
      sampleMerchants: Array.from(data.merchants).slice(0, 3),
    }))
    .sort((a, b) => b.totalSpent - a.totalSpent);

  const discretionaryCategories = categories.filter(
    (c) => c.category !== "Rent & Fixed Utilities" && c.category !== "Investments & SIPs"
  );

  return {
    categories,
    totalTrackedSpend,
    fixedSpendTotal,
    discretionarySpendTotal,
    impulseWantSpend,
    impulseWantPercentOfTracked,
    highestDiscretionaryCategory: discretionaryCategories[0]?.category || "Dining & Social",
    highestDiscretionaryAmount: discretionaryCategories[0]?.totalSpent || 0,
    dataSource: isLive ? "live_user_transactions" : "sample_synthetic_transactions",
  };
}

function getIndianMarketSwap(
  amount: number,
  category: string,
  safePoolBefore: number,
  daysLeft: number
) {
  // Guardrail: skip swap flow for amounts under ₹100
  if (!Number.isFinite(amount) || amount < 100) {
    return null;
  }

  const cat = (category || "").toLowerCase();

  let title = "Smart Budget Cap Alternative";
  let altCost = Math.round((amount * 0.4) / 50) * 50;
  let customText = "";

  if (/sneaker|shoe|footwear|kick|apparel|fashion|cloth|zara|shopping|shirt/i.test(cat)) {
    const isFootwear = /sneaker|shoe|footwear|kick/i.test(cat);
    altCost = isFootwear
      ? amount === 4500
        ? 1350
        : Math.round((amount * 0.3) / 50) * 50
      : Math.round((amount * 0.35) / 50) * 50;
    title = isFootwear
      ? "Red Tape or Campus Retro Court Sneakers"
      : "Zudio / Souled Store Essentials";
    const saved = amount - altCost;
    customText = isFootwear
      ? `Estimated cheaper option: Red Tape or Campus retro court sneakers (estimated ~₹${altCost.toLocaleString("en-IN")} on Myntra/Ajio) instead of ₹${amount.toLocaleString("en-IN")} pairs—estimated ₹${saved.toLocaleString("en-IN")} saved.`
      : `Estimated cheaper option: basics from Zudio or The Souled Store (estimated ~₹${altCost.toLocaleString("en-IN")}) instead of ₹${amount.toLocaleString("en-IN")} splurges—estimated ₹${saved.toLocaleString("en-IN")} saved.`;
  } else if (/dining|food|dinner|lunch|cafe|coffee|drinks|beer|party|swiggy|zomato|eat/i.test(cat)) {
    altCost = amount <= 400 ? Math.max(50, Math.round(amount * 0.45)) : Math.min(340, Math.round(amount * 0.4));
    title = "Local Budget Spot (Meghana Foods / Truffles / Third Wave — Estimate)";
    const saved = amount - altCost;
    customText = `Estimated cheaper option: swap the ₹${amount.toLocaleString("en-IN")} splurge for an estimated ~₹${altCost.toLocaleString("en-IN")} meal at a budget spot like Meghana Foods or Truffles to keep ~₹${saved.toLocaleString("en-IN")}.`;
  } else if (/entertainment|movie|concert|outing|ticket|show|pvr|inox/i.test(cat)) {
    altCost = amount > 250 ? 199 : Math.round(amount * 0.5);
    title = "Monthly Netflix Mobile Plan (Estimate)";
    const saved = amount - altCost;
    customText = `Estimated cheaper option: Netflix Mobile plan (estimated ₹${altCost}/month) instead of a ₹${amount.toLocaleString("en-IN")} outing—estimated ₹${saved.toLocaleString("en-IN")} saved.`;
  } else if (/tech|gadget|headphone|audio|watch|electronics|phone/i.test(cat)) {
    altCost = Math.round((amount * 0.35) / 100) * 100;
    title = "CMF by Nothing / Realme / Boat Value Pick (Estimate)";
    const saved = amount - altCost;
    customText = `Estimated cheaper option: CMF by Nothing or Realme (~₹${altCost.toLocaleString("en-IN")} estimate) instead of ₹${amount.toLocaleString("en-IN")}—estimated ₹${saved.toLocaleString("en-IN")} saved.`;
  } else {
    const saved = amount - altCost;
    customText = `Cap this spend around ~₹${altCost.toLocaleString("en-IN")} (estimate) to protect ₹${saved.toLocaleString("en-IN")} in your Safe Pool.`;
  }

  // Guardrail: swap price must ALWAYS be positive and strictly lower than original amount
  if (altCost <= 0 || altCost >= amount) {
    return null;
  }

  const potentialSavings = amount - altCost;
  const percentSaved = Math.round((potentialSavings / amount) * 100);
  const netSafePoolAfterSwap = Math.max(0, safePoolBefore - altCost);
  const dailySafeLimitAfterSwap = Math.floor(netSafePoolAfterSwap / Math.max(1, daysLeft));

  return {
    title,
    estimatedCost: altCost,
    potentialSavings,
    percentSaved,
    netSafePoolAfterSwap,
    dailySafeLimitAfterSwap,
    suggestion: customText,
    isEstimate: true as const,
  };
}

/**
 * Sample-data tool: computes spendable allowance for N days using the formula:
 * (Safe Pool / days to payday) * N - ring-fenced event money.
 */
export function calculate_days_spending_allowance(
  days: number,
  liveState?: ClientFinancialState
): DaysAllowanceResult {
  const safeDays = Number.isFinite(days) && days > 0 ? Math.round(days) : 1;
  const pool = get_safe_pool(liveState);
  const events = get_ring_fenced_events(liveState);

  const dailySafeSpend = pool.dailySafeSpend; // Math.floor(Safe Pool / daysToPayday)
  const grossAllowanceForDays = dailySafeSpend * safeDays;
  const spendableAllowanceForDays = Math.max(
    0,
    grossAllowanceForDays - events.totalRingFencedAmount
  );

  const working = `₹${pool.netSafePool.toLocaleString("en-IN")} (Safe Pool) ÷ ${pool.daysLeftInCycle} days to payday = ₹${dailySafeSpend.toLocaleString("en-IN")}/day × ${safeDays} days = ₹${grossAllowanceForDays.toLocaleString("en-IN")} − ₹${events.totalRingFencedAmount.toLocaleString("en-IN")} (ring-fenced event money) = ₹${spendableAllowanceForDays.toLocaleString("en-IN")}`;

  return {
    daysRequested: safeDays,
    safePool: pool.netSafePool,
    daysToPayday: pool.daysLeftInCycle,
    dailySafeSpend,
    grossAllowanceForDays,
    ringFencedEventsAmount: events.totalRingFencedAmount,
    spendableAllowanceForDays,
    working,
    dataSource: liveState ? "live_user_state" : "sample_synthetic_profile",
  };
}

/**
 * Calculates expected savings from skipping N days of eating out
 * based on actual Dining & Social transaction velocity in current user state.
 */
export function calculate_skip_eating_out_savings(
  days: number,
  liveState?: ClientFinancialState
): SkipDiningResult {
  const safeDays = Number.isFinite(days) && days > 0 ? Math.round(days) : 1;
  const pool = get_safe_pool(liveState);
  const spend = get_spend_by_category(liveState);

  const diningCategory = spend.categories.find((c) => c.category === "Dining & Social");
  const diningSpendSoFar = diningCategory?.totalSpent ?? (liveState ? 0 : 5520);
  const elapsedDays = Math.max(1, pool.cycleDay);
  const dailyDiningAverage = Math.round(diningSpendSoFar / elapsedDays);
  const estimatedSavings = dailyDiningAverage * safeDays;
  const safePoolAfter = pool.netSafePool + estimatedSavings;
  const goalDaysSaved = Math.max(1, Math.round(estimatedSavings / 140));

  const working = `₹${diningSpendSoFar.toLocaleString("en-IN")} (Dining & Social spend) ÷ ${elapsedDays} days = ₹${dailyDiningAverage.toLocaleString("en-IN")}/day × ${safeDays} days = ₹${estimatedSavings.toLocaleString("en-IN")} saved (New Safe Pool: ₹${safePoolAfter.toLocaleString("en-IN")})`;

  return {
    daysSkipped: safeDays,
    diningSpendSoFar,
    elapsedDays,
    dailyDiningAverage,
    estimatedSavings,
    safePoolBefore: pool.netSafePool,
    safePoolAfter,
    goalDaysSaved,
    primaryGoalTitle: pool.primaryGoal.title,
    working,
    dataSource: liveState ? "live_user_transactions" : "sample_synthetic_transactions",
  };
}

/**
 * Computes EVERY post-purchase balance, percentage, daily limit,
 * goal delay, and Smart Swap savings in TypeScript code from current user state.
 */
export function check_purchase(
  amount: number,
  category: string,
  liveState?: ClientFinancialState
): PurchaseCheckResult {
  const safeAmount = Number.isFinite(amount) && amount > 0 ? Math.round(amount) : 0;
  const cleanCategory = (category || "General Extra Spend").trim();

  const safePool = get_safe_pool(liveState);
  const bills = get_upcoming_bills(liveState);
  const events = get_ring_fenced_events(liveState);
  const spendSummary = get_spend_by_category(liveState);

  const netSafePoolAfter = Math.max(0, safePool.netSafePool - safeAmount);
  const dailySafeLimitAfter = Math.floor(netSafePoolAfter / safePool.daysLeftInCycle);
  const dailySafeReduction = Math.max(0, safePool.dailySafeSpend - dailySafeLimitAfter);
  const percentOfSafePool =
    safePool.netSafePool > 0 ? Math.round((safeAmount / safePool.netSafePool) * 100) : 100;
  const daysWorthOfDailySafeSpend = Math.max(
    1,
    Math.round(safeAmount / Math.max(1, safePool.dailySafeSpend))
  );
  const goalDelayDays = Math.max(1, Math.round(safeAmount / 140));

  const catSpend = spendSummary.categories.find(
    (c) =>
      c.category.toLowerCase().includes(cleanCategory.toLowerCase()) ||
      cleanCategory.toLowerCase().includes(c.category.toLowerCase().split(" ")[0])
  );

  const isAffordable = safeAmount <= safePool.netSafePool;
  const shortfallAmount = isAffordable ? 0 : safeAmount - safePool.netSafePool;
  const verdict = classifyPurchaseVerdict(safeAmount, safePool.netSafePool);

  const skipSwapFlow = safeAmount < 100 || !isAffordable;
  const recommendedIndianAlternative = skipSwapFlow
    ? null
    : getIndianMarketSwap(
        safeAmount,
        cleanCategory,
        safePool.netSafePool,
        safePool.daysLeftInCycle
      );

  const sortedBills = [...bills.bills].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const sortedEvents = [...events.events]
    .filter((e) => e.isPreLocked)
    .sort((a, b) => a.date.localeCompare(b.date));
  const cycleInfo = calculateDaysToPayday(resolvePayGuardState(liveState).state.salaryCreditDay || 1);

  let earliestAffordableDate: string | null = cycleInfo.todayISO;
  let earliestAffordableLabel: string | null = "Today";
  let waitReason: string | null = null;

  if (verdict === "CAUTION") {
    const nextUpcomingBill = sortedBills.find((b) => b.dueDate < cycleInfo.nextPaydayISO);
    if (nextUpcomingBill) {
      const [y, m, d] = nextUpcomingBill.dueDate.split("-").map(Number);
      const afterBill = new Date(y, (m || 1) - 1, (d || 1) + 1);
      const afterBillISO = formatLocalDateISO(afterBill);
      const useBillDate = afterBillISO < cycleInfo.nextPaydayISO;
      earliestAffordableDate = useBillDate ? afterBillISO : cycleInfo.nextPaydayISO;
      earliestAffordableLabel = useBillDate
        ? `After ${nextUpcomingBill.title} (${earliestAffordableDate})`
        : `Next Payday (${cycleInfo.nextPaydayLabel}, ${cycleInfo.nextPaydayISO})`;
    } else {
      earliestAffordableDate = cycleInfo.nextPaydayISO;
      earliestAffordableLabel = `Next Payday (${cycleInfo.nextPaydayLabel}, ${cycleInfo.nextPaydayISO})`;
    }
    const namedConstraint =
      nextUpcomingBill?.title ||
      sortedEvents[0]?.title ||
      safePool.primaryGoal.title;
    waitReason = `${percentOfSafePool}% of your Net Safe Pool—wait until ${earliestAffordableLabel} to protect ${namedConstraint} and your ${safePool.primaryGoal.title} goal.`;
  } else if (verdict === "BLOCKED") {
    earliestAffordableDate = cycleInfo.nextPaydayISO;
    earliestAffordableLabel = `Next Payday (${cycleInfo.nextPaydayLabel}, ${cycleInfo.nextPaydayISO})`;
    const namedConstraint =
      sortedBills[0]?.title ||
      sortedEvents[0]?.title ||
      safePool.primaryGoal.title;
    waitReason = !isAffordable
      ? `Short by ₹${shortfallAmount.toLocaleString("en-IN")}—wait until ${earliestAffordableLabel} so ${namedConstraint} stays covered.`
      : `${percentOfSafePool}% of Safe Pool exceeds your safe single-spend limit—hold until ${earliestAffordableLabel} to protect ${namedConstraint}.`;
  }

  let reasoning = !isAffordable
    ? `₹${safeAmount.toLocaleString("en-IN")} is not affordable right now — it exceeds your Net Safe Pool (₹${safePool.netSafePool.toLocaleString("en-IN")}) by ₹${shortfallAmount.toLocaleString("en-IN")}${sortedBills[0] ? ` while keeping ${sortedBills[0].title} protected` : ""}.`
    : `Spending ₹${safeAmount.toLocaleString("en-IN")} on ${cleanCategory} leaves ₹${netSafePoolAfter.toLocaleString("en-IN")} in your Net Safe Pool across ${safePool.daysLeftInCycle} days (after reserving ₹${bills.totalUpcomingBills.toLocaleString("en-IN")} for ${sortedBills[0]?.title || "card bills"} and ₹${events.totalRingFencedAmount.toLocaleString("en-IN")} for ${sortedEvents[0]?.title || "ring-fenced events"}).`;
  if (catSpend && isAffordable) {
    reasoning += ` You have already spent ₹${catSpend.totalSpent.toLocaleString("en-IN")} in ${catSpend.category} this month.`;
  }

  return {
    verdict,
    amount: safeAmount,
    category: cleanCategory,
    netSafePoolBefore: safePool.netSafePool,
    netSafePoolAfter,
    dailySafeLimitBefore: safePool.dailySafeSpend,
    dailySafeLimitAfter,
    dailySafeReduction,
    percentOfSafePool,
    daysWorthOfDailySafeSpend,
    goalDelayDays,
    primaryGoalTitle: safePool.primaryGoal.title,
    primaryGoalCurrentAmount: safePool.primaryGoal.currentAmount,
    primaryGoalTargetAmount: safePool.primaryGoal.targetAmount,
    primaryGoalPercentFunded: safePool.primaryGoal.percentFunded,
    silentRiskGuardActive: bills.silentRiskGuardActive,
    upcomingBillsTotal: bills.totalUpcomingBills,
    cardBillsPercentOfSalary: bills.percentOfSalary,
    riskThresholdPercent: bills.riskThresholdPercent,
    ringFencedProtectedAmount: events.totalRingFencedAmount,
    categorySpentSoFar: catSpend?.totalSpent ?? 0,
    skipSwapFlow,
    swapSkipThreshold: 100,
    isAffordable,
    shortfallAmount,
    earliestAffordableDate,
    earliestAffordableLabel,
    waitReason,
    recommendedIndianAlternative,
    reasoning,
  };
}

/**
 * Sample-data tool: checks a gift budget CAP ("up to ₹X" for category Gifts)
 * against Safe Pool and existing ring-fenced event money.
 */
export function check_gift_budget(
  capAmount: number,
  counterparty?: string | null,
  category = "Gifts",
  liveState?: ClientFinancialState
): GiftBudgetCheckResult {
  const safeCap = Number.isFinite(capAmount) && capAmount > 0 ? Math.round(capAmount) : 0;
  const safePool = get_safe_pool(liveState);
  const events = get_ring_fenced_events(liveState);

  const isAffordable = safeCap <= safePool.netSafePool;
  const shortfallAmount = isAffordable ? 0 : safeCap - safePool.netSafePool;
  const netSafePoolAfterCap = Math.max(0, safePool.netSafePool - safeCap);
  const dailySafeAfterCap = Math.floor(netSafePoolAfterCap / safePool.daysLeftInCycle);
  const percentOfSafePool =
    safePool.netSafePool > 0 ? Math.round((safeCap / safePool.netSafePool) * 100) : 100;

  let verdict: "APPROVED" | "CAUTION" | "BLOCKED" = "APPROVED";
  if (!isAffordable) {
    verdict = "BLOCKED";
  } else if (percentOfSafePool > GIFT_CAP_SAFE_POOL_CAUTION_PERCENT) {
    verdict = "CAUTION";
  }

  return {
    capAmount: safeCap,
    category: category || "Gifts",
    counterparty: counterparty || null,
    netSafePoolBefore: safePool.netSafePool,
    netSafePoolAfterCap,
    dailySafeAfterCap,
    ringFencedEventsAmount: events.totalRingFencedAmount,
    upcomingCardDues: safePool.upcomingCardDues,
    daysLeftInCycle: safePool.daysLeftInCycle,
    percentOfSafePool,
    cautionThresholdPercent: GIFT_CAP_SAFE_POOL_CAUTION_PERCENT,
    isAffordable,
    shortfallAmount,
    verdict,
    dataSource: liveState ? "live_user_state" : "sample_synthetic_profile",
  };
}

/**
 * Evaluates lending or transferring cash as money that may not return.
 * Allow with caution if < 20% of Safe Pool, warn above 20%, block above Safe Pool.
 */
export function check_lend_or_transfer(
  amount: number,
  counterparty?: string | null,
  liveState?: ClientFinancialState
): LendTransferCheckResult {
  const safeAmount = Number.isFinite(amount) && amount > 0 ? Math.round(amount) : 0;
  const safePool = get_safe_pool(liveState);

  const thresholdAmount = Math.floor(safePool.netSafePool * (LEND_SAFE_POOL_WARN_PERCENT / 100));
  const exactShare = safePool.netSafePool > 0 ? safeAmount / safePool.netSafePool : 1;
  const percentOfSafePool = Math.round(exactShare * 100);
  const isAffordable = safeAmount <= safePool.netSafePool;
  const shortfallAmount = isAffordable ? 0 : safeAmount - safePool.netSafePool;
  const netSafePoolAfter = Math.max(0, safePool.netSafePool - safeAmount);
  const dailySafeAfterLend = Math.floor(netSafePoolAfter / safePool.daysLeftInCycle);

  let riskTier: LendTransferCheckResult["riskTier"];
  let verdict: "CAUTION" | "BLOCKED";
  if (!isAffordable) {
    riskTier = "BLOCKED_EXCEEDS_SAFE_POOL";
    verdict = "BLOCKED";
  } else if (exactShare >= LEND_SAFE_POOL_WARN_PERCENT / 100) {
    riskTier = "HIGH_RISK_WARNING";
    verdict = "CAUTION";
  } else {
    riskTier = "ALLOW_WITH_CAUTION";
    verdict = "CAUTION";
  }

  return {
    amount: safeAmount,
    counterparty: counterparty || null,
    netSafePoolBefore: safePool.netSafePool,
    netSafePoolAfter,
    dailySafeAfterLend,
    percentOfSafePool,
    thresholdPercent: LEND_SAFE_POOL_WARN_PERCENT,
    thresholdAmount,
    ringFencedEventsAmount: safePool.ringFencedEventsAmount,
    upcomingCardDues: safePool.upcomingCardDues,
    daysLeftInCycle: safePool.daysLeftInCycle,
    isAffordable,
    shortfallAmount,
    riskTier,
    verdict,
    dataSource: liveState ? "live_user_state" : "sample_synthetic_profile",
  };
}

/**
 * Factory creating Vercel AI SDK tool definitions bound to the user's live state (or sample state if omitted).
 * Every financial total, percentage, and Safe Pool number is calculated inside these tools.
 */
export function createPayGuardTools(liveState?: ClientFinancialState) {
  return {
    get_safe_pool: tool({
      description:
        "Get all Safe Pool numbers, salary percentages, daily safe spend limit, days left until payday, and primary Goal Jar totals/percentages pre-computed from the user's current state.",
      parameters: z.object({}),
      execute: async () => get_safe_pool(liveState),
    }),
    get_upcoming_bills: tool({
      description:
        "Get upcoming credit card AutoPay bills, due dates, pre-computed % of monthly salary, 20% risk threshold amount, and Silent Risk Guard status.",
      parameters: z.object({}),
      execute: async () => get_upcoming_bills(liveState),
    }),
    get_ring_fenced_events: tool({
      description:
        "Get upcoming personal calendar events (birthdays, weddings, outings) and their pre-locked ring-fenced totals.",
      parameters: z.object({}),
      execute: async () => get_ring_fenced_events(liveState),
    }),
    get_spend_by_category: tool({
      description:
        "Get month-to-date spending totals and pre-computed category percentages across transactions.",
      parameters: z.object({}),
      execute: async () => get_spend_by_category(liveState),
    }),
    check_purchase: tool({
      description:
        "Compute in code whether a purchase of `amount` INR in `category` is APPROVED, CAUTION, or BLOCKED, including post-purchase Safe Pool, goal delay days, and Indian swap savings.",
      parameters: z.object({
        amount: z.number().describe("Purchase amount in Indian Rupees (INR), e.g. 1500 or 4500"),
        category: z
          .string()
          .describe(
            "Spending category or item type, e.g. 'Dining & Social', 'Sneakers', 'Shopping & Gear', 'Entertainment', 'Tech'"
          ),
      }),
      execute: async ({ amount, category }) => check_purchase(amount, category, liveState),
    }),
    calculate_days_spending_allowance: tool({
      description:
        "Calculate how much the user can safely spend over N days using: (Safe Pool / days to payday) * N - ring-fenced event money, with step-by-step working.",
      parameters: z.object({
        days: z.number().describe("Number of days, e.g. 5 for 'in 5 days'"),
      }),
      execute: async ({ days }) => calculate_days_spending_allowance(days, liveState),
    }),
    calculate_skip_eating_out_savings: tool({
      description:
        "Calculate how much the user saves and how it boosts Safe Pool when skipping N days of eating out based on Dining & Social spend.",
      parameters: z.object({
        days: z.number().describe("Number of days of eating out skipped, e.g. 2"),
      }),
      execute: async ({ days }) => calculate_skip_eating_out_savings(days, liveState),
    }),
    check_gift_budget: tool({
      description:
        "Evaluate a gift budget CAP (up to `capAmount` INR for category Gifts) against Net Safe Pool and existing ring-fenced event money.",
      parameters: z.object({
        capAmount: z.number().describe("Maximum gift budget cap in INR, e.g. 5000"),
        counterparty: z.string().nullable().optional().describe("Gift recipient if mentioned"),
        category: z.string().optional().describe("Spending category, defaults to Gifts"),
      }),
      execute: async ({ capAmount, counterparty, category }) =>
        check_gift_budget(capAmount, counterparty, category, liveState),
    }),
    check_lend_or_transfer: tool({
      description:
        "Evaluate lending or transferring money (`amount` INR) treated as unrecoverable cash against the 20% Safe Pool warning limit and Safe Pool cap.",
      parameters: z.object({
        amount: z.number().describe("Amount to lend or transfer in INR, e.g. 3000"),
        counterparty: z.string().nullable().optional().describe("Recipient relationship or label"),
      }),
      execute: async ({ amount, counterparty }) =>
        check_lend_or_transfer(amount, counterparty, liveState),
    }),
  };
}

export const payGuardTools = createPayGuardTools();

/**
 * Converts an LLM text response + tool outputs into the 3-part scannable CoachAnswer UI model.
 */
export function parseAgentReplyToCoachAnswer(
  query: string,
  replyText: string,
  purchaseCheck?: PurchaseCheckResult | null,
  safePool?: SafePoolResult | null
): CoachAnswer {
  const lines = replyText
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const bulletLines = lines
    .filter((l) => l.startsWith("•") || l.startsWith("-") || l.startsWith("*"))
    .map((l) => translateFinanceJargon(l.replace(/^[•\-*]\s*/, "").replace(/\*\*/g, "")))
    .slice(0, 3);

  const nextStepLine = lines.find((l) => /next step/i.test(l));
  const simplerLine = lines.find((l) => /explain even simpler|super simple/i.test(l));
  const firstHeadlineLine = lines.find(
    (l) => !l.startsWith("•") && !l.startsWith("-") && !/next step|explain even simpler/i.test(l)
  );

  const verdict = purchaseCheck?.verdict;
  const actionTone: CoachAnswer["actionTone"] =
    verdict === "APPROVED" ? "green" : verdict === "BLOCKED" ? "rose" : "amber";

  const cleanHeadline = translateFinanceJargon(
    (firstHeadlineLine || replyText.split("\n")[0] || "Wait—let's check your safe pool first.")
      .replace(/\*\*/g, "")
      .trim()
  );

  const poolAmt = safePool?.netSafePool ?? purchaseCheck?.netSafePoolBefore ?? 28092;
  const daysLeft = safePool?.daysLeftInCycle ?? 17;
  const goalTitle = safePool?.primaryGoal.title ?? purchaseCheck?.primaryGoalTitle ?? "New iPhone";

  const fallbackBullets = purchaseCheck
    ? [
        `Net Safe Pool is ₹${poolAmt.toLocaleString("en-IN")} across ${daysLeft} days left before payday.`,
        `This ₹${purchaseCheck.amount.toLocaleString("en-IN")} spend delays your ${goalTitle} goal by ${purchaseCheck.goalDelayDays} days.`,
        purchaseCheck.silentRiskGuardActive
          ? `Card dues are ${purchaseCheck.cardBillsPercentOfSalary}% of salary, above the ${purchaseCheck.riskThresholdPercent}% limit.`
          : `Ring-fenced events (₹${purchaseCheck.ringFencedProtectedAmount.toLocaleString("en-IN")}) remain safely locked.`,
      ]
    : [
        `Your Net Safe Pool is ₹${poolAmt.toLocaleString("en-IN")} for ${daysLeft} remaining days.`,
        `Safe daily spend pace is ₹${(safePool?.dailySafeSpend ?? 1652).toLocaleString("en-IN")}/day.`,
        `Your ${goalTitle} jar is ${safePool?.primaryGoal.percentFunded ?? 53}% funded.`,
      ];

  const concreteAction = nextStepLine
    ? translateFinanceJargon(
        nextStepLine.replace(/^👉\s*/, "").replace(/\*\*?next step:?\*\*?/i, "").replace(/\*\*/g, "").trim()
      )
    : purchaseCheck?.recommendedIndianAlternative?.suggestion ||
      `Keep spending within ₹${(safePool?.dailySafeSpend ?? 1652).toLocaleString("en-IN")}/day until payday.`;

  const simplerOneLiner = simplerLine
    ? translateFinanceJargon(
        simplerLine.replace(/^💡\s*/, "").replace(/\*\*?explain even simpler:?\*\*?/i, "").replace(/\*\*/g, "").trim()
      )
    : purchaseCheck?.recommendedIndianAlternative
    ? `You have ₹${poolAmt.toLocaleString("en-IN")} safe cash left—${purchaseCheck.recommendedIndianAlternative.suggestion}`
    : `Your Net Safe Pool has ₹${poolAmt.toLocaleString("en-IN")} safely available after bills and ring-fenced events.`;

  const actionPill = purchaseCheck
    ? purchaseCheck.verdict === "APPROVED" || !purchaseCheck.recommendedIndianAlternative
      ? `Safe to Pay ₹${purchaseCheck.amount.toLocaleString("en-IN")}`
      : `${purchaseCheck.recommendedIndianAlternative.title.split("(")[0].trim()} • Save ₹${purchaseCheck.recommendedIndianAlternative.potentialSavings.toLocaleString("en-IN")}`
    : `Safe Pool: ₹${poolAmt.toLocaleString("en-IN")}`;

  return {
    id: `agent_${Date.now()}`,
    question: query,
    category: "general",
    directAnswer: cleanHeadline,
    bulletPoints: bulletLines.length > 0 ? bulletLines : fallbackBullets,
    actionPill,
    actionTone,
    concreteAction,
    simplerOneLiner,
  };
}

/**
 * Deterministic tool-calling fallback agent when no Gemini key is configured or API fails.
 * Pipeline: validateState -> classifyIntent -> tool calls -> draft reply -> enforceRules (runs LAST).
 */
export function runOfflinePayGuardAgent(
  prompt: string,
  stateValidationOverride?: Partial<StateValidationInput>,
  liveState?: ClientFinancialState
): {
  intent: PayGuardIntent;
  skipSwapFlow: boolean;
  extractedPrice: number;
  reply: string;
  verdict: "APPROVED" | "CAUTION" | "BLOCKED" | "CLARIFY";
  toolCalls: AgentToolTraceItem[];
  advice: CoachAnswer;
  purchaseCheck: PurchaseCheckResult | null;
  verification: NumberVerificationResult;
  ruleOverrides: string[];
  stateValidation: StateValidationResult;
} {
  const activeState = resolvePayGuardState(liveState).state;
  const safePool = get_safe_pool(activeState);
  const stateValidation = validateState({
    income: safePool.monthlySalary,
    fixedBills: safePool.fixedBillsAndSips,
    spent: safePool.spentThisMonth,
    ringFencedEvents: safePool.ringFencedEventsAmount,
    safePool: safePool.netSafePool,
    salaryCreditDay: activeState.salaryCreditDay || 1,
    daysToPayday: safePool.daysLeftInCycle,
    transactions: activeState.transactions as unknown as typeof SYNTHETIC_TRANSACTIONS,
    calendarEvents: activeState.calendarEvents as unknown as typeof INITIAL_CALENDAR_EVENTS,
    ...stateValidationOverride,
  });

  if (!stateValidation.isValid) {
    const reasonsText = stateValidation.reasons.map((r) => `• ${r}`).join("\n");
    const reply = `**Data needs attention**\n\n${reasonsText}\n\n👉 **Next Step:** Review your Salary Settings or Calendar events so your Safe Pool data is consistent.`;
    const invalidAdvice: CoachAnswer = {
      id: `invalid_${Date.now()}`,
      question: prompt,
      category: "general",
      directAnswer: "Data needs attention",
      bulletPoints: stateValidation.reasons,
      actionPill: "Data needs attention",
      actionTone: "amber",
      concreteAction:
        stateValidation.reasons[0] ||
        "Review your Salary Settings or Calendar events and try again.",
      simplerOneLiner: `Data needs attention: ${stateValidation.reasons.join(" ")}`,
    };
    return {
      intent: "unclear",
      skipSwapFlow: true,
      extractedPrice: 0,
      reply,
      verdict: "CLARIFY",
      toolCalls: [],
      advice: invalidAdvice,
      purchaseCheck: null,
      verification: verifyReplyNumbersAgainstTools(reply, []),
      ruleOverrides: ["state_validation_failed"],
      stateValidation,
    };
  }

  const intentResult = classifyIntent(prompt);
  const q = prompt.toLowerCase();
  const toolCalls: AgentToolTraceItem[] = [];

  const guardState = {
    originalQuery: prompt,
    extractedAmount: intentResult.extractedPrice,
    intent: intentResult.intent,
    netSafePool: safePool.netSafePool,
    daysLeftInCycle: safePool.daysLeftInCycle,
    dailySafeSpend: safePool.dailySafeSpend,
    upcomingCardDues: safePool.upcomingCardDues,
    ringFencedEventsAmount: safePool.ringFencedEventsAmount,
    primaryGoalTitle: safePool.primaryGoal.title,
    category: intentResult.category,
    counterparty: intentResult.counterparty,
    discount: intentResult.discount,
    clarifyingQuestion: intentResult.clarifyingQuestion,
  };

  // STEP 1: "unclear" intent -> ask ONE clarifying question via enforceRules instead of answering
  if (intentResult.intent === "unclear") {
    const placeholderAdvice = parseAgentReplyToCoachAnswer(
      prompt,
      intentResult.clarifyingQuestion || "Could you clarify your request?",
      null,
      safePool
    );
    const enforced = enforceRules(
      {
        intent: "unclear",
        verdict: "CLARIFY",
        reply: intentResult.clarifyingQuestion || "",
        advice: placeholderAdvice,
        purchaseCheck: null,
        skipSwapFlow: true,
        toolCalls: [],
        verification: {
          isVerified: true,
          checkedCount: 0,
          matchedNumbers: [],
          mismatches: [],
          toolGroundedNumbers: [],
        },
        ruleOverrides: [],
      },
      guardState
    );

    return {
      intent: enforced.intent,
      skipSwapFlow: enforced.skipSwapFlow,
      extractedPrice: intentResult.extractedPrice,
      reply: enforced.reply,
      verdict: enforced.verdict,
      toolCalls: enforced.toolCalls,
      advice: enforced.advice,
      purchaseCheck: enforced.purchaseCheck,
      verification: enforced.verification,
      ruleOverrides: enforced.ruleOverrides,
      stateValidation,
    };
  }

  toolCalls.push({ toolName: "get_safe_pool", args: {}, result: safePool });

  // STEP 2: "budget_question" intent ALWAYS routes to Money Coach Q&A (never Smart Swaps or check_purchase)
  if (intentResult.intent === "budget_question") {
    if (intentResult.questionSubType === "days_spend_allowance" && intentResult.timePeriodDays) {
      const events = get_ring_fenced_events(activeState);
      toolCalls.push({ toolName: "get_ring_fenced_events", args: {}, result: events });

      const allowance = calculate_days_spending_allowance(intentResult.timePeriodDays, activeState);
      toolCalls.push({
        toolName: "calculate_days_spending_allowance",
        args: { days: intentResult.timePeriodDays },
        result: allowance,
      });

      const headline = `You can safely spend ₹${allowance.spendableAllowanceForDays.toLocaleString("en-IN")} over the next ${allowance.daysRequested} days.`;
      const bullets = [
        `Working: ${allowance.working}.`,
        `Daily safe pace is ₹${allowance.dailySafeSpend.toLocaleString("en-IN")}/day across ${allowance.daysToPayday} days left to payday.`,
        `Keeps ₹${allowance.ringFencedEventsAmount.toLocaleString("en-IN")} locked for ${events.events[0]?.title || "ring-fenced events"}.`,
      ];
      const nextStep = `Stick within ₹${allowance.spendableAllowanceForDays.toLocaleString("en-IN")} total over the next ${allowance.daysRequested} days so bills and planned events stay fully protected.`;
      const simpler = `Out of your ₹${allowance.safePool.toLocaleString("en-IN")} Safe Pool (${allowance.daysToPayday} days left), ${allowance.daysRequested} days gives ₹${allowance.grossAllowanceForDays.toLocaleString("en-IN")}, minus ₹${allowance.ringFencedEventsAmount.toLocaleString("en-IN")} ring-fenced = ₹${allowance.spendableAllowanceForDays.toLocaleString("en-IN")}.`;

      const reply = `**${headline}**\n\n${bullets.map((b) => `• ${b}`).join("\n")}\n\n👉 **Next Step:** ${nextStep}\n\n💡 **Explain Even Simpler:** ${simpler}`;
      const advice = parseAgentReplyToCoachAnswer(prompt, reply, null, safePool);
      const enforced = enforceRules(
        {
          intent: "budget_question",
          verdict: "APPROVED",
          reply,
          advice,
          purchaseCheck: null,
          skipSwapFlow: true,
          toolCalls,
          verification: verifyReplyNumbersAgainstTools(reply, toolCalls),
          ruleOverrides: [],
        },
        guardState
      );

      return {
        intent: enforced.intent,
        skipSwapFlow: enforced.skipSwapFlow,
        extractedPrice: 0,
        reply: enforced.reply,
        verdict: enforced.verdict,
        toolCalls: enforced.toolCalls,
        advice: enforced.advice,
        purchaseCheck: enforced.purchaseCheck,
        verification: enforced.verification,
        ruleOverrides: enforced.ruleOverrides,
        stateValidation,
      };
    }

    if (intentResult.questionSubType === "skip_dining_days") {
      const spend = get_spend_by_category(activeState);
      toolCalls.push({ toolName: "get_spend_by_category", args: {}, result: spend });

      const skipDays = intentResult.timePeriodDays || 2;
      const skipResult = calculate_skip_eating_out_savings(skipDays, activeState);
      toolCalls.push({
        toolName: "calculate_skip_eating_out_savings",
        args: { days: skipDays },
        result: skipResult,
      });

      const headline = `Yes—skipping ${skipResult.daysSkipped} days of eating out saves ~₹${skipResult.estimatedSavings.toLocaleString("en-IN")}.`;
      const bullets = [
        `Working: ${skipResult.working}.`,
        `Boosts your Net Safe Pool from ₹${skipResult.safePoolBefore.toLocaleString("en-IN")} to ₹${skipResult.safePoolAfter.toLocaleString("en-IN")}.`,
        `Brings your ${skipResult.primaryGoalTitle} goal ${skipResult.goalDaysSaved} days closer.`,
      ];
      const nextStep = `Skip eating out for ${skipResult.daysSkipped} days and sweep ₹${skipResult.estimatedSavings.toLocaleString("en-IN")} into your ${skipResult.primaryGoalTitle} jar.`;
      const simpler = `Cooking at home for ${skipResult.daysSkipped} days saves ~₹${skipResult.estimatedSavings.toLocaleString("en-IN")} based on your ₹${skipResult.dailyDiningAverage.toLocaleString("en-IN")}/day dining spend.`;

      const reply = `**${headline}**\n\n${bullets.map((b) => `• ${b}`).join("\n")}\n\n👉 **Next Step:** ${nextStep}\n\n💡 **Explain Even Simpler:** ${simpler}`;
      const advice = parseAgentReplyToCoachAnswer(prompt, reply, null, safePool);
      const enforced = enforceRules(
        {
          intent: "budget_question",
          verdict: "APPROVED",
          reply,
          advice,
          purchaseCheck: null,
          skipSwapFlow: true,
          toolCalls,
          verification: verifyReplyNumbersAgainstTools(reply, toolCalls),
          ruleOverrides: [],
        },
        guardState
      );

      return {
        intent: enforced.intent,
        skipSwapFlow: enforced.skipSwapFlow,
        extractedPrice: 0,
        reply: enforced.reply,
        verdict: enforced.verdict,
        toolCalls: enforced.toolCalls,
        advice: enforced.advice,
        purchaseCheck: enforced.purchaseCheck,
        verification: enforced.verification,
        ruleOverrides: enforced.ruleOverrides,
        stateValidation,
      };
    }

    const needsBills = /bill|card|due|autopay|autosave|pause|paused|risk|salary|budget|pool|safe|paisa|bacha/i.test(q);
    const bills = needsBills ? get_upcoming_bills(activeState) : null;
    if (bills) {
      toolCalls.push({ toolName: "get_upcoming_bills", args: {}, result: bills });
    }

    const needsEvents = /event|ring|fence|birthday|calendar|lock|gift|pool|safe/i.test(q);
    const events = needsEvents ? get_ring_fenced_events(activeState) : null;
    if (events) {
      toolCalls.push({ toolName: "get_ring_fenced_events", args: {}, result: events });
    }

    const needsCategories = /category|categories|where did i|where am i|spending the most|top spend|highest|breakdown|history|dining|coffee|shopping|spent on|kaha kharch/i.test(q);
    const categorySpend = needsCategories ? get_spend_by_category(activeState) : null;
    if (categorySpend) {
      toolCalls.push({ toolName: "get_spend_by_category", args: {}, result: categorySpend });
    }

    const headline =
      /bill|card|due|autosave|pause|paused/i.test(q) && bills
        ? `Wait—your upcoming card bills total ₹${bills.totalUpcomingBills.toLocaleString("en-IN")} (${bills.percentOfSalary}% of salary).`
        : /daily safe|safe spend limit|how much is safe|safe after|kitna paisa|kitna kharch/i.test(q)
        ? `Yes—₹${safePool.netSafePool.toLocaleString("en-IN")} is safely available (₹${safePool.dailySafeSpend.toLocaleString("en-IN")}/day) after bills and ring-fenced events.`
        : /event|ring|fence|birthday|calendar/i.test(q) && events
        ? `Yes—₹${events.totalRingFencedAmount.toLocaleString("en-IN")} is safely ring-fenced for ${events.events[0]?.title || "your upcoming event"}.`
        : /category|categories|where|dining|shopping|breakdown|spent on|spending the most/i.test(q) && categorySpend
        ? `Your top extra spend is ${categorySpend.highestDiscretionaryCategory} (₹${categorySpend.highestDiscretionaryAmount.toLocaleString("en-IN")}).`
        : `Yes—you have ₹${safePool.netSafePool.toLocaleString("en-IN")} in your Net Safe Pool (₹${safePool.dailySafeSpend.toLocaleString("en-IN")}/day).`;

    const bullets: string[] = [
      `Net Safe Pool: ₹${safePool.netSafePool.toLocaleString("en-IN")} across ${safePool.daysLeftInCycle} remaining days.`,
    ];

    if (bills) {
      bullets.push(
        `Upcoming card bills: ₹${bills.totalUpcomingBills.toLocaleString("en-IN")} (${bills.bills.map((b) => `${b.title.replace(" AutoPay Due", "")} ₹${b.amount.toLocaleString("en-IN")}`).join(" + ")}).`
      );
    }
    if (events) {
      bullets.push(
        `Ring-fenced events: ₹${events.totalRingFencedAmount.toLocaleString("en-IN")} locked for ${events.events.map((e) => e.title).join(", ") || "none"}.`
      );
    }
    if (categorySpend) {
      const topExtra = categorySpend.categories
        .filter((c) => c.category !== "Rent & Fixed Utilities" && c.category !== "Investments & SIPs")
        .slice(0, 2)
        .map((c) => `${c.category}: ₹${c.totalSpent.toLocaleString("en-IN")}`)
        .join(", ");
      bullets.push(`Top extra spend categories: ${topExtra}.`);
    }

    const nextStep = bills?.silentRiskGuardActive
      ? `Clear part of your ₹${bills.totalUpcomingBills.toLocaleString("en-IN")} card dues to bring bills below ${bills.riskThresholdPercent}% of salary and resume Friday Autosave.`
      : `Stick to ₹${safePool.dailySafeSpend.toLocaleString("en-IN")}/day to stay on track for your ${safePool.primaryGoal.title} jar.`;

    const simpler = `After keeping aside ₹${safePool.upcomingCardDues.toLocaleString("en-IN")} for card bills and ₹${safePool.ringFencedEventsAmount.toLocaleString("en-IN")} for planned events, you safely have ₹${safePool.netSafePool.toLocaleString("en-IN")} left to spend.`;

    const reply = `**${headline}**\n\n${bullets.slice(0, 3).map((b) => `• ${b}`).join("\n")}\n\n👉 **Next Step:** ${nextStep}\n\n💡 **Explain Even Simpler:** ${simpler}`;
    const advice = parseAgentReplyToCoachAnswer(prompt, reply, null, safePool);
    const enforced = enforceRules(
      {
        intent: "budget_question",
        verdict: bills?.silentRiskGuardActive ? "CAUTION" : "APPROVED",
        reply,
        advice,
        purchaseCheck: null,
        skipSwapFlow: true,
        toolCalls,
        verification: verifyReplyNumbersAgainstTools(reply, toolCalls),
        ruleOverrides: [],
      },
      guardState
    );

    return {
      intent: enforced.intent,
      skipSwapFlow: enforced.skipSwapFlow,
      extractedPrice: 0,
      reply: enforced.reply,
      verdict: enforced.verdict,
      toolCalls: enforced.toolCalls,
      advice: enforced.advice,
      purchaseCheck: enforced.purchaseCheck,
      verification: enforced.verification,
      ruleOverrides: enforced.ruleOverrides,
      stateValidation,
    };
  }

  // STEP 2.5: "gift_budget" intent -> check cap against Safe Pool & ring-fenced events; rules run LAST
  if (intentResult.intent === "gift_budget") {
    const events = get_ring_fenced_events(activeState);
    toolCalls.push({ toolName: "get_ring_fenced_events", args: {}, result: events });

    const giftCheck = check_gift_budget(
      intentResult.amount,
      intentResult.counterparty,
      intentResult.category || "Gifts",
      activeState
    );
    toolCalls.push({
      toolName: "check_gift_budget",
      args: {
        capAmount: intentResult.amount,
        counterparty: intentResult.counterparty,
        category: "Gifts",
      },
      result: giftCheck,
    });

    const placeholderAdvice = parseAgentReplyToCoachAnswer(prompt, "", null, safePool);
    const enforced = enforceRules(
      {
        intent: "gift_budget",
        verdict: giftCheck.verdict,
        reply: "",
        advice: placeholderAdvice,
        purchaseCheck: null,
        skipSwapFlow: true,
        toolCalls,
        verification: verifyReplyNumbersAgainstTools("", toolCalls),
        ruleOverrides: [],
      },
      guardState
    );

    return {
      intent: enforced.intent,
      skipSwapFlow: enforced.skipSwapFlow,
      extractedPrice: intentResult.amount,
      reply: enforced.reply,
      verdict: enforced.verdict,
      toolCalls: enforced.toolCalls,
      advice: enforced.advice,
      purchaseCheck: enforced.purchaseCheck,
      verification: enforced.verification,
      ruleOverrides: enforced.ruleOverrides,
      stateValidation,
    };
  }

  // STEP 2.6: "lend_or_transfer" intent -> treat as unrecoverable; 20% caution / warn / block rules run LAST
  if (intentResult.intent === "lend_or_transfer") {
    const lendCheck = check_lend_or_transfer(
      intentResult.amount,
      intentResult.counterparty,
      activeState
    );
    toolCalls.push({
      toolName: "check_lend_or_transfer",
      args: {
        amount: intentResult.amount,
        counterparty: intentResult.counterparty,
      },
      result: lendCheck,
    });

    const placeholderAdvice = parseAgentReplyToCoachAnswer(prompt, "", null, safePool);
    const enforced = enforceRules(
      {
        intent: "lend_or_transfer",
        verdict: lendCheck.verdict,
        reply: "",
        advice: placeholderAdvice,
        purchaseCheck: null,
        skipSwapFlow: true,
        toolCalls,
        verification: verifyReplyNumbersAgainstTools("", toolCalls),
        ruleOverrides: [],
      },
      guardState
    );

    return {
      intent: enforced.intent,
      skipSwapFlow: enforced.skipSwapFlow,
      extractedPrice: intentResult.amount,
      reply: enforced.reply,
      verdict: enforced.verdict,
      toolCalls: enforced.toolCalls,
      advice: enforced.advice,
      purchaseCheck: enforced.purchaseCheck,
      verification: enforced.verification,
      ruleOverrides: enforced.ruleOverrides,
      stateValidation,
    };
  }

  // STEP 3: "purchase_check" intent
  const bills = get_upcoming_bills(activeState);
  toolCalls.push({ toolName: "get_upcoming_bills", args: {}, result: bills });

  const purchaseCheck = check_purchase(
    intentResult.extractedPrice,
    intentResult.category,
    activeState
  );
  toolCalls.push({
    toolName: "check_purchase",
    args: { amount: intentResult.extractedPrice, category: intentResult.category },
    result: purchaseCheck,
  });

  let rawVerdict: "APPROVED" | "CAUTION" | "BLOCKED" = purchaseCheck.verdict;
  let rawSkipSwapFlow = purchaseCheck.skipSwapFlow || !purchaseCheck.recommendedIndianAlternative;
  let reply = "";

  if (rawSkipSwapFlow) {
    const headline =
      purchaseCheck.verdict === "BLOCKED"
        ? `No—hold off on spending ₹${purchaseCheck.amount.toLocaleString("en-IN")} right now.`
        : `Yes—₹${purchaseCheck.amount.toLocaleString("en-IN")} fits easily in your Safe Pool (no swap needed).`;

    const bullets = [
      `Your Net Safe Pool is ₹${safePool.netSafePool.toLocaleString("en-IN")} across ${safePool.daysLeftInCycle} days.`,
      purchaseCheck.skipSwapFlow
        ? `Amounts under ₹100 skip the Smart Swap flow.`
        : `No cheaper alternative swap applies to this ₹${purchaseCheck.amount.toLocaleString("en-IN")} spend.`,
      `Leaves ₹${purchaseCheck.netSafePoolAfter.toLocaleString("en-IN")} safe until payday.`,
    ];

    const nextStep = `Go ahead with ₹${purchaseCheck.amount.toLocaleString("en-IN")} and keep ₹${purchaseCheck.netSafePoolAfter.toLocaleString("en-IN")} safe until payday.`;
    const simpler = `Spending ₹${purchaseCheck.amount.toLocaleString("en-IN")} barely touches your ₹${safePool.netSafePool.toLocaleString("en-IN")} Safe Pool—no swap needed.`;
    reply = `**${headline}**\n\n${bullets.map((b) => `• ${b}`).join("\n")}\n\n👉 **Next Step:** ${nextStep}\n\n💡 **Explain Even Simpler:** ${simpler}`;
  } else {
    const swap = purchaseCheck.recommendedIndianAlternative!;
    const verdictWord =
      purchaseCheck.verdict === "APPROVED"
        ? `Yes—₹${purchaseCheck.amount.toLocaleString("en-IN")} fits cleanly in your safe pool.`
        : purchaseCheck.verdict === "BLOCKED"
        ? `No—hold off on spending ₹${purchaseCheck.amount.toLocaleString("en-IN")} right now.`
        : `Wait—do this instead: swap for ${swap.title} (~₹${swap.estimatedCost.toLocaleString("en-IN")}).`;

    const bullets = [
      `Your Net Safe Pool has ₹${safePool.netSafePool.toLocaleString("en-IN")} left for ${safePool.daysLeftInCycle} days (₹${safePool.dailySafeSpend.toLocaleString("en-IN")}/day).`,
      bills.silentRiskGuardActive
        ? `Card bills are ₹${bills.totalUpcomingBills.toLocaleString("en-IN")} (${bills.percentOfSalary}% of salary), so Goal Jar sweeps are paused.`
        : `Card bills (₹${safePool.upcomingCardDues.toLocaleString("en-IN")}) and ring-fenced events (₹${safePool.ringFencedEventsAmount.toLocaleString("en-IN")}) are already reserved.`,
      purchaseCheck.verdict === "APPROVED"
        ? `Optional budget swap: ${swap.suggestion}`
        : `Full ₹${purchaseCheck.amount.toLocaleString("en-IN")} delays your ${safePool.primaryGoal.title} jar by ${purchaseCheck.goalDelayDays} days.`,
    ];

    const nextStep =
      purchaseCheck.verdict === "APPROVED"
        ? `Go ahead with ₹${purchaseCheck.amount.toLocaleString("en-IN")} and keep ₹${purchaseCheck.netSafePoolAfter.toLocaleString("en-IN")} safe until payday.`
        : swap.suggestion;

    const simpler =
      purchaseCheck.verdict === "APPROVED"
        ? `You have ₹${safePool.netSafePool.toLocaleString("en-IN")} safe cash left after bills, so this ₹${purchaseCheck.amount.toLocaleString("en-IN")} spend is safe.`
        : `Spend ₹${swap.estimatedCost.toLocaleString("en-IN")} instead of ₹${purchaseCheck.amount.toLocaleString("en-IN")} so you protect your bills and save ₹${swap.potentialSavings.toLocaleString("en-IN")}.`;

    reply = `**${verdictWord}**\n\n${bullets.map((b) => `• ${b}`).join("\n")}\n\n👉 **Next Step:** ${nextStep}\n\n💡 **Explain Even Simpler:** ${simpler}`;
  }

  const advice = parseAgentReplyToCoachAnswer(prompt, reply, purchaseCheck, safePool);

  // STEP 4: enforceRules runs LAST and can override anything
  const enforced = enforceRules(
    {
      intent: "purchase_check",
      verdict: rawVerdict,
      reply,
      advice,
      purchaseCheck,
      skipSwapFlow: rawSkipSwapFlow,
      toolCalls,
      verification: verifyReplyNumbersAgainstTools(reply, toolCalls),
      ruleOverrides: [],
    },
    guardState
  );

  return {
    intent: enforced.intent,
    skipSwapFlow: enforced.skipSwapFlow,
    extractedPrice: enforced.purchaseCheck?.amount ?? (enforced.verdict === "CLARIFY" ? 0 : intentResult.extractedPrice),
    reply: enforced.reply,
    verdict: enforced.verdict,
    toolCalls: enforced.toolCalls,
    advice: enforced.advice,
    purchaseCheck: enforced.purchaseCheck,
    verification: enforced.verification,
    ruleOverrides: enforced.ruleOverrides,
    stateValidation,
  };
}
