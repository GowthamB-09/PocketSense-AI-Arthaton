export interface FinancialMaskingResult {
  maskedText: string;
  maskedFields: string[];
  hadSensitiveData: boolean;
}

/**
 * Masks sensitive bank & identity details before sending any SMS, email alert, or
 * prompt to a server-side LLM:
 *   - Account numbers (e.g. A/C **4412, Acct No 1234567890) -> [ACCOUNT]
 *   - Card numbers & last-4 suffixes (e.g. Card ending 8810, CC **3321, 4111-XXXX-XXXX-1234) -> [CARD]
 *   - UPI VPA IDs (e.g. rohan@okaxis, pay@ybl) -> [UPI_ID]
 *   - Emails (e.g. alex@example.com) -> [EMAIL]
 *   - PAN numbers (e.g. ABCDE1234F) -> [PAN]
 *   - Phone numbers (e.g. +91 9876543210, 9876543210) -> [PHONE]
 *
 * Intentionally PRESERVES merchant names, INR amounts (Rs. / INR / ₹), and transaction
 * dates (06-Nov-2026, 2026-12-13, 12/12/2026) so extracted records remain verifiable
 * against the original message.
 */
export function maskSensitiveFinancialData(text: string): FinancialMaskingResult {
  if (!text || typeof text !== "string") {
    return { maskedText: "", maskedFields: [], hadSensitiveData: false };
  }

  let masked = text;
  const maskedSet = new Set<string>();
  const track = (kind: string, token: string) => {
    maskedSet.add(kind);
    return token;
  };

  // 1. Emails first (contains dot in domain like name@domain.com)
  masked = masked.replace(
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
    () => track("EMAIL", "[EMAIL]")
  );

  // 2. UPI VPA IDs (e.g. user@okaxis, merchant.1@ybl, test@upi)
  masked = masked.replace(
    /\b[a-zA-Z0-9._-]+@[a-zA-Z0-9]{2,}\b/g,
    () => track("UPI_ID", "[UPI_ID]")
  );

  // 3. Indian PAN numbers (e.g. ABCDE1234F)
  masked = masked.replace(
    /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g,
    () => track("PAN", "[PAN]")
  );

  // 4. Phone numbers (+91 / 0 prefix / 10-digit Indian mobile numbers starting 6-9)
  // Preserves 10-12 digit UPI Ref / RRN / UTR numbers preceded by Ref/RRN/UTR/Txn
  masked = masked.replace(
    /(\b(?:Ref|RRN|UTR|Txn(?:\s*Id)?)[:\s#.-]*)?(?:\+91[\s-]?|\b0)?\b([6-9]\d{9})\b/gi,
    (fullMatch, refPrefix: string | undefined) => {
      if (refPrefix) return fullMatch;
      return track("PHONE", "[PHONE]");
    }
  );

  // 5. Full 12-16 digit card numbers (grouped or ungrouped)
  masked = masked.replace(
    /\b(?:\d{4}[-\s*Xx]{1,2}){2,3}\d{4}\b/g,
    () => track("CARD", "[CARD]")
  );

  // 6. Card ending / CC **XXXX references -> mask only the card identifier, preserve surrounding text/dates
  masked = masked.replace(
    /\b(?:credit\s+card|debit\s+card|card|cc)\s*(?:no\.?|number|ending(?:\s+with|\s+in)?|xx+|\*+)?\s*(?:\*+|x+)?\d{2,6}\b/gi,
    () => track("CARD", "Card [CARD]")
  );
  masked = masked.replace(
    /\b(?:credit\s+card|debit\s+card|card|cc)\s+(?:ending\s+(?:with|in)\s+)?(?:\*+|x+)[-\s]*\d{2,4}\b/gi,
    () => track("CARD", "Card [CARD]")
  );

  // 7. Bank account numbers / masked account suffixes (e.g. A/C **4412, A/C No. XX9012, account 123456789012)
  masked = masked.replace(
    /\b(?:a\/c|acct?|account)\s*(?:no\.?|number|ending(?:\s+with|\s+in)?)?\s*(?:\*+|x+)?\d{3,18}\b/gi,
    () => track("ACCOUNT", "A/C [ACCOUNT]")
  );
  masked = masked.replace(
    /\b(?:a\/c|acct?|account)\s*(?:no\.?|number)?\s*[*Xx]{2,}\d{2,6}\b/gi,
    () => track("ACCOUNT", "A/C [ACCOUNT]")
  );

  return {
    maskedText: masked,
    maskedFields: Array.from(maskedSet),
    hadSensitiveData: maskedSet.size > 0,
  };
}
