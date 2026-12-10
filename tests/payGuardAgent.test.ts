import test from "node:test";
import assert from "node:assert/strict";
import { extractQueryAmount } from "@/lib/utils";
import {
  buildGuardedSmartSwap,
  classifyPayGuardIntent,
  extractTimePeriodDays,
} from "@/lib/ai/payGuardIntent";
import {
  calculate_days_spending_allowance,
  get_safe_pool,
  runOfflinePayGuardAgent,
  verifyReplyNumbersAgainstTools,
} from "@/lib/ai/payGuardTools";

test("1. 'how much can I spend in 5 days?' routes as question and computes allowance with working", () => {
  const input = "how much can I spend in 5 days?";

  assert.equal(extractQueryAmount(input), 0, "5 days must not be extracted as ₹5");
  assert.equal(extractTimePeriodDays(input), 5);

  const intent = classifyPayGuardIntent(input);
  assert.equal(intent.intent, "budget_question");
  assert.equal(intent.extractedPrice, 0);
  assert.equal(intent.questionSubType, "days_spend_allowance");
  assert.equal(intent.skipSwapFlow, true);

  const pool = get_safe_pool();
  const allowance = calculate_days_spending_allowance(5);
  const expectedGross = pool.dailySafeSpend * 5;
  const expectedSpendable = Math.max(0, expectedGross - pool.ringFencedEventsAmount);
  assert.equal(allowance.safePool, pool.netSafePool);
  assert.equal(allowance.daysToPayday, pool.daysLeftInCycle);
  assert.equal(allowance.dailySafeSpend, pool.dailySafeSpend);
  assert.equal(allowance.grossAllowanceForDays, expectedGross);
  assert.equal(allowance.ringFencedEventsAmount, pool.ringFencedEventsAmount);
  assert.equal(allowance.spendableAllowanceForDays, expectedSpendable);

  const agentResult = runOfflinePayGuardAgent(input);
  assert.equal(agentResult.intent, "budget_question");
  assert.equal(agentResult.skipSwapFlow, true);
  assert.equal(agentResult.purchaseCheck, null, "Questions must never invoke Smart Swaps / check_purchase");
  assert.match(agentResult.reply, new RegExp(expectedSpendable.toLocaleString("en-IN")));
  assert.match(agentResult.reply, /Working:/i);
  assert.equal(agentResult.verification.isVerified, true);
  assert.equal(agentResult.verification.mismatches.length, 0);
});

test("2. 'can I spend 3000 on shoes?' routes as purchase_check with cheaper swap", () => {
  const input = "can I spend 3000 on shoes?";

  assert.equal(extractQueryAmount(input), 3000);

  const intent = classifyPayGuardIntent(input);
  assert.equal(intent.intent, "purchase_check");
  assert.equal(intent.extractedPrice, 3000);
  assert.equal(intent.category, "Sneakers & Footwear");
  assert.equal(intent.skipSwapFlow, false);

  const swap = buildGuardedSmartSwap({
    query: input,
    originalCost: 3000,
    activeGoalTitle: "New iPhone",
    isAutoPayPaused: true,
  });
  assert.ok(swap, "Swap should exist for ₹3,000 shoes");
  assert.ok(swap.swapCost < 3000, "Swap cost must be strictly cheaper than ₹3,000");
  assert.equal(swap.savedDifference, 3000 - swap.swapCost);

  const agentResult = runOfflinePayGuardAgent(input);
  assert.equal(agentResult.intent, "purchase_check");
  assert.equal(agentResult.extractedPrice, 3000);
  assert.ok(agentResult.purchaseCheck?.recommendedIndianAlternative);
  assert.ok(agentResult.purchaseCheck.recommendedIndianAlternative.estimatedCost < 3000);
  assert.equal(agentResult.verification.isVerified, true);
  assert.equal(agentResult.verification.mismatches.length, 0);
});

test("3. 'spend 5 rupees' extracts ₹5 purchase_check and skips Smart Swap (< ₹100 guardrail)", () => {
  const input = "spend 5 rupees";

  assert.equal(extractQueryAmount(input), 5);

  const intent = classifyPayGuardIntent(input);
  assert.equal(intent.intent, "purchase_check");
  assert.equal(intent.extractedPrice, 5);
  assert.equal(intent.skipSwapFlow, true);

  const swap = buildGuardedSmartSwap({
    query: input,
    originalCost: 5,
    activeGoalTitle: "New iPhone",
    isAutoPayPaused: true,
  });
  assert.equal(swap, null, "Must never generate a ₹50 swap for a ₹5 purchase");

  const agentResult = runOfflinePayGuardAgent(input);
  assert.equal(agentResult.intent, "purchase_check");
  assert.equal(agentResult.skipSwapFlow, true);
  assert.equal(agentResult.verdict, "APPROVED");
  assert.equal(agentResult.purchaseCheck?.recommendedIndianAlternative, null);
  assert.doesNotMatch(agentResult.reply, /50/);
  assert.equal(agentResult.verification.isVerified, true);
});

test("4. '₹1,500 food order' extracts ₹1,500 purchase_check with cheaper food swap", () => {
  const input = "₹1,500 food order";

  assert.equal(extractQueryAmount(input), 1500);

  const intent = classifyPayGuardIntent(input);
  assert.equal(intent.intent, "purchase_check");
  assert.equal(intent.extractedPrice, 1500);
  assert.equal(intent.category, "Dining & Social");
  assert.equal(intent.skipSwapFlow, false);

  const swap = buildGuardedSmartSwap({
    query: input,
    originalCost: 1500,
    activeGoalTitle: "New iPhone",
    isAutoPayPaused: true,
  });
  assert.ok(swap);
  assert.ok(swap.swapCost < 1500);
  assert.equal(swap.savedDifference, 1500 - swap.swapCost);

  const agentResult = runOfflinePayGuardAgent(input);
  assert.equal(agentResult.intent, "purchase_check");
  assert.equal(agentResult.extractedPrice, 1500);
  assert.ok(agentResult.purchaseCheck?.recommendedIndianAlternative);
  assert.ok(agentResult.purchaseCheck.recommendedIndianAlternative.estimatedCost < 1500);
  assert.equal(agentResult.verification.isVerified, true);
});

test("5. 'what if I skip 2 days of eating out?' routes to Money Coach Q&A and never Smart Swaps", () => {
  const input = "what if I skip 2 days of eating out?";

  assert.equal(extractQueryAmount(input), 0, "2 days must not be extracted as ₹2");
  assert.equal(extractTimePeriodDays(input), 2);

  const intent = classifyPayGuardIntent(input);
  assert.equal(intent.intent, "budget_question");
  assert.equal(intent.extractedPrice, 0);
  assert.equal(intent.questionSubType, "skip_dining_days");
  assert.equal(intent.skipSwapFlow, true);

  const agentResult = runOfflinePayGuardAgent(input);
  assert.equal(agentResult.intent, "budget_question");
  assert.equal(agentResult.skipSwapFlow, true);
  assert.equal(agentResult.purchaseCheck, null, "Questions must never invoke Smart Swaps");
  assert.ok(
    agentResult.toolCalls.some((tc) => tc.toolName === "calculate_skip_eating_out_savings")
  );
  assert.equal(agentResult.verification.isVerified, true);
  assert.equal(agentResult.verification.mismatches.length, 0);
});

test("6. Price rules & guardrails: item prices, time units, swap price ceiling, and mismatch detection", () => {
  assert.equal(extractQueryAmount("sneakers 4500"), 4500);
  assert.equal(extractQueryAmount("plan for 2 weeks"), 0);
  assert.equal(extractQueryAmount("budget over 3 months"), 0);
  assert.equal(extractQueryAmount("wait 48 hours"), 0);

  // Under ₹100 skips swap
  assert.equal(
    buildGuardedSmartSwap({
      query: "coffee ₹90",
      originalCost: 90,
      activeGoalTitle: "New iPhone",
      isAutoPayPaused: false,
    }),
    null
  );

  // Mismatch detector flags numbers absent from tool results
  const check = verifyReplyNumbersAgainstTools(
    "Wait—your Safe Pool is ₹25,000 and card bills are 15% with 9 days left.",
    [{ toolName: "get_safe_pool", args: {}, result: { netSafePool: 28092, daysLeftInCycle: 17 } }]
  );
  assert.equal(check.isVerified, false);
  assert.deepEqual(
    check.mismatches.map((m) => m.value),
    [25000, 15, 9]
  );
});
