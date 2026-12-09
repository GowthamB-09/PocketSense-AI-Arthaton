import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Format amounts in standard Indian Rupee format (e.g. ₹6,000 or ₹140.50)
 */
export function formatINR(amount: number, showDecimals: boolean = false): string {
  if (isNaN(amount) || amount === null || amount === undefined) return "₹0";
  
  const isNegative = amount < 0;
  const absAmount = Math.abs(amount);
  
  const formatted = new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: showDecimals ? 2 : 0,
    minimumFractionDigits: showDecimals ? 2 : 0,
  }).format(absAmount);

  return isNegative ? `-${formatted}` : formatted;
}

/**
 * Formats date into readable format
 */
export function formatDate(dateStr: string): string {
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString("en-IN", {
      month: "short",
      day: "numeric",
    });
  } catch {
    return dateStr;
  }
}

/**
 * Formats date with time
 */
export function formatDateTime(dateStr: string): string {
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString("en-IN", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return dateStr;
  }
}

/**
 * Strict price extraction:
 * Only treats a number as a price if it has a currency marker (₹, Rs, rupees, INR)
 * or clearly appears as an item/spend price (e.g. "sneakers 4500", "spend 3000 on shoes").
 * Numbers followed by time units (days, weeks, months, hours) are treated as time periods, NOT prices.
 */
export function extractQueryAmount(query: string): number {
  if (!query) return 0;

  // 1. Strip commas between digits first (e.g. "1,500" -> "1500", "1,50,000" -> "150000")
  //    and strip time periods ("5 days", "2 weeks", "3 months", "48 hours"), percentages, and clock times.
  const scrubbed = query
    .replace(/(?<=\d),(?=\d)/g, "")
    .replace(/(\d),(?=\d)/g, "$1")
    .replace(
      /\b\d+(?:\.\d+)?\s*(?:days?|weeks?|months?|hours?|hrs?|years?|yrs?|minutes?|mins?)\b/gi,
      " "
    )
    .replace(/\b\d+(?:\.\d+)?\s*%/g, " ")
    .replace(/\b\d{1,2}:\d{2}\s*(?:am|pm)?\b/gi, " ");

  // 2. Explicit currency prefix: ₹1,500 | Rs. 4500 | INR 3000
  const currencyPrefixMatch = scrubbed.match(/(?:rs\.?|inr|₹)\s*(\d+(?:\.\d+)?)\b/i);
  if (currencyPrefixMatch?.[1]) {
    const val = parseFloat(currencyPrefixMatch[1]);
    if (!isNaN(val) && val > 0) return val;
  }

  // 3. Explicit currency suffix: 5 rupees | 3000 rs | 1500 inr
  const suffixMatch = scrubbed.match(/\b(\d+(?:\.\d+)?)\s*(?:rs\.?|rupees?|inr|bucks)\b/i);
  if (suffixMatch?.[1]) {
    const val = parseFloat(suffixMatch[1]);
    if (!isNaN(val) && val > 0) return val;
  }

  // 4. Clear spend/buy verb + number: "spend 3000 on shoes", "buy 4500 sneakers", "dinner for 1500"
  const verbPriceMatch = scrubbed.match(
    /\b(?:spend|spending|buy|buying|order|ordering|pay|paying|cost|costing|worth|budget|for|at|around)\s+(\d+(?:\.\d+)?)\b/i
  );
  if (verbPriceMatch?.[1]) {
    const val = parseFloat(verbPriceMatch[1]);
    if (!isNaN(val) && val > 0) return val;
  }

  const itemWords =
    "(?:sneakers?|shoes?|kicks|watch|iphone|phone|macbook|laptop|headphones?|earbuds?|dinner|lunch|breakfast|coffee|food|meal|order|biryani|pizza|concert|movie|ticket|outing|shirt|jacket|jeans|dress|zara|apparel|staycation|hotel|trip|gift)";

  // 5. Item keyword followed by price: "sneakers 4500", "New Sneakers — 4500"
  const itemThenPrice = new RegExp(`\\b${itemWords}\\b[\\s:—–-]*(\\d+(?:\\.\\d+)?)\\b`, "i");
  const itemPriceMatch = scrubbed.match(itemThenPrice);
  if (itemPriceMatch?.[1]) {
    const val = parseFloat(itemPriceMatch[1]);
    if (!isNaN(val) && val > 0) return val;
  }

  // 6. Price followed by item keyword: "3000 on shoes", "1500 food order"
  const priceThenItem = new RegExp(
    `\\b(\\d+(?:\\.\\d+)?)\\s+(?:(?:on|for)\\s+)?${itemWords}\\b`,
    "i"
  );
  const priceItemMatch = scrubbed.match(priceThenItem);
  if (priceItemMatch?.[1]) {
    const val = parseFloat(priceItemMatch[1]);
    if (!isNaN(val) && val > 0) return val;
  }

  // 7. Bare numeric string only (when user types just "1500")
  const pureNumMatch = scrubbed.match(/^\s*(\d+(?:\.\d+)?)\s*$/);
  if (pureNumMatch?.[1]) {
    const val = parseFloat(pureNumMatch[1]);
    if (!isNaN(val) && val > 0) return val;
  }

  return 0;
}

