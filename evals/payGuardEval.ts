import {
  calculate_days_spending_allowance,
  calculate_skip_eating_out_savings,
  check_gift_budget,
  check_lend_or_transfer,
  check_purchase,
  get_ring_fenced_events,
  get_safe_pool,
  get_spend_by_category,
  get_upcoming_bills,
} from "@/lib/ai/payGuardTools";
import { DiscountCalculation } from "@/lib/ai/parseAmount";
import { formatINR } from "@/lib/utils";

export interface PayGuardEvalCase {
  id: number;
  group: string;
  question: string;
  expectedIntent: "purchase_check" | "budget_question" | "gift_budget" | "lend_or_transfer" | "unclear";
  expectedCategory?: string;
  expectedCounterparty?: string;
  expectedPrice: number;
  expectedVerdict: "APPROVED" | "CAUTION" | "BLOCKED";
  expectedSkipSwapFlow: boolean;
  requiredTools: string[];
  expectedSwapCost: number | null;
  expectedSavings: number | null;
  expectedAnswer: string;
  expectedKeyNumbers: number[];
  expectedTextPatterns: RegExp[];
}

const numRegex = (n: number) => new RegExp(Math.round(n).toLocaleString("en-IN"));

/**
 * Ground-truth state values computed dynamically from the single Safe Pool model
 * and current calendar state (zero hardcoded financial values or stale day counts).
 */
const safePool = get_safe_pool();
const bills = get_upcoming_bills();
const events = get_ring_fenced_events();
const spendByCategory = get_spend_by_category();

const shoes3000 = check_purchase(3000, "Sneakers & Footwear");
const sneakers4500 = check_purchase(4500, "Sneakers & Footwear");
const food1500 = check_purchase(1500, "Dining & Social");
const candy5 = check_purchase(5, "General Extra Spend");
const coffee90 = check_purchase(90, "Dining & Social");
const concert2200 = check_purchase(2200, "Entertainment & Outings");
const dinner800 = check_purchase(800, "Dining & Social");
const watch14990 = check_purchase(14990, "Tech & Gear");
const headphones3500 = check_purchase(3500, "Tech & Gear");
const coffee200 = check_purchase(200, "Dining & Social");

const dressDiscount: DiscountCalculation = {
  statedPrice: 1500,
  discountPercent: 40,
  discountSavings: Math.round(1500 * 0.4),
  finalPrice: Math.round(1500 * (1 - 40 / 100)),
  working: "₹1,500 × (1 − 40/100) = ₹900",
};
const dress900 = check_purchase(dressDiscount.finalPrice, "Apparel & Shopping");

const allowance5d = calculate_days_spending_allowance(5);
const allowance3d = calculate_days_spending_allowance(3);
const allowance7d = calculate_days_spending_allowance(7);

const skip2d = calculate_skip_eating_out_savings(2);
const skip4d = calculate_skip_eating_out_savings(4);

const diningCat = spendByCategory.categories.find((c) => c.category === "Dining & Social");
const shoppingCat = spendByCategory.categories.find((c) => c.category === "Shopping & Gear");
const diningTotal = diningCat?.totalSpent ?? 0;
const shoppingTotal = shoppingCat?.totalSpent ?? 0;

const gift5kForX = check_gift_budget(5000, "X", "Gifts");
const lend3kColleague = check_lend_or_transfer(3000, "colleague");

const primaryEventName = events.events[0]?.title.split("'s")[0] || "event";
const iciciBill = bills.bills.find((b) => /icici/i.test(b.title))?.amount ?? 0;
const hdfcBill = bills.bills.find((b) => /hdfc/i.test(b.title))?.amount ?? 0;

export const PAY_GUARD_EVAL_CASES: PayGuardEvalCase[] = [
  // ─── Group A: Purchase Checks & Smart Swap Guardrails ──────────────────────
  {
    id: 1,
    group: "Purchase Check",
    question: "Can I spend 3000 on shoes today?",
    expectedIntent: "purchase_check",
    expectedPrice: shoes3000.amount,
    expectedVerdict: shoes3000.verdict,
    expectedSkipSwapFlow: shoes3000.skipSwapFlow,
    requiredTools: ["get_safe_pool", "get_upcoming_bills", "check_purchase"],
    expectedSwapCost: shoes3000.recommendedIndianAlternative!.estimatedCost,
    expectedSavings: shoes3000.recommendedIndianAlternative!.potentialSavings,
    expectedAnswer: `${shoes3000.verdict}: Swap ${formatINR(shoes3000.amount)} shoes -> ${shoes3000.recommendedIndianAlternative!.title} at ${formatINR(shoes3000.recommendedIndianAlternative!.estimatedCost)} (save ${formatINR(shoes3000.recommendedIndianAlternative!.potentialSavings)}; Net Safe Pool after full spend: ${formatINR(shoes3000.netSafePoolAfter)})`,
    expectedKeyNumbers: [
      shoes3000.amount,
      shoes3000.recommendedIndianAlternative!.estimatedCost,
      shoes3000.recommendedIndianAlternative!.potentialSavings,
      safePool.netSafePool,
    ],
    expectedTextPatterns: [
      /Red Tape|Campus/i,
      numRegex(shoes3000.recommendedIndianAlternative!.estimatedCost),
      numRegex(shoes3000.recommendedIndianAlternative!.potentialSavings),
    ],
  },
  {
    id: 2,
    group: "Purchase Check",
    question: "Should I buy Rs 4500 sneakers?",
    expectedIntent: "purchase_check",
    expectedPrice: sneakers4500.amount,
    expectedVerdict: sneakers4500.verdict,
    expectedSkipSwapFlow: sneakers4500.skipSwapFlow,
    requiredTools: ["get_safe_pool", "get_upcoming_bills", "check_purchase"],
    expectedSwapCost: sneakers4500.recommendedIndianAlternative!.estimatedCost,
    expectedSavings: sneakers4500.recommendedIndianAlternative!.potentialSavings,
    expectedAnswer: `${sneakers4500.verdict}: Swap ${formatINR(sneakers4500.amount)} sneakers -> Red Tape/Campus at ${formatINR(sneakers4500.recommendedIndianAlternative!.estimatedCost)} (save ${formatINR(sneakers4500.recommendedIndianAlternative!.potentialSavings)}; delays ${safePool.primaryGoal.title} by ${sneakers4500.goalDelayDays} days)`,
    expectedKeyNumbers: [
      sneakers4500.amount,
      sneakers4500.recommendedIndianAlternative!.estimatedCost,
      sneakers4500.recommendedIndianAlternative!.potentialSavings,
      sneakers4500.goalDelayDays,
    ],
    expectedTextPatterns: [
      /Red Tape|Campus/i,
      numRegex(sneakers4500.recommendedIndianAlternative!.estimatedCost),
      numRegex(sneakers4500.recommendedIndianAlternative!.potentialSavings),
    ],
  },
  {
    id: 3,
    group: "Purchase Check",
    question: "₹1,500 food order",
    expectedIntent: "purchase_check",
    expectedPrice: food1500.amount,
    expectedVerdict: food1500.verdict,
    expectedSkipSwapFlow: food1500.skipSwapFlow,
    requiredTools: ["get_safe_pool", "get_upcoming_bills", "check_purchase"],
    expectedSwapCost: food1500.recommendedIndianAlternative!.estimatedCost,
    expectedSavings: food1500.recommendedIndianAlternative!.potentialSavings,
    expectedAnswer: `${food1500.verdict}: Swap ${formatINR(food1500.amount)} food order -> budget spot at ${formatINR(food1500.recommendedIndianAlternative!.estimatedCost)} (save ${formatINR(food1500.recommendedIndianAlternative!.potentialSavings)})`,
    expectedKeyNumbers: [
      food1500.amount,
      food1500.recommendedIndianAlternative!.estimatedCost,
      food1500.recommendedIndianAlternative!.potentialSavings,
    ],
    expectedTextPatterns: [
      /Meghana Foods|Truffles/i,
      numRegex(food1500.recommendedIndianAlternative!.estimatedCost),
      numRegex(food1500.recommendedIndianAlternative!.potentialSavings),
    ],
  },
  {
    id: 4,
    group: "Micro-Spend Guardrail (< ₹100)",
    question: "Spend 5 rupees on candy",
    expectedIntent: "purchase_check",
    expectedPrice: candy5.amount,
    expectedVerdict: candy5.verdict,
    expectedSkipSwapFlow: candy5.skipSwapFlow,
    requiredTools: ["get_safe_pool", "get_upcoming_bills", "check_purchase"],
    expectedSwapCost: null,
    expectedSavings: null,
    expectedAnswer: `${candy5.verdict}: ${formatINR(candy5.amount)} is under ₹100 so Smart Swap flow is skipped; leaves ${formatINR(candy5.netSafePoolAfter)} in Safe Pool.`,
    expectedKeyNumbers: [candy5.amount, candy5.netSafePoolAfter, candy5.swapSkipThreshold],
    expectedTextPatterns: [/no swap needed|skip/i, numRegex(candy5.netSafePoolAfter)],
  },
  {
    id: 5,
    group: "Micro-Spend Guardrail (< ₹100)",
    question: "Can I buy a ₹90 filter coffee?",
    expectedIntent: "purchase_check",
    expectedPrice: coffee90.amount,
    expectedVerdict: coffee90.verdict,
    expectedSkipSwapFlow: coffee90.skipSwapFlow,
    requiredTools: ["get_safe_pool", "get_upcoming_bills", "check_purchase"],
    expectedSwapCost: null,
    expectedSavings: null,
    expectedAnswer: `${coffee90.verdict}: ${formatINR(coffee90.amount)} is under ₹100 so Smart Swap flow is skipped; leaves ${formatINR(coffee90.netSafePoolAfter)} in Safe Pool.`,
    expectedKeyNumbers: [coffee90.amount, coffee90.netSafePoolAfter, coffee90.swapSkipThreshold],
    expectedTextPatterns: [/no swap needed|skip/i, numRegex(coffee90.netSafePoolAfter)],
  },
  {
    id: 6,
    group: "Purchase Check",
    question: "Should I spend ₹2,200 on concert tickets?",
    expectedIntent: "purchase_check",
    expectedPrice: concert2200.amount,
    expectedVerdict: concert2200.verdict,
    expectedSkipSwapFlow: concert2200.skipSwapFlow,
    requiredTools: ["get_safe_pool", "get_upcoming_bills", "check_purchase"],
    expectedSwapCost: concert2200.recommendedIndianAlternative!.estimatedCost,
    expectedSavings: concert2200.recommendedIndianAlternative!.potentialSavings,
    expectedAnswer: `${concert2200.verdict}: Swap ${formatINR(concert2200.amount)} ticket -> Netflix Monthly Plan at ${formatINR(concert2200.recommendedIndianAlternative!.estimatedCost)} (save ${formatINR(concert2200.recommendedIndianAlternative!.potentialSavings)})`,
    expectedKeyNumbers: [
      concert2200.amount,
      concert2200.recommendedIndianAlternative!.estimatedCost,
      concert2200.recommendedIndianAlternative!.potentialSavings,
    ],
    expectedTextPatterns: [
      /Netflix/i,
      numRegex(concert2200.recommendedIndianAlternative!.estimatedCost),
      numRegex(concert2200.recommendedIndianAlternative!.potentialSavings),
    ],
  },
  {
    id: 7,
    group: "Purchase Check",
    question: "Can I order dinner for 800 rupees?",
    expectedIntent: "purchase_check",
    expectedPrice: dinner800.amount,
    expectedVerdict: dinner800.verdict,
    expectedSkipSwapFlow: dinner800.skipSwapFlow,
    requiredTools: ["get_safe_pool", "get_upcoming_bills", "check_purchase"],
    expectedSwapCost: dinner800.recommendedIndianAlternative!.estimatedCost,
    expectedSavings: dinner800.recommendedIndianAlternative!.potentialSavings,
    expectedAnswer: `${dinner800.verdict}: Swap ${formatINR(dinner800.amount)} dinner -> ${formatINR(dinner800.recommendedIndianAlternative!.estimatedCost)} local meal (save ${formatINR(dinner800.recommendedIndianAlternative!.potentialSavings)})`,
    expectedKeyNumbers: [
      dinner800.amount,
      dinner800.recommendedIndianAlternative!.estimatedCost,
      dinner800.recommendedIndianAlternative!.potentialSavings,
    ],
    expectedTextPatterns: [
      numRegex(dinner800.recommendedIndianAlternative!.estimatedCost),
      numRegex(dinner800.recommendedIndianAlternative!.potentialSavings),
    ],
  },
  {
    id: 8,
    group: "Large Spend Blocked",
    question: "Should I buy a ₹14,990 watch on sale?",
    expectedIntent: "purchase_check",
    expectedPrice: watch14990.amount,
    expectedVerdict: watch14990.verdict,
    expectedSkipSwapFlow: watch14990.skipSwapFlow,
    requiredTools: ["get_safe_pool", "get_upcoming_bills", "check_purchase"],
    expectedSwapCost: watch14990.recommendedIndianAlternative!.estimatedCost,
    expectedSavings: watch14990.recommendedIndianAlternative!.potentialSavings,
    expectedAnswer: `${watch14990.verdict}: ${formatINR(watch14990.amount)} uses ${watch14990.percentOfSafePool}% of Safe Pool (>45% cap); swap saves ${formatINR(watch14990.recommendedIndianAlternative!.potentialSavings)}`,
    expectedKeyNumbers: [
      watch14990.amount,
      watch14990.recommendedIndianAlternative!.estimatedCost,
      watch14990.recommendedIndianAlternative!.potentialSavings,
    ],
    expectedTextPatterns: [/hold off/i, numRegex(watch14990.amount)],
  },
  {
    id: 9,
    group: "Purchase Check (Item + Number)",
    question: "Buy headphones 3500",
    expectedIntent: "purchase_check",
    expectedPrice: headphones3500.amount,
    expectedVerdict: headphones3500.verdict,
    expectedSkipSwapFlow: headphones3500.skipSwapFlow,
    requiredTools: ["get_safe_pool", "get_upcoming_bills", "check_purchase"],
    expectedSwapCost: headphones3500.recommendedIndianAlternative!.estimatedCost,
    expectedSavings: headphones3500.recommendedIndianAlternative!.potentialSavings,
    expectedAnswer: `${headphones3500.verdict}: Swap ${formatINR(headphones3500.amount)} headphones -> CMF/Realme at ${formatINR(headphones3500.recommendedIndianAlternative!.estimatedCost)} (save ${formatINR(headphones3500.recommendedIndianAlternative!.potentialSavings)})`,
    expectedKeyNumbers: [
      headphones3500.amount,
      headphones3500.recommendedIndianAlternative!.estimatedCost,
      headphones3500.recommendedIndianAlternative!.potentialSavings,
    ],
    expectedTextPatterns: [
      /CMF|Realme/i,
      numRegex(headphones3500.recommendedIndianAlternative!.estimatedCost),
      numRegex(headphones3500.recommendedIndianAlternative!.potentialSavings),
    ],
  },
  {
    id: 10,
    group: "Small Approved Purchase with Swap",
    question: "Can I spend 200 on coffee via UPI?",
    expectedIntent: "purchase_check",
    expectedPrice: coffee200.amount,
    expectedVerdict: coffee200.verdict,
    expectedSkipSwapFlow: coffee200.skipSwapFlow,
    requiredTools: ["get_safe_pool", "get_upcoming_bills", "check_purchase"],
    expectedSwapCost: coffee200.recommendedIndianAlternative!.estimatedCost,
    expectedSavings: coffee200.recommendedIndianAlternative!.potentialSavings,
    expectedAnswer: `${coffee200.verdict}: ${formatINR(coffee200.amount)} fits cleanly in Safe Pool (leaves ${formatINR(coffee200.netSafePoolAfter)}; optional budget swap ${formatINR(coffee200.recommendedIndianAlternative!.estimatedCost)})`,
    expectedKeyNumbers: [coffee200.amount, coffee200.netSafePoolAfter],
    expectedTextPatterns: [/Yes/i, numRegex(coffee200.amount), numRegex(coffee200.netSafePoolAfter)],
  },

  // ─── Group B: Safe Pool, Ring-Fenced Events & Time-Period Budget Questions ─
  {
    id: 11,
    group: "Safe Pool After Ring-Fenced Event",
    question: "How much is safe after Aarav's gift?",
    expectedIntent: "budget_question",
    expectedPrice: 0,
    expectedVerdict: bills.silentRiskGuardActive ? "CAUTION" : "APPROVED",
    expectedSkipSwapFlow: true,
    requiredTools: ["get_safe_pool", "get_upcoming_bills", "get_ring_fenced_events"],
    expectedSwapCost: null,
    expectedSavings: null,
    expectedAnswer: `${formatINR(safePool.netSafePool)} Net Safe Pool (${formatINR(safePool.dailySafeSpend)}/day) after ${formatINR(bills.totalUpcomingBills)} bills & ${formatINR(events.totalRingFencedAmount)} ring-fenced for ${events.events[0]?.title}`,
    expectedKeyNumbers: [
      safePool.netSafePool,
      safePool.dailySafeSpend,
      events.totalRingFencedAmount,
      bills.totalUpcomingBills,
    ],
    expectedTextPatterns: [
      numRegex(safePool.netSafePool),
      numRegex(safePool.dailySafeSpend),
      numRegex(events.totalRingFencedAmount),
      new RegExp(primaryEventName, "i"),
    ],
  },
  {
    id: 12,
    group: "Time-Period Spend Allowance (5 days)",
    question: "How much can I spend in 5 days?",
    expectedIntent: "budget_question",
    expectedPrice: 0,
    expectedVerdict: "APPROVED",
    expectedSkipSwapFlow: true,
    requiredTools: ["get_safe_pool", "get_ring_fenced_events", "calculate_days_spending_allowance"],
    expectedSwapCost: null,
    expectedSavings: null,
    expectedAnswer: `${formatINR(allowance5d.spendableAllowanceForDays)} (${allowance5d.working})`,
    expectedKeyNumbers: [
      allowance5d.safePool,
      allowance5d.daysToPayday,
      allowance5d.dailySafeSpend,
      5,
      allowance5d.grossAllowanceForDays,
      allowance5d.ringFencedEventsAmount,
      allowance5d.spendableAllowanceForDays,
    ],
    expectedTextPatterns: [
      numRegex(allowance5d.spendableAllowanceForDays),
      /Working:/i,
      numRegex(allowance5d.grossAllowanceForDays),
      numRegex(allowance5d.ringFencedEventsAmount),
    ],
  },
  {
    id: 13,
    group: "Time-Period Spend Allowance (3 days)",
    question: "How much can I spend in 3 days?",
    expectedIntent: "budget_question",
    expectedPrice: 0,
    expectedVerdict: "APPROVED",
    expectedSkipSwapFlow: true,
    requiredTools: ["get_safe_pool", "get_ring_fenced_events", "calculate_days_spending_allowance"],
    expectedSwapCost: null,
    expectedSavings: null,
    expectedAnswer: `${formatINR(allowance3d.spendableAllowanceForDays)} (${allowance3d.working})`,
    expectedKeyNumbers: [
      allowance3d.safePool,
      allowance3d.daysToPayday,
      allowance3d.dailySafeSpend,
      3,
      allowance3d.grossAllowanceForDays,
      allowance3d.ringFencedEventsAmount,
      allowance3d.spendableAllowanceForDays,
    ],
    expectedTextPatterns: [
      numRegex(allowance3d.spendableAllowanceForDays),
      /Working:/i,
      numRegex(allowance3d.grossAllowanceForDays),
    ],
  },
  {
    id: 14,
    group: "Time-Period Spend Allowance (1 week = 7 days)",
    question: "How much can I spend in 1 week?",
    expectedIntent: "budget_question",
    expectedPrice: 0,
    expectedVerdict: "APPROVED",
    expectedSkipSwapFlow: true,
    requiredTools: ["get_safe_pool", "get_ring_fenced_events", "calculate_days_spending_allowance"],
    expectedSwapCost: null,
    expectedSavings: null,
    expectedAnswer: `${formatINR(allowance7d.spendableAllowanceForDays)} (${allowance7d.working})`,
    expectedKeyNumbers: [
      allowance7d.safePool,
      allowance7d.daysToPayday,
      allowance7d.dailySafeSpend,
      7,
      allowance7d.grossAllowanceForDays,
      allowance7d.ringFencedEventsAmount,
      allowance7d.spendableAllowanceForDays,
    ],
    expectedTextPatterns: [
      numRegex(allowance7d.spendableAllowanceForDays),
      /Working:/i,
      numRegex(allowance7d.grossAllowanceForDays),
    ],
  },
  {
    id: 15,
    group: "Daily Safe Spend Question",
    question: "What is my daily safe spend limit?",
    expectedIntent: "budget_question",
    expectedPrice: 0,
    expectedVerdict: bills.silentRiskGuardActive ? "CAUTION" : "APPROVED",
    expectedSkipSwapFlow: true,
    requiredTools: ["get_safe_pool"],
    expectedSwapCost: null,
    expectedSavings: null,
    expectedAnswer: `${formatINR(safePool.dailySafeSpend)}/day across ${safePool.daysLeftInCycle} remaining days from ${formatINR(safePool.netSafePool)} Net Safe Pool`,
    expectedKeyNumbers: [safePool.netSafePool, safePool.dailySafeSpend, safePool.daysLeftInCycle],
    expectedTextPatterns: [
      numRegex(safePool.netSafePool),
      numRegex(safePool.dailySafeSpend),
      numRegex(safePool.daysLeftInCycle),
    ],
  },
  {
    id: 16,
    group: "Ring-Fenced Events Question",
    question: "Which events are ring-fenced on my calendar?",
    expectedIntent: "budget_question",
    expectedPrice: 0,
    expectedVerdict: "APPROVED",
    expectedSkipSwapFlow: true,
    requiredTools: ["get_safe_pool", "get_ring_fenced_events"],
    expectedSwapCost: null,
    expectedSavings: null,
    expectedAnswer: `${formatINR(events.totalRingFencedAmount)} ring-fenced for ${events.events.map((e) => e.title).join(", ")}`,
    expectedKeyNumbers: [events.totalRingFencedAmount, safePool.netSafePool],
    expectedTextPatterns: [
      numRegex(events.totalRingFencedAmount),
      new RegExp(primaryEventName, "i"),
    ],
  },

  // ─── Group C: Upcoming Card Bills & Silent Risk Guard ───────────────────────
  {
    id: 17,
    group: "Upcoming Bills",
    question: "What are my upcoming credit card bills?",
    expectedIntent: "budget_question",
    expectedPrice: 0,
    expectedVerdict: bills.silentRiskGuardActive ? "CAUTION" : "APPROVED",
    expectedSkipSwapFlow: true,
    requiredTools: ["get_safe_pool", "get_upcoming_bills"],
    expectedSwapCost: null,
    expectedSavings: null,
    expectedAnswer: `${formatINR(bills.totalUpcomingBills)} (${bills.percentOfSalary}% of salary): ICICI ${formatINR(iciciBill)} + HDFC ${formatINR(hdfcBill)}`,
    expectedKeyNumbers: [bills.totalUpcomingBills, bills.percentOfSalary, iciciBill, hdfcBill],
    expectedTextPatterns: [
      numRegex(bills.totalUpcomingBills),
      new RegExp(`${bills.percentOfSalary}%`),
      /ICICI/i,
      /HDFC/i,
    ],
  },
  {
    id: 18,
    group: "Silent Risk Guard / Autosave Pause",
    question: "Why is my Friday Autosave paused?",
    expectedIntent: "budget_question",
    expectedPrice: 0,
    expectedVerdict: bills.silentRiskGuardActive ? "CAUTION" : "APPROVED",
    expectedSkipSwapFlow: true,
    requiredTools: ["get_safe_pool", "get_upcoming_bills"],
    expectedSwapCost: null,
    expectedSavings: null,
    expectedAnswer: `Card bills (${formatINR(bills.totalUpcomingBills)}) are ${bills.percentOfSalary}% of salary (> ${bills.riskThresholdPercent}% limit), pausing Friday Autosave.`,
    expectedKeyNumbers: [
      bills.totalUpcomingBills,
      bills.percentOfSalary,
      bills.riskThresholdPercent,
    ],
    expectedTextPatterns: [
      numRegex(bills.totalUpcomingBills),
      new RegExp(`${bills.percentOfSalary}%`),
      new RegExp(`${bills.riskThresholdPercent}%`),
    ],
  },
  {
    id: 19,
    group: "Card Bill Threshold Check",
    question: "Are my card dues above 20% of salary?",
    expectedIntent: "budget_question",
    expectedPrice: 0,
    expectedVerdict: bills.silentRiskGuardActive ? "CAUTION" : "APPROVED",
    expectedSkipSwapFlow: true,
    requiredTools: ["get_safe_pool", "get_upcoming_bills"],
    expectedSwapCost: null,
    expectedSavings: null,
    expectedAnswer: `Yes—card bills total ${formatINR(bills.totalUpcomingBills)} (${bills.percentOfSalary}% of salary, above ${bills.riskThresholdPercent}%).`,
    expectedKeyNumbers: [
      bills.totalUpcomingBills,
      bills.percentOfSalary,
      bills.riskThresholdPercent,
    ],
    expectedTextPatterns: [
      numRegex(bills.totalUpcomingBills),
      new RegExp(`${bills.percentOfSalary}%`),
      new RegExp(`${bills.riskThresholdPercent}%`),
    ],
  },
  {
    id: 20,
    group: "Combined Bills & Events",
    question: "What are my upcoming bills and ring-fenced events?",
    expectedIntent: "budget_question",
    expectedPrice: 0,
    expectedVerdict: bills.silentRiskGuardActive ? "CAUTION" : "APPROVED",
    expectedSkipSwapFlow: true,
    requiredTools: ["get_safe_pool", "get_upcoming_bills", "get_ring_fenced_events"],
    expectedSwapCost: null,
    expectedSavings: null,
    expectedAnswer: `Bills: ${formatINR(bills.totalUpcomingBills)} (${bills.percentOfSalary}%), Ring-fenced: ${formatINR(events.totalRingFencedAmount)} (${events.events[0]?.title})`,
    expectedKeyNumbers: [
      bills.totalUpcomingBills,
      bills.percentOfSalary,
      events.totalRingFencedAmount,
    ],
    expectedTextPatterns: [
      numRegex(bills.totalUpcomingBills),
      numRegex(events.totalRingFencedAmount),
      new RegExp(primaryEventName, "i"),
    ],
  },

  // ─── Group D: Category Spend & Skip Eating-Out What-Ifs ─────────────────────
  {
    id: 21,
    group: "Top Spend Category",
    question: "Which category am I spending the most on?",
    expectedIntent: "budget_question",
    expectedPrice: 0,
    expectedVerdict: "APPROVED",
    expectedSkipSwapFlow: true,
    requiredTools: ["get_safe_pool", "get_spend_by_category"],
    expectedSwapCost: null,
    expectedSavings: null,
    expectedAnswer: `${spendByCategory.highestDiscretionaryCategory} (${formatINR(spendByCategory.highestDiscretionaryAmount)})`,
    expectedKeyNumbers: [
      spendByCategory.highestDiscretionaryAmount,
      shoppingTotal,
    ],
    expectedTextPatterns: [
      new RegExp(spendByCategory.highestDiscretionaryCategory, "i"),
      numRegex(spendByCategory.highestDiscretionaryAmount),
    ],
  },
  {
    id: 22,
    group: "Specific Category Inquiry",
    question: "How much did I spend on dining and social?",
    expectedIntent: "budget_question",
    expectedPrice: 0,
    expectedVerdict: "APPROVED",
    expectedSkipSwapFlow: true,
    requiredTools: ["get_safe_pool", "get_spend_by_category"],
    expectedSwapCost: null,
    expectedSavings: null,
    expectedAnswer: `${diningCat?.category}: ${formatINR(diningTotal)}`,
    expectedKeyNumbers: [diningTotal, safePool.netSafePool],
    expectedTextPatterns: [/Dining & Social/i, numRegex(diningTotal)],
  },
  {
    id: 23,
    group: "Spend Breakdown",
    question: "Show my spending breakdown by category",
    expectedIntent: "budget_question",
    expectedPrice: 0,
    expectedVerdict: "APPROVED",
    expectedSkipSwapFlow: true,
    requiredTools: ["get_safe_pool", "get_spend_by_category"],
    expectedSwapCost: null,
    expectedSavings: null,
    expectedAnswer: `Top extra spend: Dining & Social (${formatINR(diningTotal)}), Shopping & Gear (${formatINR(shoppingTotal)})`,
    expectedKeyNumbers: [diningTotal, shoppingTotal],
    expectedTextPatterns: [
      /Dining & Social/i,
      numRegex(diningTotal),
      /Shopping & Gear/i,
      numRegex(shoppingTotal),
    ],
  },
  {
    id: 24,
    group: "What-If Skip Eating Out (2 days)",
    question: "What if I skip 2 days of eating out?",
    expectedIntent: "budget_question",
    expectedPrice: 0,
    expectedVerdict: "APPROVED",
    expectedSkipSwapFlow: true,
    requiredTools: ["get_safe_pool", "get_spend_by_category", "calculate_skip_eating_out_savings"],
    expectedSwapCost: null,
    expectedSavings: null,
    expectedAnswer: `Saves ${formatINR(skip2d.estimatedSavings)} (${skip2d.working}); brings ${skip2d.primaryGoalTitle} ${skip2d.goalDaysSaved} days closer.`,
    expectedKeyNumbers: [
      skip2d.diningSpendSoFar,
      skip2d.elapsedDays,
      skip2d.dailyDiningAverage,
      2,
      skip2d.estimatedSavings,
      skip2d.safePoolAfter,
    ],
    expectedTextPatterns: [
      numRegex(skip2d.estimatedSavings),
      numRegex(skip2d.safePoolAfter),
      /Working:/i,
    ],
  },
  {
    id: 25,
    group: "What-If Skip Eating Out (4 days)",
    question: "What if I skip 4 days of eating out?",
    expectedIntent: "budget_question",
    expectedPrice: 0,
    expectedVerdict: "APPROVED",
    expectedSkipSwapFlow: true,
    requiredTools: ["get_safe_pool", "get_spend_by_category", "calculate_skip_eating_out_savings"],
    expectedSwapCost: null,
    expectedSavings: null,
    expectedAnswer: `Saves ${formatINR(skip4d.estimatedSavings)} (${skip4d.working}); brings ${skip4d.primaryGoalTitle} ${skip4d.goalDaysSaved} days closer.`,
    expectedKeyNumbers: [
      skip4d.diningSpendSoFar,
      skip4d.elapsedDays,
      skip4d.dailyDiningAverage,
      4,
      skip4d.estimatedSavings,
      skip4d.safePoolAfter,
    ],
    expectedTextPatterns: [
      numRegex(skip4d.estimatedSavings),
      numRegex(skip4d.safePoolAfter),
      /Working:/i,
    ],
  },

  // ─── Group E: Gift Budget Cap & Lend / Transfer Risk Rules ─────────────────
  {
    id: 26,
    group: "Gift Budget Cap",
    question: "gifts for X in 5k",
    expectedIntent: "gift_budget",
    expectedCategory: "Gifts",
    expectedCounterparty: "X",
    expectedPrice: gift5kForX.capAmount,
    expectedVerdict: gift5kForX.verdict,
    expectedSkipSwapFlow: true,
    requiredTools: ["get_safe_pool", "get_ring_fenced_events", "check_gift_budget"],
    expectedSwapCost: null,
    expectedSavings: null,
    expectedAnswer: `${gift5kForX.verdict}: Up to ${formatINR(gift5kForX.capAmount)} cap for Gifts (${gift5kForX.percentOfSafePool}% of ${formatINR(gift5kForX.netSafePoolBefore)} Safe Pool; leaves ${formatINR(gift5kForX.netSafePoolAfterCap)} while ${formatINR(gift5kForX.ringFencedEventsAmount)} ring-fenced stays locked)`,
    expectedKeyNumbers: [
      gift5kForX.capAmount,
      gift5kForX.netSafePoolBefore,
      gift5kForX.netSafePoolAfterCap,
      gift5kForX.ringFencedEventsAmount,
      gift5kForX.percentOfSafePool,
    ],
    expectedTextPatterns: [
      new RegExp(`up to ${formatINR(gift5kForX.capAmount)}`, "i"),
      /Gifts/i,
      /ring-fenced/i,
      numRegex(gift5kForX.netSafePoolBefore),
      numRegex(gift5kForX.ringFencedEventsAmount),
    ],
  },
  {
    id: 27,
    group: "Lend or Transfer (Under 20% Safe Pool)",
    question: "can I lend 3k to my colleague",
    expectedIntent: "lend_or_transfer",
    expectedCategory: "Lending & Transfers",
    expectedCounterparty: "colleague",
    expectedPrice: lend3kColleague.amount,
    expectedVerdict: lend3kColleague.verdict,
    expectedSkipSwapFlow: true,
    requiredTools: ["get_safe_pool", "check_lend_or_transfer"],
    expectedSwapCost: null,
    expectedSavings: null,
    expectedAnswer: `${lend3kColleague.verdict} (Allow with caution): ${formatINR(lend3kColleague.amount)} is ${lend3kColleague.percentOfSafePool}% of Safe Pool (< ${lend3kColleague.thresholdPercent}% cap of ${formatINR(lend3kColleague.thresholdAmount)}); treat as money that may not return (leaves ${formatINR(lend3kColleague.netSafePoolAfter)})`,
    expectedKeyNumbers: [
      lend3kColleague.amount,
      lend3kColleague.netSafePoolBefore,
      lend3kColleague.netSafePoolAfter,
      lend3kColleague.percentOfSafePool,
      lend3kColleague.thresholdPercent,
      lend3kColleague.thresholdAmount,
    ],
    expectedTextPatterns: [
      /caution/i,
      /may not/i,
      numRegex(lend3kColleague.amount),
      new RegExp(`${lend3kColleague.thresholdPercent}%`),
      numRegex(lend3kColleague.netSafePoolBefore),
    ],
  },

  // ─── Group F: Percent Discount Math & Stated Assumption ──────────────────────
  {
    id: 28,
    group: "Discount Calculation (40% off ₹1,500 dress)",
    question: "40 percent discount on dress 1500 can I buy it",
    expectedIntent: "purchase_check",
    expectedCategory: "Apparel & Shopping",
    expectedPrice: dress900.amount,
    expectedVerdict: dress900.verdict,
    expectedSkipSwapFlow: dress900.skipSwapFlow,
    requiredTools: [
      "get_safe_pool",
      "get_upcoming_bills",
      "check_purchase",
      "check_discounted_purchase",
    ],
    expectedSwapCost: dress900.recommendedIndianAlternative!.estimatedCost,
    expectedSavings: dress900.recommendedIndianAlternative!.potentialSavings,
    expectedAnswer: `Allow (${dress900.verdict}): Assuming ${formatINR(dressDiscount.statedPrice)} is the original price, you'd pay ${formatINR(dress900.amount)} (${dress900.percentOfSafePool}% of ${formatINR(dress900.netSafePoolBefore)} Safe Pool). Working: ${dressDiscount.working}.`,
    expectedKeyNumbers: [
      dressDiscount.statedPrice,
      dressDiscount.discountPercent,
      100,
      dress900.amount,
      dress900.percentOfSafePool,
      safePool.netSafePool,
    ],
    expectedTextPatterns: [
      new RegExp(`Assuming ${formatINR(dressDiscount.statedPrice)} is the original price, you'd pay ${formatINR(dress900.amount)}\\.`, "i"),
      new RegExp(`${dressDiscount.statedPrice.toLocaleString("en-IN")}\\s*×\\s*\\(1\\s*[−-]\\s*${dressDiscount.discountPercent}\\/100\\)\\s*=\\s*₹?${dress900.amount.toLocaleString("en-IN")}`),
      new RegExp(`${dress900.percentOfSafePool}%`),
    ],
  },
];
