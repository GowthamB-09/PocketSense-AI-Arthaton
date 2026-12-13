import { SmsParseResult, SmsVerificationResult, Transaction } from "@/types";

const MONTH_MAP: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

const MERCHANT_STOPWORDS = new Set([
  "merchant",
  "payment",
  "transaction",
  "bank",
  "india",
  "ltd",
  "pvt",
  "private",
  "limited",
  "online",
  "upi",
  "card",
  "monthly",
  "take",
  "home",
  "store",
  "shop",
]);

function normalizeAlphaNum(value: string): string {
  return (value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Extracts explicit YYYY-MM-DD date if present inside a raw SMS / bank email string.
 */
export function extractDateFromOriginalMessage(rawText: string): string | null {
  const clean = (rawText || "").trim();
  if (!clean) return null;

  // ISO date YYYY-MM-DD
  const isoMatch = clean.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  }

  // DD-MMM-YYYY / DD/MMM/YY / DD-MM-YYYY / DD/MM/YY
  const dmyMatch = clean.match(/\b(\d{1,2})[-/]([A-Za-z]{3}|\d{1,2})[-/](\d{2,4})\b/);
  if (dmyMatch) {
    const dayNum = Number(dmyMatch[1]);
    const rawMonth = dmyMatch[2];
    const rawYear = dmyMatch[3];
    const year = rawYear.length === 2 ? `20${rawYear}` : rawYear;
    const month = MONTH_MAP[rawMonth.toLowerCase()] || rawMonth.padStart(2, "0");
    const monthNum = Number(month);
    if (dayNum >= 1 && dayNum <= 31 && monthNum >= 1 && monthNum <= 12) {
      return `${year}-${month}-${String(dayNum).padStart(2, "0")}`;
    }
  }

  return null;
}

/**
 * Checks whether an extracted INR amount matches a numeric figure in the original message
 * (handling commas, `.00`, etc.) while rejecting completely invented values.
 */
export function doesAmountAppearInMessage(amount: number, rawText: string): boolean {
  if (!Number.isFinite(amount) || amount <= 0) return false;
  const clean = (rawText || "").trim();
  if (!clean) return false;

  // Strip dates and masked account/card patterns so e.g. "2026" or "4412" in "A/C **4412" doesn't falsely verify
  const scrubbed = clean
    .replace(/\b20\d{2}[-/]\d{1,2}[-/]\d{1,2}\b/g, " ")
    .replace(/\b\d{1,2}[-/](?:[A-Za-z]{3}|\d{1,2})[-/]\d{2,4}\b/g, " ")
    .replace(/\b(?:a\/c|acct?|account|card|ending|xx+)[\s:/*#-]*\d{2,16}\b/gi, " ")
    .replace(/\*{2,}\d{2,6}\b/g, " ");

  const numericMatches = scrubbed.match(/\d[\d,]*(?:\.\d{1,2})?/g) || [];
  for (const token of numericMatches) {
    const parsed = parseFloat(token.replace(/,/g, ""));
    if (!Number.isFinite(parsed)) continue;
    if (Math.abs(parsed - amount) < 0.01) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether the extracted merchant corresponds to text present in the original message.
 */
export function doesMerchantAppearInMessage(merchant: string, rawText: string): boolean {
  const cleanMerchant = (merchant || "").trim();
  const rawLower = (rawText || "").toLowerCase();
  const rawCompact = normalizeAlphaNum(rawText);

  if (!cleanMerchant || !rawLower) return false;

  const merchantCompact = normalizeAlphaNum(cleanMerchant);
  if (merchantCompact.length >= 3 && rawCompact.includes(merchantCompact)) {
    return true;
  }

  // Handle canonical salary credit label when original message mentions salary / credited
  if (/salary/i.test(cleanMerchant) && /\b(?:salary|credited|payroll)\b/i.test(rawLower)) {
    return true;
  }

  const tokens = cleanMerchant
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !MERCHANT_STOPWORDS.has(t));

  if (tokens.length === 0) return false;

  return tokens.some((tok) => rawLower.includes(tok) || rawCompact.includes(tok));
}

function merchantsLookSame(a: string, b: string): boolean {
  const na = normalizeAlphaNum(a);
  const nb = normalizeAlphaNum(b);
  if (!na || !nb) return false;
  return na === nb || na.includes(nb) || nb.includes(na);
}

/**
 * Verifies every AI-extracted (or rule-extracted) transaction against its original SMS/email
 * and existing ledger transactions, flagging mismatches, malformed alerts, and duplicates.
 */
export function verifyParsedTransaction(
  parsed: SmsParseResult,
  originalRawText: string,
  existingTransactions: Transaction[] = [],
  batchSoFar: SmsParseResult[] = []
): SmsVerificationResult {
  const warnings: string[] = [];

  const validPositiveAmount = Number.isFinite(parsed.amount) && parsed.amount > 0;
  const amountAppears = validPositiveAmount
    ? doesAmountAppearInMessage(parsed.amount, originalRawText)
    : false;
  const amountVerified = validPositiveAmount && amountAppears;
  const amountMismatch = !validPositiveAmount || !amountAppears;
  const isMalformed = !validPositiveAmount;

  if (isMalformed) {
    warnings.push("No valid INR amount found in this message — review or edit before saving.");
  } else if (amountMismatch) {
    warnings.push(
      `Extracted amount (₹${parsed.amount.toLocaleString("en-IN")}) could not be matched in the original message.`
    );
  }

  const expectedDateFromSms = extractDateFromOriginalMessage(originalRawText);
  let dateVerified = false;
  let dateMismatch = false;
  let dateAssumedToday = false;

  if (expectedDateFromSms) {
    if (parsed.date === expectedDateFromSms) {
      dateVerified = true;
    } else {
      dateMismatch = true;
      warnings.push(
        `Extracted date (${parsed.date}) differs from date in SMS (${expectedDateFromSms}).`
      );
    }
  } else {
    dateAssumedToday = true;
    warnings.push("No explicit date found in message — defaulted to today; please verify.");
  }

  const merchantAppears = doesMerchantAppearInMessage(parsed.merchant, originalRawText);
  const merchantVerified = merchantAppears;
  const merchantMismatch = !merchantAppears;
  if (merchantMismatch) {
    warnings.push(
      `Extracted merchant ("${parsed.merchant}") did not clearly appear in the original message.`
    );
  }

  // Duplicate detection against saved ledger + earlier rows in same batch
  let isDuplicate = false;
  let duplicateReason: string | null = null;
  const hasExplicitRefInSms =
    Boolean(parsed.upiRef) &&
    parsed.upiRef.trim().length >= 6 &&
    originalRawText.toLowerCase().includes(parsed.upiRef.trim().toLowerCase());

  for (const existing of existingTransactions) {
    if (
      hasExplicitRefInSms &&
      existing.upiRef &&
      existing.upiRef.toLowerCase() === parsed.upiRef.toLowerCase()
    ) {
      isDuplicate = true;
      duplicateReason = `Matches existing ledger transaction ref (${existing.upiRef}).`;
      break;
    }
    if (
      existing.rawSms &&
      existing.rawSms.trim().toLowerCase() === originalRawText.trim().toLowerCase()
    ) {
      isDuplicate = true;
      duplicateReason = `Identical alert already saved (${existing.merchant}, ₹${existing.amount.toLocaleString("en-IN")}).`;
      break;
    }
    if (
      validPositiveAmount &&
      existing.date === parsed.date &&
      Math.abs(existing.amount - parsed.amount) < 0.01 &&
      merchantsLookSame(existing.merchant, parsed.merchant)
    ) {
      isDuplicate = true;
      duplicateReason = `Possible duplicate: ${existing.merchant} for ₹${existing.amount.toLocaleString("en-IN")} on ${existing.date} already exists.`;
      break;
    }
  }

  if (!isDuplicate) {
    for (const prev of batchSoFar) {
      if (
        validPositiveAmount &&
        prev.date === parsed.date &&
        Math.abs(prev.amount - parsed.amount) < 0.01 &&
        merchantsLookSame(prev.merchant, parsed.merchant)
      ) {
        isDuplicate = true;
        duplicateReason = `Duplicate within this pasted batch (${prev.merchant}, ₹${prev.amount.toLocaleString("en-IN")}).`;
        break;
      }
    }
  }

  if (isDuplicate && duplicateReason) {
    warnings.push(duplicateReason);
  }

  const isValid = !isMalformed && !amountMismatch && !dateMismatch && !merchantMismatch;

  return {
    isValid,
    isMalformed,
    amountVerified,
    amountMismatch,
    dateVerified,
    dateMismatch,
    dateAssumedToday,
    expectedDateFromSms,
    merchantVerified,
    merchantMismatch,
    isDuplicate,
    duplicateReason,
    warnings,
  };
}
