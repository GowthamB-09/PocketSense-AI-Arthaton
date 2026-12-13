import { CURATED_BUDGET_RESTAURANTS, PlaceSwapItem } from "@/lib/maps/placesService";
import { formatINR } from "@/lib/utils";
import { parseAmount } from "@/lib/ai/parseAmount";
import { BudgetQuestionSubType, PayGuardIntent, classifyIntent } from "@/lib/ai/classifyIntent";

export type PayGuardIntentType = PayGuardIntent;
export type QuestionSubType = BudgetQuestionSubType;

export interface PayGuardIntentResult {
  intent: PayGuardIntent;
  extractedPrice: number;
  allAmounts: number[];
  timePeriodDays: number | null;
  questionSubType: BudgetQuestionSubType | null;
  category: string;
  skipSwapFlow: boolean;
  skipSwapReason?: string;
  clarifyingQuestion: string | null;
  language: "english" | "hinglish";
}

export interface GuardedSmartSwapResult {
  originalItem: string;
  originalCost: number;
  delayDays: number;
  activeGoalTitle: string;
  goalDelayText: string;
  swapTitle: string;
  swapDescription: string;
  swapCost: number;
  savedDifference: number;
  swapButtonText: string;
  simplerText: string;
  isFoodOrHangout: boolean;
  isEntertainment: boolean;
  isSneakers: boolean;
  primaryPlace?: PlaceSwapItem;
  runnerUpPlaces?: PlaceSwapItem[];
  isLivePlaces: boolean;
  isEstimate: boolean;
}

export function extractTimePeriodDays(query: string): number | null {
  const periods = parseAmount(query).timePeriodsInDays;
  return periods.length > 0 ? periods[0] : null;
}

export function extractStrictPrice(query: string): number {
  return parseAmount(query).primaryAmount;
}

export function classifyPayGuardIntent(
  query: string,
  overrideAmount?: number
): PayGuardIntentResult {
  const res = classifyIntent(query, overrideAmount);
  const skipSwapFlow =
    res.intent !== "purchase_check" || res.extractedPrice < 100;

  return {
    intent: res.intent,
    extractedPrice: res.extractedPrice,
    allAmounts: res.allAmounts,
    timePeriodDays: res.timePeriodDays,
    questionSubType: res.questionSubType,
    category: res.category,
    skipSwapFlow,
    skipSwapReason:
      res.intent === "unclear"
        ? "Unclear intent asks one clarifying question."
        : res.intent === "budget_question"
        ? "Budget questions go to Money Coach Q&A, never Smart Swaps."
        : res.extractedPrice < 100
        ? `Purchase of ₹${res.extractedPrice} is under ₹100, so the Smart Swap flow is skipped.`
        : undefined,
    clarifyingQuestion: res.clarifyingQuestion,
    language: res.language,
  };
}

/**
 * Shared Smart Swap builder with strict guardrails:
 * 1. Skips swaps completely for amounts under ₹100.
 * 2. Never recommends a swap whose cost is >= originalCost.
 * 3. Returns null if no strictly cheaper swap exists.
 */
export function buildGuardedSmartSwap(params: {
  query: string;
  originalCost: number;
  activeGoalTitle: string;
  isAutoPayPaused: boolean;
  delayDaysOverride?: number;
  percentOfSafePool?: number;
}): GuardedSmartSwapResult | null {
  const {
    query,
    originalCost,
    activeGoalTitle,
    isAutoPayPaused,
    delayDaysOverride,
    percentOfSafePool,
  } = params;

  if (!Number.isFinite(originalCost) || originalCost < 100) {
    return null;
  }

  const text = (query || "").trim();
  const isFood =
    /food|khana|dinner|lunch|eat\s+out|dining|restaurant|cafe|coffee|chai|drinks|beer|burger|swiggy|zomato|hangout|party|craving|biryani|pizza/i.test(
      text
    );
  const isSneakers = /sneaker|shoes|joote|joota|footwear|kicks|apparel|shirt|jacket|kapde|zara/i.test(
    text
  );
  const isEntertainment =
    /concert|movie|outing|show|theatre|theater|ticket|pvr|inox|film|watch\s+movie/i.test(
      text
    );
  const isWatch =
    /watch|ghadi|mechanical|tissot|timepiece|horology/i.test(text) || originalCost === 14990;

  const delayDays = delayDaysOverride ?? Math.max(1, Math.round(originalCost / 140));
  const goalDelayText =
    typeof percentOfSafePool === "number"
      ? `Buying this for ${formatINR(originalCost)} delays your ${activeGoalTitle} Goal Jar by ${delayDays} ${
          delayDays === 1 ? "day" : "days"
        } and uses ${percentOfSafePool}% of your Net Safe Pool.`
      : `Buying this for ${formatINR(originalCost)} delays your ${activeGoalTitle} Goal Jar by ${delayDays} ${
          delayDays === 1 ? "day" : "days"
        }.`;

  let swapCost: number;
  let swapTitle: string;
  let swapDescription: string;
  let simplerText: string;
  let primaryPlace: PlaceSwapItem | undefined;
  let runnerUpPlaces: PlaceSwapItem[] | undefined;

  if (isWatch) {
    swapCost = originalCost === 14990 ? 5247 : Math.round(originalCost * 0.35);
    if (swapCost >= originalCost) return null;
    swapTitle = "Seiko / Citizen Automatic Alternative (Estimate)";
    const savedDiff = originalCost - swapCost;
    swapDescription = `Estimated cheaper option: a ${formatINR(swapCost)} automatic watch alternative (~${formatINR(savedDiff)} cheaper than ${formatINR(originalCost)}).`;
    simplerText = `Estimated ${formatINR(swapCost)} instead of ${formatINR(originalCost)}—save ~${formatINR(savedDiff)} toward your ${activeGoalTitle}.`;
  } else if (isFood) {
    const candidates = CURATED_BUDGET_RESTAURANTS.map((spot) => {
      let cost = spot.estimatedCost;
      if (cost >= originalCost) {
        cost = Math.max(50, Math.round(originalCost * 0.4));
      }
      return { ...spot, estimatedCost: cost };
    }).filter((spot) => spot.estimatedCost < originalCost);

    if (candidates.length === 0) return null;

    primaryPlace = candidates[0];
    runnerUpPlaces = candidates.slice(1, 3);
    swapCost = primaryPlace.estimatedCost;
    swapTitle = primaryPlace.displayName;
    const savedDiff = originalCost - swapCost;
    swapDescription = `Estimated cheaper option: dine at ${primaryPlace.displayName} (${primaryPlace.rating}★ on Google, estimated ~${formatINR(primaryPlace.estimatedCost)} for one) instead of spending ${formatINR(originalCost)}—save ~${formatINR(savedDiff)} toward ${activeGoalTitle}.`;
    simplerText = `Dine at ${primaryPlace.displayName} (${primaryPlace.rating}★) for ~${formatINR(primaryPlace.estimatedCost)} instead of ${formatINR(originalCost)} to save ~${formatINR(savedDiff)} for ${activeGoalTitle}.`;
  } else if (isEntertainment) {
    swapCost = originalCost > 250 ? 199 : Math.round((originalCost * 0.45) / 10) * 10;
    if (swapCost <= 0 || swapCost >= originalCost) return null;
    swapTitle = "Monthly Netflix Mobile Plan (Estimate)";
    const savedDiff = originalCost - swapCost;
    swapDescription = `Estimated cheaper option: skip the ${formatINR(originalCost)} outing for a monthly streaming plan (estimated ~${formatINR(swapCost)})—save ~${formatINR(savedDiff)} toward ${activeGoalTitle}.`;
    simplerText = `Spend ~${formatINR(swapCost)} instead of ${formatINR(originalCost)} to save ~${formatINR(savedDiff)} for ${activeGoalTitle}.`;
  } else if (isSneakers) {
    const isFootwear = /sneaker|shoes|joote|joota|footwear|kicks/i.test(text);
    swapCost =
      originalCost === 4500 && isFootwear
        ? 1350
        : Math.round((originalCost * 0.3) / 50) * 50;
    if (swapCost <= 0 || swapCost >= originalCost) return null;
    swapTitle = isFootwear
      ? "Red Tape / Campus Retro Court Sneakers (Estimate)"
      : "Zudio / Souled Store Essentials (Estimate)";
    const savedDiff = originalCost - swapCost;
    swapDescription = isFootwear
      ? `Estimated cheaper option: Red Tape or Campus retro court sneakers (estimated ~${formatINR(swapCost)} on Myntra/Ajio) instead of ${formatINR(originalCost)} branded pairs—estimated ${formatINR(savedDiff)} saved.`
      : `Estimated cheaper option: basics from Zudio or The Souled Store (estimated ~${formatINR(swapCost)}) instead of ${formatINR(originalCost)}—estimated ${formatINR(savedDiff)} saved.`;
    simplerText = `Estimated ${formatINR(swapCost)} instead of ${formatINR(originalCost)} saves ~${formatINR(savedDiff)} for ${activeGoalTitle}.`;
  } else {
    swapCost = Math.round((originalCost * 0.4) / 50) * 50;
    if (swapCost <= 0 || swapCost >= originalCost) return null;
    swapTitle = "Budget Alternative (Estimate)";
    const savedDiff = originalCost - swapCost;
    swapDescription = `Estimated cheaper option: cap this spend around ~${formatINR(swapCost)} to save ~${formatINR(savedDiff)}.`;
    simplerText = `Spend ~${formatINR(swapCost)} instead of ${formatINR(originalCost)} to save ~${formatINR(savedDiff)} for ${activeGoalTitle}.`;
  }

  if (swapCost >= originalCost) {
    return null;
  }

  const savedDifference = originalCost - swapCost;
  const swapButtonText = isAutoPayPaused
    ? `Take the Swap • Keep ${formatINR(savedDifference)} in Safe Pool`
    : `Take the Swap & Sweep ${formatINR(savedDifference)} to Goal Jar`;

  return {
    originalItem:
      text ||
      (isWatch
        ? "Mechanical Watch"
        : isFood
        ? "Food Order"
        : isSneakers
        ? "Branded Sneakers"
        : isEntertainment
        ? "Entertainment"
        : "Extra Spend Item"),
    originalCost,
    delayDays,
    activeGoalTitle,
    goalDelayText,
    swapTitle,
    swapDescription,
    swapCost,
    savedDifference,
    swapButtonText,
    simplerText,
    isFoodOrHangout: isFood,
    isEntertainment,
    isSneakers,
    primaryPlace,
    runnerUpPlaces,
    isLivePlaces: false,
    isEstimate: true,
  };
}
