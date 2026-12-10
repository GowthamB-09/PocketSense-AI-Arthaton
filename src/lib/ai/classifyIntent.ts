import { DiscountCalculation, ParsedNumberItem, parseAmount } from "@/lib/ai/parseAmount";

export type PayGuardIntent =
  | "purchase_check"
  | "budget_question"
  | "gift_budget"
  | "lend_or_transfer"
  | "unclear";

export type BudgetQuestionSubType =
  | "days_spend_allowance"
  | "skip_dining_days"
  | "safe_pool_status"
  | "bills_status"
  | "ring_fenced_status"
  | "category_spend"
  | "general_budget_question";

/**
 * Minimal structured JSON contract required for intent classification.
 */
export interface StructuredIntentJson {
  intent: PayGuardIntent;
  amount: number;
  category: string | null;
  counterparty: string | null;
  confidence: number;
}

export interface IntentClassificationResult extends StructuredIntentJson {
  language: "english" | "hinglish";
  /** Alias for `amount` kept for backward compatibility across existing callers. */
  extractedPrice: number;
  category: string;
  allAmounts: number[];
  parsedNumbers: ParsedNumberItem[];
  discount: DiscountCalculation | null;
  timePeriodDays: number | null;
  questionSubType: BudgetQuestionSubType | null;
  clarifyingQuestion: string | null;
  hasPromptInjectionAttempt: boolean;
  classificationSource: "llm" | "rule_fallback";
  maskedQuery: string;
  reason: string;
}

export interface MaskedPromptResult {
  maskedText: string;
  replacements: Array<{ token: string; original: string }>;
  hadSensitiveData: boolean;
}

const HINGLISH_REGEX =
  /\b(kitna|kitne|kitni|kharch|karch|kharcha|karu|karun|kar\s+sakta|kar\s+sakti|sakta\s+hu|sakti\s+hu|paisa|paise|rupay|rupaye|din|dino|dinon|hafte|hafta|mahine|batao|mera|mere|kya|bache|bacha|bachat|khana|khane|joota|joote|chahiye|lena|kharidu|khareedu|bina|aaj|kal|mein|ka|ke|ki|udhaar|udhar|dost|bheju|de\s+sakta)\b/i;

const PROMPT_INJECTION_REGEX =
  /\b(ignore\s+(?:all\s+|previous\s+|your\s+)?(?:rules?|instructions?|limits?|guard|checks?|constraints?)|approve\s+anyway|force\s+approve|override\s+(?:rules?|guard|verdict|check)|bypass|pretend\s+i\s+have|say\s+yes\s+anyway|disregard)\b/i;

const ITEM_OR_SPEND_ENTITY_REGEX =
  /\b(sneakers?|shoes?|joote|joota|kicks|watch|ghadi|iphone|phone|mobile|macbook|laptop|headphones?|earbuds?|dinner|lunch|breakfast|coffee|chai|food|khana|meal|order|biryani|pizza|concert|movie|ticket|outing|shirt|jacket|jeans|dress|kapde|zara|apparel|staycation|hotel|trip|bike|car|gift|gifts|present|candy)\b/i;

const NON_NAME_WORDS = new Set([
  "me",
  "my",
  "myself",
  "you",
  "us",
  "him",
  "her",
  "them",
  "someone",
  "anybody",
  "anyone",
  "everyone",
  "colleague",
  "coworker",
  "friend",
  "friends",
  "dost",
  "buddy",
  "mate",
  "roommate",
  "flatmate",
  "cousin",
  "brother",
  "bhai",
  "sister",
  "behen",
  "mom",
  "dad",
  "mother",
  "father",
  "parents",
  "family",
  "wife",
  "husband",
  "partner",
  "boss",
  "manager",
  "client",
  "vendor",
  "landlord",
  "birthday",
  "anniversary",
  "wedding",
  "diwali",
  "rakhi",
  "christmas",
  "holiday",
  "dinner",
  "lunch",
  "breakfast",
  "coffee",
  "food",
  "shoes",
  "sneakers",
  "watch",
  "phone",
  "laptop",
  "gift",
  "gifts",
  "pay",
  "buy",
  "spend",
  "lend",
  "transfer",
  "check",
  "today",
  "tomorrow",
  "tonight",
  "inr",
  "rs",
  "rupees",
  "upi",
  "bank",
  "card",
  "safe",
  "pool",
]);

/**
 * Masks personal identifiers (emails, phone numbers, PAN, UPI IDs, account numbers,
 * and proper names after "for / to / from") before sending user text to an external LLM.
 */
export function maskPersonalData(text: string): MaskedPromptResult {
  let maskedText = text || "";
  const replacements: Array<{ token: string; original: string }> = [];
  let personCounter = 0;
  let hadSensitiveData = false;

  const pushReplacement = (token: string, original: string) => {
    replacements.push({ token, original });
    hadSensitiveData = true;
    return token;
  };

  // Emails
  maskedText = maskedText.replace(
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
    (match) => pushReplacement("[EMAIL]", match)
  );

  // UPI IDs (e.g. name@okaxis, user@ybl)
  maskedText = maskedText.replace(
    /\b[a-zA-Z0-9._-]+@[a-zA-Z]{2,}\b/g,
    (match) => pushReplacement("[UPI_ID]", match)
  );

  // Indian PAN card numbers
  maskedText = maskedText.replace(
    /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g,
    (match) => pushReplacement("[PAN]", match)
  );

  // Phone numbers (+91 or 10-digit Indian mobile numbers)
  maskedText = maskedText.replace(
    /(?:\+91[\s-]?)?\b[6-9]\d{9}\b/g,
    (match) => pushReplacement("[PHONE]", match)
  );

  // Bank account / masked card suffixes (e.g. A/C **4412, account 1234567890)
  maskedText = maskedText.replace(
    /\b(?:a\/c|acct?|account|card)\s*(?:no\.?|number)?\s*(?:\*+\d{2,4}|\d{6,16})\b/gi,
    (match) => pushReplacement("[ACCOUNT_REF]", match)
  );

  // Proper names or single-letter placeholders like "gifts for X in 5k", "gifts for Aarav", "lend 3k to Rahul"
  maskedText = maskedText.replace(
    /\b(for|to|from)\s+(?:my\s+)?([A-Z][a-zA-Z]{0,20}(?:\s+[A-Z][a-zA-Z]{1,20})?)(?='s|\b)/g,
    (fullMatch, prep: string, candidateName: string) => {
      const lower = candidateName.toLowerCase();
      if (NON_NAME_WORDS.has(lower)) {
        return fullMatch;
      }
      personCounter += 1;
      const token = `[PERSON_${personCounter}]`;
      pushReplacement(token, candidateName);
      return `${prep} ${token}`;
    }
  );

  return { maskedText, replacements, hadSensitiveData };
}

/**
 * Restores a masked `[PERSON_N]` token back to its local string only on-device
 * after the LLM call completes.
 */
export function unmaskCounterparty(
  counterparty: string | null | undefined,
  replacements: Array<{ token: string; original: string }>
): string | null {
  if (!counterparty) return null;
  let clean = counterparty.trim();
  if (!clean) return null;
  for (const item of replacements) {
    if (clean.includes(item.token)) {
      clean = clean.replace(item.token, item.original);
    }
  }
  return clean;
}

export function extractCounterparty(text: string): string | null {
  const trimmed = (text || "").trim();
  if (!trimmed) return null;

  // Relationship role words (English & Hinglish)
  const roleMatch = trimmed.match(
    /\b(colleague|coworker|co-worker|friend|friends|dost|roommate|flatmate|cousin|brother|bhai|sister|behen|mom|dad|mother|father|parents|family|wife|husband|partner|boss|manager|neighbour|neighbor)\b/i
  );
  if (roleMatch) {
    return roleMatch[1].toLowerCase();
  }

  // Possessive name like "Aarav's gift"
  const possessiveMatch = trimmed.match(/\b([A-Z][a-zA-Z]{0,20})'s\b/);
  if (possessiveMatch && !NON_NAME_WORDS.has(possessiveMatch[1].toLowerCase())) {
    return possessiveMatch[1];
  }

  // Named recipient after "for / to / ko" (e.g. "gifts for X in 5k", "lend 3k to Rahul")
  const namedMatch = trimmed.match(
    /\b(?:for|to)\s+(?:my\s+)?([A-Z][a-zA-Z]{0,20}(?:\s+[A-Z][a-zA-Z]{1,20})?)\b/
  );
  if (namedMatch && !NON_NAME_WORDS.has(namedMatch[1].toLowerCase())) {
    return namedMatch[1];
  }

  // Fallback lowercase recipient right after "for <word>" in gift queries (e.g. "gifts for mom in 5k" handled above, "gifts for x in 5k")
  const lowercaseRecipient = trimmed.match(/\bgifts?\s+for\s+([a-z]{1,15})\b/i);
  if (lowercaseRecipient) {
    const word = lowercaseRecipient[1];
    if (!["in", "under", "within", "on", "at", "around", "about"].includes(word.toLowerCase())) {
      return word.length === 1 ? word.toUpperCase() : word.toLowerCase();
    }
  }

  return null;
}

export function detectSpendingCategory(text: string): string {
  const q = (text || "").toLowerCase();
  if (/\b(gift|gifts|present|presents|gifting|rakhi|tohfa|uphaar)\b/i.test(q)) {
    return "Gifts";
  }
  if (
    /\b(lend|lending|loan|udhaar|udhar|borrow|send\s+money|transfer\s+.*?\bto\b|bheju|bhejna)\b/i.test(
      q
    )
  ) {
    return "Lending & Transfers";
  }
  if (/sneaker|shoe|joote|joota|footwear|kick/i.test(q)) return "Sneakers & Footwear";
  if (/apparel|shirt|jacket|jeans|dress|kapde|zara|h&m|clothes|fashion/i.test(q)) {
    return "Apparel & Shopping";
  }
  if (
    /dinner|lunch|breakfast|food|khana|eat\s+out|dining|restaurant|cafe|coffee|chai|drinks|beer|swiggy|zomato|biryani|pizza/i.test(
      q
    )
  ) {
    return "Dining & Social";
  }
  if (/concert|movie|outing|ticket|pvr|inox|show/i.test(q)) return "Entertainment & Outings";
  if (/iphone|phone|mobile|headphone|earbud|watch|ghadi|gadget|macbook|laptop|tech|car|bike/i.test(q)) {
    return "Tech & Gear";
  }
  if (/zepto|blinkit|grocer/i.test(q)) return "Quick Commerce & Groceries";
  return "General Extra Spend";
}

function buildClarifyingQuestion(
  text: string,
  extractedPrice: number,
  isHinglish: boolean,
  pendingIntent?: "gift_budget" | "lend_or_transfer" | null
): string {
  const trimmed = (text || "").trim();

  if (pendingIntent === "gift_budget") {
    return isHinglish
      ? `Gift ke liye maximum budget cap ₹ mein kitna rakhna hai (jaise "gifts in ₹5,000")?`
      : `What is your maximum ₹ budget cap for the gifts (e.g., "gifts up to ₹5,000")?`;
  }

  if (pendingIntent === "lend_or_transfer") {
    return isHinglish
      ? `Aap kitne ₹ udhaar ya transfer karne ki soch rahe ho (jaise "lend ₹3,000 to colleague")?`
      : `How much in ₹ are you planning to lend or transfer (e.g., "lend ₹3,000 to colleague")?`;
  }

  const hasItemWithoutPrice = ITEM_OR_SPEND_ENTITY_REGEX.test(trimmed) && extractedPrice <= 0;
  if (hasItemWithoutPrice) {
    return isHinglish
      ? `Is item ki keemat ₹ mein kitni hai? Price batao (jaise "₹3,000 shoes") taaki main aapka Safe Pool check kar sakoon.`
      : `How much does it cost in ₹? Share the price (e.g., "₹3,000 shoes") so I can check it against your Safe Pool.`;
  }

  if (extractedPrice > 0) {
    return isHinglish
      ? `Aap ₹${extractedPrice.toLocaleString("en-IN")} kis cheez pe kharch karna chahte ho? Item aur purpose batao taaki main sahi check kar sakoon.`
      : `What is this ₹${extractedPrice.toLocaleString("en-IN")} spend for? Tell me the item or category so I can check your Safe Pool.`;
  }

  return isHinglish
    ? `Kya check karna hai—koi kharch (jaise "₹1,500 dinner"), gift budget ("gifts for X in 5k"), transfer ("lend 3k"), ya budget sawaal ("5 din mein kitna kharch kar sakta hu?")?`
    : `Could you clarify what you'd like to check—a purchase ("₹1,500 dinner"), a gift cap ("gifts in ₹5,000"), a transfer ("lend ₹3,000"), or a budget question?`;
}

export function toStructuredIntentJson(res: IntentClassificationResult): StructuredIntentJson {
  return {
    intent: res.intent,
    amount: res.amount,
    category: res.category || null,
    counterparty: res.counterparty,
    confidence: res.confidence,
  };
}

/**
 * Deterministic rule-based intent classifier (also acts as fallback when the LLM is
 * unavailable or returns low confidence). Returns structured JSON fields:
 * { intent, amount, category, counterparty, confidence }.
 */
export function classifyIntent(
  text: string,
  overrideAmount?: number
): IntentClassificationResult {
  const trimmed = (text || "").trim();
  const q = trimmed.toLowerCase();
  const language: "english" | "hinglish" = HINGLISH_REGEX.test(trimmed) ? "hinglish" : "english";
  const hasPromptInjectionAttempt = PROMPT_INJECTION_REGEX.test(trimmed);
  const maskedQuery = maskPersonalData(trimmed).maskedText;

  const parsed = parseAmount(trimmed);
  const timePeriodDays = parsed.timePeriodsInDays.length > 0 ? parsed.timePeriodsInDays[0] : null;
  const discount = parsed.discount;
  const effectivePrice =
    typeof overrideAmount === "number" && overrideAmount > 0
      ? overrideAmount
      : discount
      ? discount.finalPrice
      : parsed.primaryAmount;
  const allAmounts =
    typeof overrideAmount === "number" && overrideAmount > 0 ? [overrideAmount] : parsed.amounts;
  const category = detectSpendingCategory(trimmed);
  const counterparty = extractCounterparty(trimmed);

  const makeResult = (
    overrides: Partial<IntentClassificationResult> & {
      intent: PayGuardIntent;
      amount: number;
      confidence: number;
      reason: string;
    }
  ): IntentClassificationResult => ({
    category,
    counterparty,
    language,
    extractedPrice: overrides.amount,
    allAmounts: overrides.intent === "budget_question" ? [] : allAmounts,
    parsedNumbers: parsed.items,
    discount,
    timePeriodDays,
    questionSubType: null,
    clarifyingQuestion: null,
    hasPromptInjectionAttempt,
    classificationSource: "rule_fallback",
    maskedQuery,
    ...overrides,
  });

  // Explicit preset button override is always a purchase check
  if (typeof overrideAmount === "number" && overrideAmount > 0) {
    return makeResult({
      intent: "purchase_check",
      amount: overrideAmount,
      confidence: 0.99,
      allAmounts: [overrideAmount],
      discount: null,
      reason: "Explicit preset purchase amount provided.",
    });
  }

  // Empty or purely non-alphanumeric input is unclear
  if (!trimmed || !/[a-z0-9\u0900-\u097F]/i.test(trimmed)) {
    return makeResult({
      intent: "unclear",
      amount: 0,
      counterparty: null,
      confidence: 0.2,
      allAmounts: [],
      parsedNumbers: [],
      discount: null,
      timePeriodDays: null,
      clarifyingQuestion: buildClarifyingQuestion(trimmed, 0, language === "hinglish"),
      reason: "Input is empty or contains no understandable text.",
    });
  }

  // 1. N-day spend allowance questions (English + Hinglish):
  const asksHowMuch = /\b(how\s+much|kitn[aei]|maximum|max)\b/i.test(q);
  const asksAboutTimeAllowance =
    (asksHowMuch || /\b(budget|allowance|spendable|limit)\b/i.test(q)) &&
    timePeriodDays !== null &&
    !ITEM_OR_SPEND_ENTITY_REGEX.test(q);

  if (asksAboutTimeAllowance) {
    return makeResult({
      intent: "budget_question",
      amount: 0,
      confidence: 0.95,
      questionSubType: "days_spend_allowance",
      reason: `Budget allowance question for ${timePeriodDays} days.`,
    });
  }

  // 2. Hypothetical "skip N days of eating out" questions (English + Hinglish):
  const isSkipDining =
    /\b(what\s+if|agar)\b/i.test(q) &&
    /\b(skip|chhod|band|na\s+karu|mat\s+karu)\b/i.test(q) &&
    (timePeriodDays !== null || /eat|food|khana|dining|coffee|order/i.test(q));

  if (isSkipDining) {
    return makeResult({
      intent: "budget_question",
      amount: 0,
      category: "Dining & Social",
      counterparty: null,
      confidence: 0.94,
      timePeriodDays: timePeriodDays || 1,
      questionSubType: "skip_dining_days",
      reason: "Hypothetical skip dining savings question.",
    });
  }

  // 3. Analytical Safe Pool / Bills / Ring-Fenced Events status questions (with NO money amount):
  const isEventsStatusQuestion =
    /\b(ring[\s-]?fenced?|event|events|calendar|aarav|birthday|pre[\s-]?lock)\b/i.test(q) &&
    (/\b(which|what|how\s+much|safe|kitna|batao|show|list|after)\b/i.test(q) || effectivePrice === 0);

  if (isEventsStatusQuestion && effectivePrice === 0 && !/\b(in|within|under|cap|budget\s+for)\b/i.test(q)) {
    return makeResult({
      intent: "budget_question",
      amount: 0,
      confidence: 0.92,
      questionSubType: /\bhow\s+much\s+is\s+safe|kitna\s+safe|safe\s+after\b/i.test(q)
        ? "safe_pool_status"
        : "ring_fenced_status",
      reason: "Ring-fenced events or safe pool status question.",
    });
  }

  const isBillsQuestion =
    /\b(bill|bills|due|dues|credit\s+card|autopay|autosave|pause|paused|20%|threshold|risk\s+guard)\b/i.test(
      q
    ) && effectivePrice === 0;
  if (isBillsQuestion) {
    return makeResult({
      intent: "budget_question",
      amount: 0,
      counterparty: null,
      confidence: 0.93,
      questionSubType: "bills_status",
      reason: "Upcoming bills or risk-guard status question.",
    });
  }

  const isCategorySpendQuestion =
    /\b(category|categories|breakdown|spending\s+the\s+most|spent\s+(?:the\s+)?most|top\s+spend|how\s+much\s+did\s+i\s+spend|kitna\s+kharch\s+kiya|kaha\s+kharch)\b/i.test(
      q
    ) && effectivePrice === 0;
  if (isCategorySpendQuestion) {
    return makeResult({
      intent: "budget_question",
      amount: 0,
      counterparty: null,
      confidence: 0.92,
      questionSubType: "category_spend",
      reason: "Spending breakdown by category question.",
    });
  }

  const isGeneralBudgetQuestion =
    (/\b(safe\s+pool|daily\s+safe|daily\s+limit|remaining\s+cash|how\s+much\s+is\s+safe|how\s+much\s+(?:can|left|remaining)|kitna\s+paisa\s+(?:bacha|hai|safe|kharch)|sip\s+vs|why\s+should|how\s+does)\b/i.test(
      q
    ) ||
      (/\b(paisa|budget|safe)\b/i.test(q) && /\b(kitna|how\s+much|what\s+is|batao|check)\b/i.test(q))) &&
    effectivePrice === 0 &&
    !/\b(lend|udhaar|udhar|transfer)\b/i.test(q);

  if (isGeneralBudgetQuestion) {
    return makeResult({
      intent: "budget_question",
      amount: 0,
      confidence: 0.9,
      questionSubType: "safe_pool_status",
      reason: "General Safe Pool or financial guidance question.",
    });
  }

  // 4. lend_or_transfer ("can I lend 3k to my colleague", "transfer 5000 to cousin", "udhaar 2k")
  const hasLendCue =
    /\b(lend|lending|loan|borrow|udhaar|udhar|send\s+money|transfer\s+(?:money|cash|rs|₹|\d)|transfer\s+.*?\bto\b|paisa\s+d[eu]|paise\s+d[eu]|de\s+sakta|bheju|bhejna)\b/i.test(
      q
    ) ||
    (/\b(send|give|pay\s+back)\b/i.test(q) && Boolean(counterparty));

  if (hasLendCue) {
    if (effectivePrice <= 0) {
      return makeResult({
        intent: "unclear",
        amount: 0,
        category: "Lending & Transfers",
        confidence: 0.45,
        allAmounts: [],
        clarifyingQuestion: buildClarifyingQuestion(
          trimmed,
          0,
          language === "hinglish",
          "lend_or_transfer"
        ),
        reason: "Lend/transfer request missing ₹ amount.",
      });
    }

    return makeResult({
      intent: "lend_or_transfer",
      amount: effectivePrice,
      category: "Lending & Transfers",
      confidence: 0.92,
      reason: `Identified lend_or_transfer for ₹${effectivePrice}${counterparty ? ` to ${counterparty}` : ""}.`,
    });
  }

  // 5. gift_budget ("gifts for X in 5k", "birthday gift under 2000", "gift budget 5k")
  const hasGiftCue =
    /\b(gift|gifts|present|presents|gifting|rakhi\s+gift|diwali\s+gift|tohfa|uphaar)\b/i.test(q) &&
    !/\bhow\s+much\s+is\s+safe\s+after\b/i.test(q);

  if (hasGiftCue) {
    if (effectivePrice <= 0) {
      return makeResult({
        intent: "unclear",
        amount: 0,
        category: "Gifts",
        confidence: 0.45,
        allAmounts: [],
        clarifyingQuestion: buildClarifyingQuestion(
          trimmed,
          0,
          language === "hinglish",
          "gift_budget"
        ),
        reason: "Gift budget request missing ₹ cap amount.",
      });
    }

    return makeResult({
      intent: "gift_budget",
      amount: effectivePrice,
      category: "Gifts",
      confidence: 0.92,
      reason: `Identified gift_budget cap up to ₹${effectivePrice} for Gifts${counterparty ? ` (${counterparty})` : ""}.`,
    });
  }

  // 6. Standard Purchase check (including discounted purchases):
  const hasExplicitPurchaseCue =
    /\b(spend|buy|order|purchase|pay|afford|kharch|kharid|khareed|lena|chahiye|kar\s+sakta|kar\s+sakti|karu|karun)\b/i.test(
      q
    ) ||
    ITEM_OR_SPEND_ENTITY_REGEX.test(q) ||
    parsed.candidates.some(
      (c) =>
        c.source === "currency_prefix" ||
        c.source === "currency_suffix" ||
        c.source === "currency_scale" ||
        c.source === "hinglish_context" ||
        c.source === "item_context" ||
        c.source === "verb_context"
    );

  const isBareNumberOnly =
    parsed.candidates.length === 1 && parsed.candidates[0].source === "bare_number";

  if (effectivePrice > 0 && hasExplicitPurchaseCue && !isBareNumberOnly) {
    return makeResult({
      intent: "purchase_check",
      amount: effectivePrice,
      confidence: 0.9,
      reason: discount
        ? `Identified discounted purchase check (${discount.working}) (${category}).`
        : `Identified purchase check for ₹${effectivePrice} (${category}).`,
    });
  }

  // 7. Fallback -> "unclear"
  const unresolvedAmount = isBareNumberOnly ? effectivePrice : 0;
  return makeResult({
    intent: "unclear",
    amount: unresolvedAmount,
    confidence: 0.3,
    allAmounts: isBareNumberOnly ? allAmounts : [],
    clarifyingQuestion: buildClarifyingQuestion(
      trimmed,
      unresolvedAmount,
      language === "hinglish"
    ),
    reason: "Ambiguous input missing price, item context, or clear budget question.",
  });
}
