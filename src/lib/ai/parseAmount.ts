export type NumberRole =
  | "price"
  | "percent"
  | "time_period"
  | "quantity"
  | "budget_cap"
  | "unknown";

export interface ParsedNumberItem {
  value: number;
  role: NumberRole;
  rawText: string;
  index: number;
}

export interface DiscountCalculation {
  statedPrice: number;
  discountPercent: number;
  discountSavings: number;
  finalPrice: number;
  working: string;
}

export interface AmountCandidate {
  amount: number;
  rawText: string;
  source:
    | "currency_scale"
    | "currency_prefix"
    | "currency_suffix"
    | "verb_context"
    | "item_context"
    | "hinglish_context"
    | "bare_number";
  index: number;
  role: NumberRole;
}

export interface ParsedAmountResult {
  amounts: number[];
  candidates: AmountCandidate[];
  items: ParsedNumberItem[];
  primaryAmount: number;
  timePeriodsInDays: number[];
  discount: DiscountCalculation | null;
}

const TIME_UNIT_PATTERN =
  "(?:days?|weeks?|months?|years?|hours?|hrs?|minutes?|mins?|din(?:o|on)?|hafte|hafta|hafto|mahin[aeo]?|saal|ghant[ae])";

const ITEM_WORDS_PATTERN =
  "(?:sneakers?|shoes?|joote|joota|kicks|watch|ghadi|iphone|phone|mobile|macbook|laptop|headphones?|earbuds?|dinner|lunch|breakfast|coffee|chai|food|khana|meal|order|biryani|pizza|concert|movie|ticket|outing|shirt|jacket|jeans|dress|kapde|zara|apparel|staycation|hotel|trip|bike|car|gift|gifts)";

const BUDGET_CAP_CUE_REGEX =
  /\b(gifts?\s+(?:budget|for\b.{0,20}\bin\b|under|within)|budget(?:\s+cap)?|cap\b|max(?:imum)?|up\s*to|within|under)\b/i;

function computeDiscount(statedPrice: number, discountPercent: number): DiscountCalculation {
  const discountSavings = Math.round(statedPrice * (discountPercent / 100));
  const finalPrice = Math.round(statedPrice * (1 - discountPercent / 100));
  const working = `₹${statedPrice.toLocaleString("en-IN")} × (1 − ${discountPercent}/100) = ₹${finalPrice.toLocaleString("en-IN")} (${discountPercent}% off = ₹${discountSavings.toLocaleString("en-IN")} saved)`;
  return {
    statedPrice,
    discountPercent,
    discountSavings,
    finalPrice,
    working,
  };
}

/**
 * Extracts percent tokens first: any number followed by "percent", "%", or "off"
 * (when not prefixed with an explicit currency symbol like "₹500 off").
 */
function findPercentSpans(text: string): {
  percentItems: ParsedNumberItem[];
  ranges: Array<[number, number]>;
} {
  const percentItems: ParsedNumberItem[] = [];
  const ranges: Array<[number, number]> = [];
  const percentRegex = /\b(\d+(?:\.\d+)?)\s*(%|percent\b|per\s*cent\b|pct\b|off\b)/gi;

  for (const match of text.matchAll(percentRegex)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;

    // If preceded immediately by a currency symbol (e.g. "₹500 off"), treat as flat money off rather than percent
    const prefixSlice = text.slice(Math.max(0, start - 6), start);
    if (/(?:₹|rs\.?|inr)\s*$/i.test(prefixSlice)) {
      continue;
    }

    const val = parseFloat(match[1]);
    if (!Number.isFinite(val) || val <= 0) continue;

    ranges.push([start, end]);
    percentItems.push({
      value: val,
      role: "percent",
      rawText: match[0].trim(),
      index: start,
    });
  }

  return { percentItems, ranges };
}

/**
 * Extracts all time-period spans (English & Hinglish: day/days/week/din/hafte/mahine/hours)
 * converted into days, returning both the day counts, role-tagged items, and character ranges.
 */
function findTimePeriodSpans(text: string): {
  timePeriodsInDays: number[];
  timeItems: ParsedNumberItem[];
  ranges: Array<[number, number]>;
} {
  const timePeriodsInDays: number[] = [];
  const timeItems: ParsedNumberItem[] = [];
  const ranges: Array<[number, number]> = [];
  const timeRegex = new RegExp(`\\b(\\d+(?:\\.\\d+)?)\\s*${TIME_UNIT_PATTERN}\\b`, "gi");

  for (const match of text.matchAll(timeRegex)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    ranges.push([start, end]);

    const val = parseFloat(match[1]);
    if (!Number.isFinite(val) || val <= 0) continue;

    timeItems.push({
      value: val,
      role: "time_period",
      rawText: match[0].trim(),
      index: start,
    });

    const full = match[0].toLowerCase();
    if (/week|haft/.test(full)) {
      timePeriodsInDays.push(Math.round(val * 7));
    } else if (/month|mahin/.test(full)) {
      timePeriodsInDays.push(Math.round(val * 30));
    } else if (/year|saal/.test(full)) {
      timePeriodsInDays.push(Math.round(val * 365));
    } else if (/hour|hr|ghant/.test(full)) {
      timePeriodsInDays.push(Math.max(1, Math.round(val / 24)));
    } else if (/min/.test(full)) {
      timePeriodsInDays.push(1);
    } else {
      timePeriodsInDays.push(Math.round(val));
    }
  }

  return { timePeriodsInDays, timeItems, ranges };
}

function inferMoneyRole(text: string, matchStart: number): "budget_cap" | "price" {
  const windowStart = Math.max(0, matchStart - 40);
  const windowEnd = Math.min(text.length, matchStart + 35);
  const localContext = text.slice(windowStart, windowEnd);

  if (BUDGET_CAP_CUE_REGEX.test(localContext)) {
    return "budget_cap";
  }
  return "price";
}

/**
 * Parses ALL numbers in text and assigns each a role:
 *   "price" | "percent" | "time_period" | "quantity" | "budget_cap" | "unknown".
 * Also calculates discounted final price when one price/cap and one percent discount exist.
 */
export function parseAmount(text: string): ParsedAmountResult {
  if (!text || typeof text !== "string") {
    return {
      amounts: [],
      candidates: [],
      items: [],
      primaryAmount: 0,
      timePeriodsInDays: [],
      discount: null,
    };
  }

  const { percentItems, ranges: percentRanges } = findPercentSpans(text);
  const { timePeriodsInDays, timeItems, ranges: timeRanges } = findTimePeriodSpans(text);

  const blockedRanges: Array<[number, number]> = [...percentRanges, ...timeRanges];
  // Block ISO dates ("2026-11-24"), clock times ("6:30"), and ordinals ("24th")
  for (const m of text.matchAll(/\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}:\d{2}\b|\b\d+(?:st|nd|rd|th)\b/gi)) {
    const start = m.index ?? 0;
    blockedRanges.push([start, start + m[0].length]);
  }

  const occupiedRanges: Array<[number, number]> = [...blockedRanges];
  const isOccupied = (start: number, end: number) =>
    occupiedRanges.some(([s, e]) => start < e && end > s);

  const items: ParsedNumberItem[] = [...percentItems, ...timeItems];
  const candidates: AmountCandidate[] = [];

  // Extract explicit quantities next (e.g. "2 shirts", "3 pairs", "500 ml", "2x")
  const quantityRegex =
    /\b(\d+)\s*(?:x\b|pairs?|pcs?\b|pieces?|items?|packs?|bottles?|tickets?|people|persons?|guests?|units?|kg\b|ml\b)|(?:\bx\s*(\d+))\b|\b([1-9]|1\d|20)\s+(?:shirts?|dresses|shoes|coffees|drinks|burgers|pizzas|gifts)\b/gi;
  for (const m of text.matchAll(quantityRegex)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (isOccupied(start, end)) continue;

    // Do not misclassify if preceded by currency symbol (e.g. "₹15 tickets")
    const prefixSlice = text.slice(Math.max(0, start - 6), start);
    if (/(?:₹|rs\.?|inr)\s*$/i.test(prefixSlice)) continue;

    const numRaw = m[1] || m[2] || m[3] || "";
    const val = parseFloat(numRaw);
    if (!Number.isFinite(val) || val <= 0) continue;

    occupiedRanges.push([start, end]);
    items.push({
      value: val,
      role: "quantity",
      rawText: m[0].trim(),
      index: start,
    });
  }

  const pushCandidate = (
    amount: number,
    rawText: string,
    source: AmountCandidate["source"],
    start: number,
    end: number,
    forcedRole?: NumberRole
  ) => {
    if (!Number.isFinite(amount) || amount <= 0) return;
    if (isOccupied(start, end)) return;
    occupiedRanges.push([start, end]);
    const role: NumberRole =
      forcedRole ||
      (source === "bare_number" ? "unknown" : inferMoneyRole(text, start));

    candidates.push({
      amount: Math.round(amount * 100) / 100,
      rawText: rawText.trim(),
      source,
      index: start,
      role,
    });
    items.push({
      value: Math.round(amount * 100) / 100,
      role,
      rawText: rawText.trim(),
      index: start,
    });
  };

  // 1. Shorthand scale numbers: "5k", "₹5k", "1.5 lakh", "2 lac", "1.2 crore", "₹2.5L"
  const scaleRegex =
    /(?:(?:₹|rs\.?|inr)\s*)?\b(\d[\d,]*(?:\.\d+)?)\s*(k|lakh|lakhs|lac|lacs|crore|crores|cr)\b|(?:₹|rs\.?|inr)\s*(\d[\d,]*(?:\.\d+)?)\s*(l)\b/gi;
  for (const m of text.matchAll(scaleRegex)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const numStr = (m[1] || m[3] || "").replace(/,/g, "");
    const unit = (m[2] || m[4] || "").toLowerCase();
    const base = parseFloat(numStr);
    let multiplier = 1;
    if (unit === "k") multiplier = 1000;
    else if (unit.startsWith("l")) multiplier = 100000;
    else if (unit.startsWith("cr")) multiplier = 10000000;
    pushCandidate(base * multiplier, m[0], "currency_scale", start, end);
  }

  // 2. Explicit currency prefix: ₹3,000 | Rs 4500 | Rs. 1,500 | INR 1,50,000
  const prefixRegex = /(?:₹|rs\.?|inr)\s*(\d[\d,]*(?:\.\d+)?)\b/gi;
  for (const m of text.matchAll(prefixRegex)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const val = parseFloat(m[1].replace(/,/g, ""));
    pushCandidate(val, m[0], "currency_prefix", start, end);
  }

  // 3. Explicit currency suffix: "5 rupees" | "3000 rs" | "500 rupaye" | "1500 inr"
  const suffixRegex = /\b(\d[\d,]*(?:\.\d+)?)\s*(?:rs\.?|rupees?|rupaye?|inr|bucks)\b/gi;
  for (const m of text.matchAll(suffixRegex)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const val = parseFloat(m[1].replace(/,/g, ""));
    pushCandidate(val, m[0], "currency_suffix", start, end);
  }

  // 4. Hinglish money postpositions: "3000 ke shoes", "500 ka khana", "1500 kharch", "3000 udhaar"
  const hinglishRegex =
    /\b(\d[\d,]*(?:\.\d+)?)\s+(?:ka|ke|ki|wala|wali|kharch|karch|kharcha|kharche|udhaar|udhar)\b/gi;
  for (const m of text.matchAll(hinglishRegex)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const val = parseFloat(m[1].replace(/,/g, ""));
    pushCandidate(val, m[0], "hinglish_context", start, end);
  }

  // 5. Spend / buy / lend / transfer / cap verb context:
  const verbRegex =
    /\b(?:spend|spending|buy|buying|order|ordering|pay|paying|lend|lending|transfer|transferring|send|sending|borrow|loan|cost|costing|worth|budget|cap|kharch|karch|kharid|lena|udhaar|udhar|ko|within|under|for|at|around|vs|or|ya)\s+(\d[\d,]*(?:\.\d+)?)\b/gi;
  for (const m of text.matchAll(verbRegex)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const numOffset = m[0].lastIndexOf(m[1]);
    const numStart = start + numOffset;
    const val = parseFloat(m[1].replace(/,/g, ""));
    pushCandidate(val, m[1], "verb_context", numStart, end);
  }

  // 6. Item + price or price + item: "dress 1500", "sneakers 4500", "3000 on shoes"
  const itemThenPriceRegex = new RegExp(
    `\\b${ITEM_WORDS_PATTERN}\\b[\\s:—–-]*(\\d[\\d,]*(?:\\.\\d+)?)\\b`,
    "gi"
  );
  for (const m of text.matchAll(itemThenPriceRegex)) {
    const start = (m.index ?? 0) + m[0].lastIndexOf(m[1]);
    const end = (m.index ?? 0) + m[0].length;
    const val = parseFloat(m[1].replace(/,/g, ""));
    pushCandidate(val, m[1], "item_context", start, end);
  }

  const priceThenItemRegex = new RegExp(
    `\\b(\\d[\\d,]*(?:\\.\\d+)?)\\s+(?:(?:on|pe|par|for|ka|ke|ki)\\s+)?${ITEM_WORDS_PATTERN}\\b`,
    "gi"
  );
  for (const m of text.matchAll(priceThenItemRegex)) {
    const start = m.index ?? 0;
    const end = start + m[1].length;
    const val = parseFloat(m[1].replace(/,/g, ""));
    pushCandidate(val, m[1], "item_context", start, end);
  }

  // 7. Bare standalone number only: "3000"
  const bareMatch = text.match(/^\s*(\d[\d,]*(?:\.\d+)?)\s*$/);
  if (bareMatch?.[1]) {
    const start = text.indexOf(bareMatch[1]);
    const end = start + bareMatch[1].length;
    const val = parseFloat(bareMatch[1].replace(/,/g, ""));
    pushCandidate(val, bareMatch[1], "bare_number", start, end, "unknown");
  }

  // 8. Any remaining unclassified numbers get role "unknown" in `items`
  const remainingNumRegex = /\b\d[\d,]*(?:\.\d+)?\b/g;
  for (const m of text.matchAll(remainingNumRegex)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (isOccupied(start, end)) continue;
    const val = parseFloat(m[0].replace(/,/g, ""));
    if (!Number.isFinite(val) || val <= 0) continue;
    occupiedRanges.push([start, end]);
    items.push({
      value: Math.round(val * 100) / 100,
      role: "unknown",
      rawText: m[0],
      index: start,
    });
  }

  candidates.sort((a, b) => a.index - b.index);
  items.sort((a, b) => a.index - b.index);

  const amounts = candidates.map((c) => c.amount);
  const primaryAmount = amounts.length > 0 ? amounts[0] : 0;

  // Check for exactly one price (or budget_cap) and one percent discount
  const priceItems = items.filter((it) => it.role === "price" || it.role === "budget_cap");
  let discount: DiscountCalculation | null = null;
  if (
    priceItems.length === 1 &&
    percentItems.length === 1 &&
    percentItems[0].value > 0 &&
    percentItems[0].value < 100
  ) {
    discount = computeDiscount(priceItems[0].value, percentItems[0].value);
  }

  return {
    amounts,
    candidates,
    items,
    primaryAmount,
    timePeriodsInDays,
    discount,
  };
}
