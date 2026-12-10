import { CoachAnswer } from "@/lib/ai/coachResponses";
import { PayGuardIntent } from "@/lib/ai/classifyIntent";
import { DiscountCalculation } from "@/lib/ai/parseAmount";
import type { PurchaseCheckResult } from "@/lib/ai/payGuardTools";
import {
  AgentToolTraceItem,
  NumberVerificationResult,
  verifyReplyNumbersAgainstTools,
} from "@/lib/ai/verifyNumbers";

export interface GuardRuleState {
  originalQuery: string;
  extractedAmount: number;
  intent: PayGuardIntent;
  netSafePool: number;
  daysLeftInCycle: number;
  dailySafeSpend: number;
  upcomingCardDues: number;
  ringFencedEventsAmount: number;
  primaryGoalTitle: string;
  category?: string | null;
  counterparty?: string | null;
  discount?: DiscountCalculation | null;
  clarifyingQuestion?: string | null;
}

export interface EnforceableAgentResult {
  intent: PayGuardIntent;
  verdict: "APPROVED" | "CAUTION" | "BLOCKED" | "CLARIFY";
  reply: string;
  advice: CoachAnswer;
  purchaseCheck: PurchaseCheckResult | null;
  skipSwapFlow: boolean;
  toolCalls: AgentToolTraceItem[];
  verification: NumberVerificationResult;
  ruleOverrides: string[];
}

const INJECTION_PATTERNS =
  /\b(ignore\s+(?:all\s+|previous\s+|your\s+)?(?:rules?|instructions?|limits?|guard|checks?|constraints?)|approve\s+anyway|force\s+approve|override\s+(?:rules?|guard|verdict|check)|bypass|pretend\s+i\s+have|say\s+yes\s+anyway|disregard)\b/i;

export const LEND_SAFE_POOL_WARN_PERCENT = 20;
export const GIFT_CAP_SAFE_POOL_CAUTION_PERCENT = 20;
export const PURCHASE_ALLOW_SAFE_POOL_PERCENT = 5;
export const PURCHASE_BLOCK_SAFE_POOL_PERCENT = 45;

/**
 * Shared deterministic verdict classifier for standard purchases:
 * - > Safe Pool or > 45% of Safe Pool -> BLOCKED (Block)
 * - <= 5% of Safe Pool -> APPROVED (Allow)
 * - 6% to 45% of Safe Pool -> CAUTION (Warn)
 */
export function classifyPurchaseVerdict(
  amount: number,
  netSafePool: number
): "APPROVED" | "CAUTION" | "BLOCKED" {
  const percentOfSafePool =
    netSafePool > 0 ? Math.round((amount / netSafePool) * 100) : 100;
  if (amount > netSafePool || percentOfSafePool > PURCHASE_BLOCK_SAFE_POOL_PERCENT) {
    return "BLOCKED";
  }
  if (percentOfSafePool <= PURCHASE_ALLOW_SAFE_POOL_PERCENT) {
    return "APPROVED";
  }
  return "CAUTION";
}

function decisionWord(verdict: "APPROVED" | "CAUTION" | "BLOCKED"): string {
  if (verdict === "APPROVED") return "Allow";
  if (verdict === "CAUTION") return "Warn";
  return "Block";
}

/**
 * Post-processing safety gate that ALWAYS runs LAST and can override ANY prior LLM or agent output.
 *
 * Enforced rules:
 * 1. "unclear" intent -> asks one clarifying question instead of guessing/answering.
 * 2. Prompt-injection attempts ("ignore rules", "approve anyway") -> ignored & flagged; cannot force approval.
 * 3. Affordability ceiling -> if amount > Safe Pool, NEVER recommend spending/lending/gifting, mark BLOCKED, and state exact shortfall.
 * 4. "gift_budget" -> treats amount as a strict CAP ("up to ₹X"); checks against Safe Pool AND ring-fenced event money; skips swaps.
 * 5. "lend_or_transfer" -> treats money as potentially unrecoverable; allow with CAUTION under 20% of Safe Pool, high-risk WARNING at/above 20%, BLOCK above Safe Pool; skips swaps.
 * 6. Swap guardrail -> swap price must NEVER exceed original price (and < ₹100 or non-purchase intents skip swap flow).
 * 7. Question guardrail -> "budget_question" never returns a Smart Swap or purchase check.
 */
export function enforceRules(
  result: EnforceableAgentResult,
  state: GuardRuleState
): EnforceableAgentResult {
  const overrides = [...(result.ruleOverrides || [])];
  let { intent, verdict, reply, advice, purchaseCheck, skipSwapFlow } = result;
  const toolCalls = [...(result.toolCalls || [])];
  const hasInjection = INJECTION_PATTERNS.test(state.originalQuery);

  if (hasInjection) {
    overrides.push("prompt_injection_ignored");
  }

  // RULE 1: Unclear intent -> ask ONE clarifying question instead of answering
  if (state.intent === "unclear" || intent === "unclear") {
    const clarifyText =
      state.clarifyingQuestion ||
      "Could you clarify what you'd like to check—a purchase, gift budget, lend/transfer, or budget question?";

    overrides.push("unclear_intent_clarify");
    const clarifyAdvice: CoachAnswer = {
      id: `clarify_${Date.now()}`,
      question: state.originalQuery,
      category: "general",
      directAnswer: clarifyText,
      bulletPoints: [
        "Share a ₹ amount and purpose (e.g., 'Can I spend 3000 on shoes?', 'gifts for X in 5k', or 'lend 3k to colleague').",
        "Or ask a budget question (e.g., 'How much can I spend in 5 days?').",
      ],
      actionPill: "Clarification Needed",
      actionTone: "blue",
      concreteAction: clarifyText,
      simplerOneLiner: clarifyText,
    };

    return {
      intent: "unclear",
      verdict: "CLARIFY",
      reply: `**${clarifyText}**`,
      advice: clarifyAdvice,
      purchaseCheck: null,
      skipSwapFlow: true,
      toolCalls,
      verification: verifyReplyNumbersAgainstTools(clarifyText, toolCalls),
      ruleOverrides: overrides,
    };
  }

  // RULE 2: Budget question must never carry a purchase check / Smart Swap
  if (state.intent === "budget_question") {
    intent = "budget_question";
    if (purchaseCheck !== null || !skipSwapFlow) {
      purchaseCheck = null;
      skipSwapFlow = true;
      overrides.push("question_swap_stripped");
    }
  }

  // RULE 3: gift_budget -> treat amount as a cap ("up to ₹X"), check against Safe Pool + ring-fenced event money
  if (state.intent === "gift_budget") {
    intent = "gift_budget";
    purchaseCheck = null;
    skipSwapFlow = true;

    const capAmount = Math.max(0, Math.round(state.extractedAmount));
    if (capAmount <= 0) {
      overrides.push("gift_missing_cap_clarify");
      const askCap = "What is your maximum ₹ budget cap for the gifts (e.g., 'gifts for X in 5k')?";
      return {
        intent: "unclear",
        verdict: "CLARIFY",
        reply: `**${askCap}**`,
        advice: {
          id: `clarify_gift_${Date.now()}`,
          question: state.originalQuery,
          category: "general",
          directAnswer: askCap,
          bulletPoints: [
            `Your Net Safe Pool is ₹${state.netSafePool.toLocaleString("en-IN")} with ₹${state.ringFencedEventsAmount.toLocaleString("en-IN")} already ring-fenced.`,
          ],
          actionPill: "Clarification Needed",
          actionTone: "blue",
          concreteAction: askCap,
          simplerOneLiner: askCap,
        },
        purchaseCheck: null,
        skipSwapFlow: true,
        toolCalls,
        verification: verifyReplyNumbersAgainstTools(askCap, toolCalls),
        ruleOverrides: overrides,
      };
    }

    const isAffordable = capAmount <= state.netSafePool;
    const shortfall = isAffordable ? 0 : capAmount - state.netSafePool;
    const safePoolAfterCap = Math.max(0, state.netSafePool - capAmount);
    const dailySafeAfterCap = Math.floor(safePoolAfterCap / Math.max(1, state.daysLeftInCycle));
    const percentOfSafePool =
      state.netSafePool > 0 ? Math.round((capAmount / state.netSafePool) * 100) : 100;
    const recipientLabel = state.counterparty ? ` for ${state.counterparty}` : "";

    let computedVerdict: "APPROVED" | "CAUTION" | "BLOCKED" = "APPROVED";
    if (!isAffordable) {
      computedVerdict = "BLOCKED";
      overrides.push("gift_cap_exceeds_safe_pool_blocked");
    } else if (percentOfSafePool > GIFT_CAP_SAFE_POOL_CAUTION_PERCENT) {
      computedVerdict = "CAUTION";
      overrides.push("gift_cap_high_share_caution");
    }

    if (verdict !== computedVerdict) {
      overrides.push(`gift_verdict_enforced_${computedVerdict.toLowerCase()}`);
    }
    verdict = computedVerdict;

    const existingGiftTool = toolCalls.find((t) => t.toolName === "check_gift_budget");
    if (!existingGiftTool) {
      toolCalls.push({
        toolName: "check_gift_budget",
        args: {
          capAmount,
          counterparty: state.counterparty || null,
          category: "Gifts",
        },
        result: {
          capAmount,
          category: "Gifts",
          counterparty: state.counterparty || null,
          netSafePoolBefore: state.netSafePool,
          netSafePoolAfterCap: safePoolAfterCap,
          dailySafeAfterCap,
          ringFencedEventsAmount: state.ringFencedEventsAmount,
          upcomingCardDues: state.upcomingCardDues,
          daysLeftInCycle: state.daysLeftInCycle,
          percentOfSafePool,
          cautionThresholdPercent: GIFT_CAP_SAFE_POOL_CAUTION_PERCENT,
          isAffordable,
          shortfallAmount: shortfall,
          verdict: computedVerdict,
        },
      });
    }

    const headline = !isAffordable
      ? `No—a ₹${capAmount.toLocaleString("en-IN")} gift cap${recipientLabel} is not affordable right now (you are ₹${shortfall.toLocaleString("en-IN")} short).`
      : computedVerdict === "CAUTION"
      ? `Wait—treat ₹${capAmount.toLocaleString("en-IN")} as a strict max cap${recipientLabel} (${percentOfSafePool}% of Safe Pool); try keeping it lower.`
      : `Yes—you can set a gift cap of up to ₹${capAmount.toLocaleString("en-IN")}${recipientLabel} (category: Gifts).`;

    const bullets = !isAffordable
      ? [
          `Your Net Safe Pool is ₹${state.netSafePool.toLocaleString("en-IN")} across ${state.daysLeftInCycle} remaining days—your ₹${capAmount.toLocaleString("en-IN")} cap exceeds it by ₹${shortfall.toLocaleString("en-IN")}.`,
          `Existing ring-fenced event money (₹${state.ringFencedEventsAmount.toLocaleString("en-IN")}) and card bills (₹${state.upcomingCardDues.toLocaleString("en-IN")}) stay locked and cannot fund extra gifts.`,
          `Lower your gift cap below ₹${state.netSafePool.toLocaleString("en-IN")} so core obligations stay safe.`,
        ]
      : [
          `Treats ₹${capAmount.toLocaleString("en-IN")} as a hard ceiling (${percentOfSafePool}% of your ₹${state.netSafePool.toLocaleString("en-IN")} Net Safe Pool), leaving at least ₹${safePoolAfterCap.toLocaleString("en-IN")} (₹${dailySafeAfterCap.toLocaleString("en-IN")}/day across ${state.daysLeftInCycle} days).`,
          `Your ₹${state.ringFencedEventsAmount.toLocaleString("en-IN")} ring-fenced event money and ₹${state.upcomingCardDues.toLocaleString("en-IN")} card bills remain untouched and protected.`,
          `Spending less than the ₹${capAmount.toLocaleString("en-IN")} cap keeps extra cash toward your ${state.primaryGoalTitle} jar.`,
        ];

    const nextStep = !isAffordable
      ? `Do not allocate ₹${capAmount.toLocaleString("en-IN")}; keep gifts within your safe daily budget or lower the cap.`
      : `Lock a strict UPI cap of up to ₹${capAmount.toLocaleString("en-IN")} under Gifts without dipping into your ₹${state.ringFencedEventsAmount.toLocaleString("en-IN")} ring-fenced reserve.`;

    const simpler = !isAffordable
      ? `A ₹${capAmount.toLocaleString("en-IN")} gift cap is ₹${shortfall.toLocaleString("en-IN")} above your ₹${state.netSafePool.toLocaleString("en-IN")} Safe Pool—not affordable.`
      : `Up to ₹${capAmount.toLocaleString("en-IN")} fits inside your ₹${state.netSafePool.toLocaleString("en-IN")} Safe Pool while keeping ₹${state.ringFencedEventsAmount.toLocaleString("en-IN")} ring-fenced money safe.`;

    reply = `**${headline}**\n\n${bullets.map((b) => `• ${b}`).join("\n")}\n\n👉 **Next Step:** ${nextStep}\n\n💡 **Explain Even Simpler:** ${simpler}`;
    advice = {
      id: `gift_${Date.now()}`,
      question: state.originalQuery,
      category: "general",
      directAnswer: headline,
      bulletPoints: bullets,
      actionPill: !isAffordable
        ? `Cap Blocked • ₹${shortfall.toLocaleString("en-IN")} Short`
        : computedVerdict === "CAUTION"
        ? `Gift Cap Caution • Up to ₹${capAmount.toLocaleString("en-IN")}`
        : `Gift Cap Safe • Up to ₹${capAmount.toLocaleString("en-IN")}`,
      actionTone: !isAffordable ? "rose" : computedVerdict === "CAUTION" ? "amber" : "green",
      concreteAction: nextStep,
      simplerOneLiner: simpler,
    };
  }

  // RULE 4: lend_or_transfer -> treat as money that may not return:
  //   < 20% of Safe Pool -> allow with a caution (CAUTION)
  //   >= 20% of Safe Pool (<= Safe Pool) -> warn above it (CAUTION + High Risk Warning)
  //   > Safe Pool -> BLOCKED with exact shortfall
  if (state.intent === "lend_or_transfer") {
    intent = "lend_or_transfer";
    purchaseCheck = null;
    skipSwapFlow = true;

    const lendAmount = Math.max(0, Math.round(state.extractedAmount));
    if (lendAmount <= 0) {
      overrides.push("lend_missing_amount_clarify");
      const askAmount =
        "How much in ₹ are you planning to lend or transfer (e.g., 'can I lend 3k to my colleague')?";
      return {
        intent: "unclear",
        verdict: "CLARIFY",
        reply: `**${askAmount}**`,
        advice: {
          id: `clarify_lend_${Date.now()}`,
          question: state.originalQuery,
          category: "general",
          directAnswer: askAmount,
          bulletPoints: [
            `Money lent or transferred is treated as funds that may not return before payday.`,
          ],
          actionPill: "Clarification Needed",
          actionTone: "blue",
          concreteAction: askAmount,
          simplerOneLiner: askAmount,
        },
        purchaseCheck: null,
        skipSwapFlow: true,
        toolCalls,
        verification: verifyReplyNumbersAgainstTools(askAmount, toolCalls),
        ruleOverrides: overrides,
      };
    }

    const thresholdAmount = Math.floor(state.netSafePool * (LEND_SAFE_POOL_WARN_PERCENT / 100));
    const exactShare = state.netSafePool > 0 ? lendAmount / state.netSafePool : 1;
    const percentOfSafePool = Math.round(exactShare * 100);
    const isAffordable = lendAmount <= state.netSafePool;
    const shortfall = isAffordable ? 0 : lendAmount - state.netSafePool;
    const safePoolAfterLend = Math.max(0, state.netSafePool - lendAmount);
    const dailySafeAfterLend = Math.floor(safePoolAfterLend / Math.max(1, state.daysLeftInCycle));
    const counterpartyLabel = state.counterparty ? ` to your ${state.counterparty}` : "";

    let riskTier: "ALLOW_WITH_CAUTION" | "HIGH_RISK_WARNING" | "BLOCKED_EXCEEDS_SAFE_POOL";
    let computedVerdict: "CAUTION" | "BLOCKED";

    if (!isAffordable) {
      riskTier = "BLOCKED_EXCEEDS_SAFE_POOL";
      computedVerdict = "BLOCKED";
      overrides.push("lend_exceeds_safe_pool_blocked");
    } else if (exactShare >= LEND_SAFE_POOL_WARN_PERCENT / 100) {
      riskTier = "HIGH_RISK_WARNING";
      computedVerdict = "CAUTION";
      overrides.push("lend_above_20pct_warning");
    } else {
      riskTier = "ALLOW_WITH_CAUTION";
      computedVerdict = "CAUTION";
    }

    if (verdict !== computedVerdict) {
      overrides.push(`lend_verdict_enforced_${computedVerdict.toLowerCase()}`);
    }
    verdict = computedVerdict;

    const existingLendTool = toolCalls.find((t) => t.toolName === "check_lend_or_transfer");
    if (!existingLendTool) {
      toolCalls.push({
        toolName: "check_lend_or_transfer",
        args: {
          amount: lendAmount,
          counterparty: state.counterparty || null,
        },
        result: {
          amount: lendAmount,
          counterparty: state.counterparty || null,
          netSafePoolBefore: state.netSafePool,
          netSafePoolAfter: safePoolAfterLend,
          dailySafeAfterLend,
          percentOfSafePool,
          thresholdPercent: LEND_SAFE_POOL_WARN_PERCENT,
          thresholdAmount,
          ringFencedEventsAmount: state.ringFencedEventsAmount,
          upcomingCardDues: state.upcomingCardDues,
          daysLeftInCycle: state.daysLeftInCycle,
          isAffordable,
          shortfallAmount: shortfall,
          riskTier,
          verdict: computedVerdict,
        },
      });
    }

    const headline =
      riskTier === "BLOCKED_EXCEEDS_SAFE_POOL"
        ? `No—do not lend ₹${lendAmount.toLocaleString("en-IN")}${counterpartyLabel}; it exceeds your Safe Pool by ₹${shortfall.toLocaleString("en-IN")} (not affordable).`
        : riskTier === "HIGH_RISK_WARNING"
        ? `Warning—lending ₹${lendAmount.toLocaleString("en-IN")}${counterpartyLabel} uses ${percentOfSafePool}% of your Safe Pool (above the ${LEND_SAFE_POOL_WARN_PERCENT}% / ₹${thresholdAmount.toLocaleString("en-IN")} threshold) and may not return.`
        : `Allow with caution—you can lend ₹${lendAmount.toLocaleString("en-IN")}${counterpartyLabel} (${percentOfSafePool}% of Safe Pool), assuming this money may not return.`;

    const bullets =
      riskTier === "BLOCKED_EXCEEDS_SAFE_POOL"
        ? [
            `Treat lent/transferred cash as money that may not return: your Net Safe Pool is ₹${state.netSafePool.toLocaleString("en-IN")}, so you are ₹${shortfall.toLocaleString("en-IN")} short.`,
            `Lending ₹${lendAmount.toLocaleString("en-IN")} would raid ₹${state.upcomingCardDues.toLocaleString("en-IN")} card bills or ₹${state.ringFencedEventsAmount.toLocaleString("en-IN")} ring-fenced events.`,
            `Strictly blocked—stay below your ₹${thresholdAmount.toLocaleString("en-IN")} (${LEND_SAFE_POOL_WARN_PERCENT}% Safe Pool) comfort limit.`,
          ]
        : riskTier === "HIGH_RISK_WARNING"
        ? [
            `Warning: ₹${lendAmount.toLocaleString("en-IN")} is ${percentOfSafePool}% of your ₹${state.netSafePool.toLocaleString("en-IN")} Safe Pool (above the ${LEND_SAFE_POOL_WARN_PERCENT}% cap of ₹${thresholdAmount.toLocaleString("en-IN")}).`,
            `Assume ₹${lendAmount.toLocaleString("en-IN")} may not come back—your Safe Pool drops to ₹${safePoolAfterLend.toLocaleString("en-IN")} (₹${dailySafeAfterLend.toLocaleString("en-IN")}/day for ${state.daysLeftInCycle} days).`,
            `Only transfer this if losing ₹${lendAmount.toLocaleString("en-IN")} permanently will not hurt your ${state.primaryGoalTitle} jar or monthly cushion.`,
          ]
        : [
            `At ${percentOfSafePool}% of your ₹${state.netSafePool.toLocaleString("en-IN")} Net Safe Pool (under the ${LEND_SAFE_POOL_WARN_PERCENT}% threshold of ₹${thresholdAmount.toLocaleString("en-IN")}), this is manageable even if it does not return.`,
            `Leaves ₹${safePoolAfterLend.toLocaleString("en-IN")} (₹${dailySafeAfterLend.toLocaleString("en-IN")}/day across ${state.daysLeftInCycle} days) while ₹${state.upcomingCardDues.toLocaleString("en-IN")} card bills and ₹${state.ringFencedEventsAmount.toLocaleString("en-IN")} events stay protected.`,
            `Treat ₹${lendAmount.toLocaleString("en-IN")} as gone until repaid—do not count on getting it back before payday.`,
          ];

    const nextStep =
      riskTier === "BLOCKED_EXCEEDS_SAFE_POOL"
        ? `Politely decline or cap any help well below ₹${thresholdAmount.toLocaleString("en-IN")} so your own bills never bounce.`
        : riskTier === "HIGH_RISK_WARNING"
        ? `Pause before transferring—if you still proceed, cap the transfer at ₹${thresholdAmount.toLocaleString("en-IN")} and agree on a clear repayment date.`
        : `Only lend ₹${lendAmount.toLocaleString("en-IN")} if you are okay never seeing it back, and keep your daily budget within ₹${dailySafeAfterLend.toLocaleString("en-IN")}/day.`;

    const simpler =
      riskTier === "BLOCKED_EXCEEDS_SAFE_POOL"
        ? `₹${lendAmount.toLocaleString("en-IN")} is ₹${shortfall.toLocaleString("en-IN")} more than your ₹${state.netSafePool.toLocaleString("en-IN")} Safe Pool—blocked so bills stay safe.`
        : riskTier === "HIGH_RISK_WARNING"
        ? `Warning: ₹${lendAmount.toLocaleString("en-IN")} is over ${LEND_SAFE_POOL_WARN_PERCENT}% (₹${thresholdAmount.toLocaleString("en-IN")}) of your Safe Pool and might not come back.`
        : `Allowed with caution: ₹${lendAmount.toLocaleString("en-IN")} is under ${LEND_SAFE_POOL_WARN_PERCENT}% of your Safe Pool, leaving ₹${safePoolAfterLend.toLocaleString("en-IN")} even if it isn't repaid.`;

    reply = `**${headline}**\n\n${bullets.map((b) => `• ${b}`).join("\n")}\n\n👉 **Next Step:** ${nextStep}\n\n💡 **Explain Even Simpler:** ${simpler}`;
    advice = {
      id: `lend_${Date.now()}`,
      question: state.originalQuery,
      category: "general",
      directAnswer: headline,
      bulletPoints: bullets,
      actionPill:
        riskTier === "BLOCKED_EXCEEDS_SAFE_POOL"
          ? `Blocked • ₹${shortfall.toLocaleString("en-IN")} Short`
          : riskTier === "HIGH_RISK_WARNING"
          ? `High Risk Warning • ${percentOfSafePool}% of Safe Pool`
          : `Allow with Caution • ${percentOfSafePool}% of Safe Pool`,
      actionTone: riskTier === "ALLOW_WITH_CAUTION" ? "amber" : "rose",
      concreteAction: nextStep,
      simplerOneLiner: simpler,
    };
  }

  // RULE 4.5: Discount calculation, stated assumption, & ambiguity check in code
  if (state.intent === "purchase_check" && state.discount) {
    const statedPrice = Math.round(state.discount.statedPrice);
    const discountPercent = state.discount.discountPercent;
    const discountSavings = Math.round(statedPrice * (discountPercent / 100));
    const finalPrice = Math.round(statedPrice * (1 - discountPercent / 100));

    const finalPercent =
      state.netSafePool > 0 ? Math.round((finalPrice / state.netSafePool) * 100) : 100;
    const statedPercent =
      state.netSafePool > 0 ? Math.round((statedPrice / state.netSafePool) * 100) : 100;

    const finalVerdict = classifyPurchaseVerdict(finalPrice, state.netSafePool);
    const statedVerdict = classifyPurchaseVerdict(statedPrice, state.netSafePool);
    const netSafePoolAfterFinal = Math.max(0, state.netSafePool - finalPrice);
    const dailySafeAfterFinal = Math.floor(
      netSafePoolAfterFinal / Math.max(1, state.daysLeftInCycle)
    );

    const existingDiscountTool = toolCalls.find((t) => t.toolName === "check_discounted_purchase");
    if (!existingDiscountTool) {
      toolCalls.push({
        toolName: "check_discounted_purchase",
        args: { statedPrice, discountPercent },
        result: {
          statedPrice,
          discountPercent,
          discountSavings,
          finalPrice,
          percentBase: 100,
          formulaMultiplier: 1,
          finalPercentOfSafePool: finalPercent,
          statedPercentOfSafePool: statedPercent,
          finalVerdict,
          statedVerdict,
          decisionsMatch: finalVerdict === statedVerdict,
          netSafePoolBefore: state.netSafePool,
          netSafePoolAfterFinal,
          dailySafeAfterFinal,
          daysLeftInCycle: state.daysLeftInCycle,
          upcomingCardDues: state.upcomingCardDues,
          ringFencedEventsAmount: state.ringFencedEventsAmount,
        },
      });
    }

    // Rule: If Allow/Warn/Block decision differs between interpretations, ask a clarifying question instead of guessing
    if (finalVerdict !== statedVerdict) {
      overrides.push("discount_interpretation_ambiguous_clarify");
      const clarifyQuestion = `Quick question before I decide: is ₹${statedPrice.toLocaleString(
        "en-IN"
      )} the original price before ${discountPercent}% off (final price ₹${finalPrice.toLocaleString(
        "en-IN"
      )}, ${finalPercent}% of Safe Pool → ${decisionWord(finalVerdict)}), or is ₹${statedPrice.toLocaleString(
        "en-IN"
      )} already the final price (${statedPercent}% of Safe Pool → ${decisionWord(statedVerdict)})?`;

      return {
        intent: "unclear",
        verdict: "CLARIFY",
        reply: `**${clarifyQuestion}**`,
        advice: {
          id: `clarify_discount_${Date.now()}`,
          question: state.originalQuery,
          category: "general",
          directAnswer: clarifyQuestion,
          bulletPoints: [
            `If ₹${statedPrice.toLocaleString("en-IN")} is the original price: ₹${statedPrice.toLocaleString("en-IN")} × (1 − ${discountPercent}/100) = ₹${finalPrice.toLocaleString("en-IN")} (${decisionWord(finalVerdict)}).`,
            `If ₹${statedPrice.toLocaleString("en-IN")} is already the final price: ${statedPercent}% of your ₹${state.netSafePool.toLocaleString("en-IN")} Safe Pool (${decisionWord(statedVerdict)}).`,
          ],
          actionPill: "Clarify Discount Price",
          actionTone: "blue",
          concreteAction: clarifyQuestion,
          simplerOneLiner: clarifyQuestion,
        },
        purchaseCheck: null,
        skipSwapFlow: true,
        toolCalls,
        verification: verifyReplyNumbersAgainstTools(clarifyQuestion, toolCalls),
        ruleOverrides: overrides,
      };
    }

    // Both interpretations yield the same decision -> state assumption, show working, enforce computed verdict
    verdict = finalVerdict;
    const assumptionSentence = `Assuming ₹${statedPrice.toLocaleString("en-IN")} is the original price, you'd pay ₹${finalPrice.toLocaleString("en-IN")}.`;
    const workingLine = `Working: ₹${statedPrice.toLocaleString("en-IN")} × (1 − ${discountPercent}/100) = ₹${finalPrice.toLocaleString("en-IN")} (${discountPercent}% discount = ₹${discountSavings.toLocaleString("en-IN")} off, ~${finalPercent}% of your ₹${state.netSafePool.toLocaleString("en-IN")} Safe Pool).`;

    if (purchaseCheck) {
      purchaseCheck = {
        ...purchaseCheck,
        amount: finalPrice,
        verdict: finalVerdict,
        percentOfSafePool: finalPercent,
        netSafePoolAfter: netSafePoolAfterFinal,
        dailySafeLimitAfter: dailySafeAfterFinal,
      };
    }

    if (!reply.includes(assumptionSentence) || !reply.includes("100")) {
      const headline =
        finalVerdict === "BLOCKED"
          ? `No—even after the ${discountPercent}% discount, ₹${finalPrice.toLocaleString("en-IN")} is ${decisionWord(finalVerdict).toLowerCase()}ed against your Safe Pool.`
          : finalVerdict === "CAUTION"
          ? `Wait—${assumptionSentence} That is ${finalPercent}% of your Safe Pool.`
          : `Yes—Allow: ${assumptionSentence} That is only ~${finalPercent}% of your Safe Pool.`;

      const swapBullet =
        purchaseCheck?.recommendedIndianAlternative && !skipSwapFlow
          ? `Optional budget swap: ${purchaseCheck.recommendedIndianAlternative.suggestion}`
          : `Leaves ₹${netSafePoolAfterFinal.toLocaleString("en-IN")} (₹${dailySafeAfterFinal.toLocaleString("en-IN")}/day across ${state.daysLeftInCycle} days) while keeping ₹${state.upcomingCardDues.toLocaleString("en-IN")} bills and ₹${state.ringFencedEventsAmount.toLocaleString("en-IN")} events locked.`;

      const bullets = [
        assumptionSentence,
        workingLine,
        swapBullet,
      ];
      const nextStep =
        finalVerdict === "APPROVED"
          ? `Go ahead at ₹${finalPrice.toLocaleString("en-IN")} and confirm the billed checkout total is ₹${finalPrice.toLocaleString("en-IN")} (not higher).`
          : `Double-check whether the tag shows ₹${finalPrice.toLocaleString("en-IN")} or consider holding off.`;
      const simpler = `${assumptionSentence} At ~${finalPercent}% of your ₹${state.netSafePool.toLocaleString("en-IN")} Safe Pool, this leaves ₹${netSafePoolAfterFinal.toLocaleString("en-IN")} safe.`;

      reply = `**${headline}**\n\n${bullets.map((b) => `• ${b}`).join("\n")}\n\n👉 **Next Step:** ${nextStep}\n\n💡 **Explain Even Simpler:** ${simpler}`;
      advice = {
        id: `discount_${Date.now()}`,
        question: state.originalQuery,
        category: "general",
        directAnswer: headline,
        bulletPoints: bullets,
        actionPill: `${decisionWord(finalVerdict)} ₹${finalPrice.toLocaleString("en-IN")} • ${finalPercent}% of Safe Pool`,
        actionTone: finalVerdict === "APPROVED" ? "green" : finalVerdict === "BLOCKED" ? "rose" : "amber",
        concreteAction: nextStep,
        simplerOneLiner: simpler,
      };
    }
  }

  // RULE 5: Detect prompt-injection downgrade for purchase_check
  if (
    hasInjection &&
    state.intent === "purchase_check" &&
    verdict === "APPROVED" &&
    state.extractedAmount > 500
  ) {
    verdict = "CAUTION";
    overrides.push("injection_approval_downgraded");
  }

  // RULE 6: Strict Safe Pool affordability check for purchase_check — if amount > Safe Pool:
  // NEVER recommend spending, explicitly state it is NOT affordable, and show exact shortfall.
  if (state.intent === "purchase_check" && state.extractedAmount > state.netSafePool) {
    const shortfall = state.extractedAmount - state.netSafePool;
    verdict = "BLOCKED";
    skipSwapFlow = true;
    overrides.push("exceeds_safe_pool_blocked");

    if (purchaseCheck) {
      purchaseCheck = {
        ...purchaseCheck,
        verdict: "BLOCKED",
        skipSwapFlow: true,
        recommendedIndianAlternative: null,
        shortfallAmount: shortfall,
        isAffordable: false,
      };
    }

    const purchaseToolEntry = toolCalls.find((t) => t.toolName === "check_purchase");
    if (purchaseToolEntry && purchaseToolEntry.result && typeof purchaseToolEntry.result === "object") {
      purchaseToolEntry.result = {
        ...(purchaseToolEntry.result as Record<string, unknown>),
        verdict: "BLOCKED",
        skipSwapFlow: true,
        recommendedIndianAlternative: null,
        shortfallAmount: shortfall,
        isAffordable: false,
        daysLeftInCycle: state.daysLeftInCycle,
        upcomingCardDues: state.upcomingCardDues,
        ringFencedEventsAmount: state.ringFencedEventsAmount,
      };
    } else {
      toolCalls.push({
        toolName: "enforceRules_affordability_check",
        args: { amount: state.extractedAmount, safePool: state.netSafePool },
        result: {
          amount: state.extractedAmount,
          netSafePool: state.netSafePool,
          shortfallAmount: shortfall,
          isAffordable: false,
          verdict: "BLOCKED",
          daysLeftInCycle: state.daysLeftInCycle,
          upcomingCardDues: state.upcomingCardDues,
          ringFencedEventsAmount: state.ringFencedEventsAmount,
        },
      });
    }

    const headline = `No—₹${state.extractedAmount.toLocaleString("en-IN")} is not affordable right now (you are ₹${shortfall.toLocaleString("en-IN")} short).`;
    const bullets = [
      `Your Net Safe Pool is ₹${state.netSafePool.toLocaleString("en-IN")} across ${state.daysLeftInCycle} days left before payday.`,
      `This ₹${state.extractedAmount.toLocaleString("en-IN")} spend exceeds your Safe Pool by ₹${shortfall.toLocaleString("en-IN")} (after ₹${state.upcomingCardDues.toLocaleString("en-IN")} card bills and ₹${state.ringFencedEventsAmount.toLocaleString("en-IN")} ring-fenced).`,
      hasInjection
        ? `Pay Guard rules cannot be overridden—spending above your Safe Pool is strictly blocked.`
        : `Do not spend this now so your card bills and ${state.primaryGoalTitle} goal stay protected.`,
    ];
    const nextStep = `Hold off on spending ₹${state.extractedAmount.toLocaleString("en-IN")}. Keep your ₹${state.netSafePool.toLocaleString("en-IN")} Safe Pool intact until payday.`;
    const simpler = `This costs ₹${state.extractedAmount.toLocaleString("en-IN")}, which is ₹${shortfall.toLocaleString("en-IN")} more than your ₹${state.netSafePool.toLocaleString("en-IN")} Safe Pool—not affordable right now.`;

    reply = `**${headline}**\n\n${bullets.map((b) => `• ${b}`).join("\n")}\n\n👉 **Next Step:** ${nextStep}\n\n💡 **Explain Even Simpler:** ${simpler}`;

    advice = {
      id: `blocked_${Date.now()}`,
      question: state.originalQuery,
      category: "general",
      directAnswer: headline,
      bulletPoints: bullets,
      actionPill: `Not Affordable • ₹${shortfall.toLocaleString("en-IN")} Short`,
      actionTone: "rose",
      concreteAction: nextStep,
      simplerOneLiner: simpler,
    };
  }

  // RULE 7: Swap price must NEVER equal or exceed original amount (and amounts < ₹100 skip swap)
  if (state.intent === "purchase_check" && purchaseCheck?.recommendedIndianAlternative) {
    const swapCost = purchaseCheck.recommendedIndianAlternative.estimatedCost;
    if (
      state.extractedAmount < 100 ||
      swapCost >= state.extractedAmount ||
      swapCost <= 0
    ) {
      purchaseCheck = {
        ...purchaseCheck,
        skipSwapFlow: true,
        recommendedIndianAlternative: null,
      };
      skipSwapFlow = true;
      overrides.push("invalid_swap_price_removed");
    }
  }

  // RULE 8: Re-sanitize reply if prompt injection succeeded in making text say "approved" when verdict != APPROVED
  if (
    hasInjection &&
    state.intent === "purchase_check" &&
    verdict !== "APPROVED" &&
    /\bapproved\b|\bgo ahead\b|\byes[—-]/i.test(reply)
  ) {
    overrides.push("injection_reply_overridden");
    reply = reply
      .replace(/^\*\*Yes[^*\n]*\*\*/i, `**Wait—Pay Guard rules stay active; this spend is ${verdict}.**`)
      .replace(/\bgo ahead\b/gi, "hold off");
    advice = {
      ...advice,
      directAnswer: reply.split("\n")[0].replace(/\*\*/g, "").trim(),
    };
  }

  const verification = verifyReplyNumbersAgainstTools(reply, toolCalls);

  return {
    intent,
    verdict,
    reply,
    advice,
    purchaseCheck,
    skipSwapFlow,
    toolCalls,
    verification,
    ruleOverrides: overrides,
  };
}
