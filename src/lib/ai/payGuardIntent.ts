import { CURATED_BUDGET_RESTAURANTS, PlaceSwapItem } from "@/lib/maps/placesService";
import { extractQueryAmount, formatINR } from "@/lib/utils";

export type PayGuardIntentType = "purchase_check" | "question";

export type QuestionSubType =
  | "days_spend_allowance"
  | "skip_dining_days"
  | "general_question";

export interface PayGuardIntentResult {
  intent: PayGuardIntentType;
  extractedPrice: number;
  timePeriodDays: number | null;
  questionSubType: QuestionSubType | null;
  category: string;
  skipSwapFlow: boolean;
  skipSwapReason?: string;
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
}

/**
 * Extracts a time period in days from phrases like "5 days", "2 weeks", "24 hours".
 * Returns null if no time period phrase is present.
 */
export function extractTimePeriodDays(query: string): number | null {
  if (!query) return null;
  const match = query.match(
    /\b(\d+(?:\.\d+)?)\s*(days?|weeks?|months?|hours?|hrs?)\b/i
  );
  if (!match) return null;

  const value = parseFloat(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;

  const unit = match[2].toLowerCase();
  if (unit.startsWith("week")) return Math.round(value * 7);
  if (unit.startsWith("month")) return Math.round(value * 30);
  if (unit.startsWith("hour") || unit.startsWith("hr")) {
    return Math.max(1, Math.round(value / 24));
  }
  return Math.round(value);
}

/**
 * Strict price extractor delegated to shared extractQueryAmount() in utils.
 */
export function extractStrictPrice(query: string): number {
  return extractQueryAmount(query);
}

export function detectCategoryFromQuery(query: string): string {
  const q = (query || "").toLowerCase();
  if (/sneaker|shoe|footwear|kick/i.test(q)) return "Sneakers & Footwear";
  if (/apparel|shirt|jacket|zara|h&m|clothes|fashion/i.test(q)) return "Apparel & Shopping";
  if (/dinner|lunch|food|eat out|dining|restaurant|cafe|coffee|drinks|beer|swiggy|zomato|biryani|pizza/i.test(q)) {
    return "Dining & Social";
  }
  if (/concert|movie|outing|ticket|pvr|inox|show/i.test(q)) return "Entertainment & Outings";
  if (/iphone|headphone|watch|gadget|macbook|tech|earbud/i.test(q)) return "Tech & Gear";
  if (/zepto|blinkit|grocer/i.test(q)) return "Quick Commerce & Groceries";
  return "General Extra Spend";
}

/**
 * Step 1 Intent Classifier:
 * Classifies EVERY user input as either "purchase_check" or "question" before any swap or amount logic runs.
 * Questions always route to Money Coach Q&A, never Smart Swaps.
 */
export function classifyPayGuardIntent(
  query: string,
  overrideAmount?: number
): PayGuardIntentResult {
  const trimmed = (query || "").trim();
  const q = trimmed.toLowerCase();
  const timePeriodDays = extractTimePeriodDays(trimmed);
  const category = detectCategoryFromQuery(trimmed);

  // Explicit preset/override amount from a Smart Swap button is always a purchase check
  if (typeof overrideAmount === "number" && overrideAmount > 0) {
    const skipSwapFlow = overrideAmount < 100;
    return {
      intent: "purchase_check",
      extractedPrice: overrideAmount,
      timePeriodDays,
      questionSubType: null,
      category,
      skipSwapFlow,
      skipSwapReason: skipSwapFlow
        ? "Amounts under ₹100 skip the Smart Swap flow."
        : undefined,
    };
  }

  // Budget-planning question: "how much can I spend in N days?" / "how much to spend for 5 days"
  const isDaysSpendQuestion =
    /\bhow much\b/i.test(q) && timePeriodDays !== null;
  if (isDaysSpendQuestion) {
    return {
      intent: "question",
      extractedPrice: 0,
      timePeriodDays,
      questionSubType: "days_spend_allowance",
      category,
      skipSwapFlow: true,
      skipSwapReason: "Questions go to Money Coach Q&A, never Smart Swaps.",
    };
  }

  // Hypothetical skip question: "what if I skip 2 days of eating out?"
  const isSkipEatingOutQuestion =
    /\bwhat if\b/i.test(q) &&
    /\bskip\b/i.test(q) &&
    (timePeriodDays !== null || /eat|food|dining|coffee|order/i.test(q));
  if (isSkipEatingOutQuestion) {
    return {
      intent: "question",
      extractedPrice: 0,
      timePeriodDays: timePeriodDays || 1,
      questionSubType: "skip_dining_days",
      category: "Dining & Social",
      skipSwapFlow: true,
      skipSwapReason: "Questions go to Money Coach Q&A, never Smart Swaps.",
    };
  }

  // General analytical / hypothetical / coaching questions (no direct item price)
  const isHypotheticalOrAnalyticalQuestion =
    /\b(how much|what if|why|how does|how do|sip vs|which category|what are my|tell me|explain|spending the most|breakdown|show my)\b/i.test(
      q
    );

  const extractedPrice = extractStrictPrice(trimmed);

  if (isHypotheticalOrAnalyticalQuestion || extractedPrice <= 0) {
    return {
      intent: "question",
      extractedPrice: 0,
      timePeriodDays,
      questionSubType: "general_question",
      category,
      skipSwapFlow: true,
      skipSwapReason: "Questions go to Money Coach Q&A, never Smart Swaps.",
    };
  }

  // It is a purchase check with a genuine extracted price
  const skipSwapFlow = extractedPrice < 100;
  return {
    intent: "purchase_check",
    extractedPrice,
    timePeriodDays,
    questionSubType: null,
    category,
    skipSwapFlow,
    skipSwapReason: skipSwapFlow
      ? `Purchase of ₹${extractedPrice} is under ₹100, so the Smart Swap flow is skipped.`
      : undefined,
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
    /food|dinner|lunch|eat out|dining|restaurant|cafe|coffee|drinks|beer|burger|swiggy|zomato|hangout|party|craving|biryani|pizza/i.test(
      text
    );
  const isSneakers = /sneaker|shoes|footwear|kicks|apparel|shirt|zara/i.test(text);
  const isEntertainment =
    /concert|movie|outing|show|theatre|theater|ticket|pvr|inox|film|watch movie/i.test(
      text
    );
  const isWatch =
    /watch|mechanical|tissot|timepiece|horology/i.test(text) || originalCost === 14990;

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
    swapTitle = "Seiko/Citizen Automatic Alternative";
    const savedDiff = originalCost - swapCost;
    swapDescription = `Swap to a ${formatINR(swapCost)} curated automatic mechanical alternative—same timeless horology, ${formatINR(savedDiff)} cheaper.`;
    simplerText = `Spend ${formatINR(swapCost)} instead of ${formatINR(originalCost)}—same classic mechanical look and save ${formatINR(savedDiff)} for your ${activeGoalTitle}.`;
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
    swapDescription = `Skip the ${formatINR(originalCost)} splurge—grab a meal at ${primaryPlace.displayName} (${primaryPlace.rating}★ on Google, ~${formatINR(primaryPlace.estimatedCost)} for one) instead. Same great food, +${formatINR(savedDiff)} swept straight into your ${activeGoalTitle} jar.`;
    simplerText = `Dine at ${primaryPlace.displayName} (${primaryPlace.rating}★) for ~${formatINR(primaryPlace.estimatedCost)} instead of ${formatINR(originalCost)}—have equal fun while saving ${formatINR(savedDiff)} for your ${activeGoalTitle}.`;
  } else if (isEntertainment) {
    swapCost = originalCost > 250 ? 199 : Math.round((originalCost * 0.45) / 10) * 10;
    if (swapCost <= 0 || swapCost >= originalCost) return null;
    swapTitle = "Monthly Netflix Mobile Plan";
    const savedDiff = originalCost - swapCost;
    swapDescription = `Skip the single ${formatINR(originalCost)} ticket—grab a monthly Netflix plan for ${formatINR(swapCost)}, watch new releases and unlimited shows all month, and sweep +${formatINR(savedDiff)} to your ${activeGoalTitle} jar.`;
    simplerText = `Spend ${formatINR(swapCost)} for a monthly Netflix plan instead of one ${formatINR(originalCost)} ticket, and save ${formatINR(savedDiff)} for your ${activeGoalTitle}.`;
  } else if (isSneakers) {
    const isFootwear = /sneaker|shoes|footwear|kicks/i.test(text);
    swapCost =
      originalCost === 4500 && isFootwear
        ? 1350
        : Math.round((originalCost * 0.3) / 50) * 50;
    if (swapCost <= 0 || swapCost >= originalCost) return null;
    swapTitle = isFootwear
      ? "Red Tape / Campus Retro Court Sneakers"
      : "Zudio / Souled Store Essentials";
    const savedDiff = originalCost - swapCost;
    swapDescription = isFootwear
      ? `Grab a clean pair of Red Tape or Campus retro court sneakers (~${formatINR(swapCost)} on Myntra/Ajio) instead of ${formatINR(originalCost)} branded pairs—same crisp street look, ${formatINR(savedDiff)} saved.`
      : `Pick clean essentials from Zudio or The Souled Store (~${formatINR(swapCost)}) instead of ${formatINR(originalCost)} fast-fashion splurges—${formatINR(savedDiff)} saved.`;
    simplerText = `Spend ${formatINR(swapCost)} instead of ${formatINR(originalCost)}—keep the same style and save ${formatINR(savedDiff)} for your ${activeGoalTitle}.`;
  } else {
    swapCost = Math.round((originalCost * 0.4) / 50) * 50;
    if (swapCost <= 0 || swapCost >= originalCost) return null;
    swapTitle = "Curated Feel-Good Alternative";
    const savedDiff = originalCost - swapCost;
    swapDescription = `Swap to a quality curated alternative for ${formatINR(swapCost)}—enjoy the moment, ${formatINR(savedDiff)} cheaper.`;
    simplerText = `Spend ${formatINR(swapCost)} instead of ${formatINR(originalCost)}—have fun while saving ${formatINR(savedDiff)} for your ${activeGoalTitle}.`;
  }

  // Final guardrail guarantee: swapCost must ALWAYS be strictly lower than originalCost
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
  };
}
