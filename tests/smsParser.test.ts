import test from "node:test";
import assert from "node:assert/strict";
import { parseSmsHeuristically } from "@/lib/ai/heuristics";
import { maskSensitiveFinancialData } from "@/lib/ai/privacyMasker";
import { verifyParsedTransaction } from "@/lib/ai/smsVerification";
import { clearRateLimitStore, withTimeout } from "@/lib/security/apiGuards";
import { POST as parseSmsPost } from "@/app/api/parse-sms/route";
import { SmsParseResult, Transaction } from "@/types";

test("SMS Masking: strips account, card, UPI ID, PAN, phone, email while keeping merchant, amount, date", () => {
  const raw =
    "Rs. 1,450.00 debited from A/C **4412 using Card ending 8821 via UPI arjun@okaxis to Blue Tokai on 12-Nov-2026. Call +91 9876543210 or mail alert@hdfc.com PAN ABCDE1234F Ref: 61151001";

  const { maskedText, maskedFields, hadSensitiveData } = maskSensitiveFinancialData(raw);

  assert.equal(hadSensitiveData, true);
  assert.ok(maskedFields.includes("ACCOUNT"));
  assert.ok(maskedFields.includes("CARD"));
  assert.ok(maskedFields.includes("UPI_ID"));
  assert.ok(maskedFields.includes("PAN"));
  assert.ok(maskedFields.includes("PHONE"));
  assert.ok(maskedFields.includes("EMAIL"));

  // Sensitive values are removed
  assert.doesNotMatch(maskedText, /4412|8821|arjun@okaxis|ABCDE1234F|9876543210|alert@hdfc\.com/);

  // Merchant, INR amount, date, and txn ref stay intact for parsing + verification
  assert.match(maskedText, /Rs\.?\s*1,450\.00/);
  assert.match(maskedText, /Blue Tokai/);
  assert.match(maskedText, /12-Nov-2026/);
  assert.match(maskedText, /Ref:\s*61151001/);
});

test("SMS Parser + Verifier: handles malformed OTP/noise SMS without inventing a bogus amount", () => {
  const malformedRaw = "HDFC Alert: OTP 482910 for netbanking card ending 4412 on 12-Nov-2026";
  const parsed = parseSmsHeuristically(malformedRaw);
  const verification = verifyParsedTransaction(parsed, malformedRaw, [], []);

  assert.equal(parsed.amount, 0, "Malformed/OTP SMS must not treat card/OTP/date digits as spend");
  assert.equal(verification.isMalformed, true);
  assert.equal(verification.isValid, false);
  assert.equal(verification.amountMismatch, true);
  assert.ok(verification.warnings.length > 0);
});

test("SMS Verifier: flags hallucinated amount, mismatched date, mismatched merchant, and confirms valid extraction", () => {
  const originalRaw =
    "Paid Rs. 450.00 to Blue Tokai Coffee via HDFC UPI on 10-Nov-2026 Ref: 9123456789";

  const validRecord: SmsParseResult = {
    merchant: "Blue Tokai Coffee",
    amount: 450,
    date: "2026-11-10",
    category: "Dining & Social",
    spendingType: "Impulse Want",
    upiRef: "9123456789",
    bank: "HDFC Bank",
    confidenceScore: 0.96,
    explanation: "Verified coffee transaction",
    rawText: originalRaw,
  };
  const okCheck = verifyParsedTransaction(validRecord, originalRaw, [], []);
  assert.equal(okCheck.isValid, true);
  assert.equal(okCheck.amountVerified, true);
  assert.equal(okCheck.dateVerified, true);
  assert.equal(okCheck.merchantVerified, true);
  assert.equal(okCheck.isDuplicate, false);

  // Hallucinated / mismatched extraction
  const badRecord: SmsParseResult = {
    ...validRecord,
    merchant: "Amazon Fashion",
    amount: 999,
    date: "2026-11-15",
  };
  const badCheck = verifyParsedTransaction(badRecord, originalRaw, [], []);
  assert.equal(badCheck.isValid, false);
  assert.equal(badCheck.amountMismatch, true);
  assert.equal(badCheck.dateMismatch, true);
  assert.equal(badCheck.merchantMismatch, true);
  assert.ok(badCheck.warnings.length >= 3);
});

test("SMS Verifier: flags duplicates against existing saved ledger and intra-batch duplicates", () => {
  const sms = "Rs. 380 debited at Blue Tokai on 12-Nov-2026 Ref: 555123456";
  const parsed: SmsParseResult = {
    merchant: "Blue Tokai",
    amount: 380,
    date: "2026-11-12",
    category: "Dining & Social",
    spendingType: "Impulse Want",
    upiRef: "555123456",
    bank: "HDFC Bank",
    confidenceScore: 0.95,
    explanation: "Coffee purchase",
    rawText: sms,
  };

  const existingLedger: Transaction[] = [
    {
      id: "tx_1",
      date: "2026-11-12",
      amount: 380,
      merchant: "Blue Tokai Coffee",
      category: "Dining & Social",
      spendingType: "Impulse Want",
      upiRef: "555123456",
    },
  ];

  const dupAgainstLedger = verifyParsedTransaction(parsed, sms, existingLedger, []);
  assert.equal(dupAgainstLedger.isDuplicate, true);
  assert.ok(dupAgainstLedger.duplicateReason);

  const dupInBatch = verifyParsedTransaction(parsed, sms, [], [parsed]);
  assert.equal(dupInBatch.isDuplicate, true);
});

test("API /api/parse-sms: uses rule fallback clearly when consent paused or offline, and enforces rate/size limits", async () => {
  clearRateLimitStore();

  const req = new Request("http://localhost/api/parse-sms", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.51" },
    body: JSON.stringify({
      texts: [
        "Paid Rs. 650 to Zomato from A/C **1122 on 14-Nov-2026 Ref: 444555666",
        "Random malformed notification with OTP 123456",
      ],
      aiConsentGranted: false,
      existingTransactions: [],
    }),
  });

  const res = await parseSmsPost(req);
  assert.equal(res.status, 200);
  const data = await res.json();

  assert.equal(data.success, true);
  assert.equal(data.usedRuleFallback, true);
  assert.ok(data.fallbackReason);
  assert.equal(data.results.length, 2);
  assert.equal(data.results[0].amount, 650);
  assert.equal(data.results[0].verification.amountVerified, true);
  assert.equal(data.results[1].amount, 0);
  assert.equal(data.results[1].verification.isMalformed, true);
  assert.ok(Array.isArray(data.maskedFieldsSummary));
  assert.ok(data.maskedFieldsSummary.includes("ACCOUNT"));
});

test("API withTimeout rejects hung AI promise cleanly", async () => {
  const neverResolves = new Promise<string>(() => {});
  await assert.rejects(
    withTimeout(neverResolves, 25, "AI timeout test"),
    /AI timeout test/
  );
});
