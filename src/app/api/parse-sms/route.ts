import { NextResponse } from "next/server";
import { geminiModel, geminiModelName, isGeminiConfigured } from "@/lib/ai/gemini";
import { parseSmsHeuristically } from "@/lib/ai/heuristics";
import { maskSensitiveFinancialData } from "@/lib/ai/privacyMasker";
import { verifyParsedTransaction } from "@/lib/ai/smsVerification";
import {
  checkRateLimit,
  rateLimitExceededResponse,
  readBoundedJsonBody,
  withTimeout,
} from "@/lib/security/apiGuards";
import { SmsParseResult, Transaction } from "@/types";
import { generateObject } from "ai";
import { z } from "zod";

const MAX_PARSE_SMS_BODY_BYTES = 32 * 1024;
const MAX_SMS_BATCH_SIZE = 15;
const MAX_SMS_CHAR_LENGTH = 1500;
const PARSE_SMS_TIMEOUT_MS = 8000;

const existingTxLiteSchema = z.object({
  id: z.string().max(80).optional().default("existing"),
  date: z.string().max(20),
  amount: z.number().finite().min(0),
  merchant: z.string().max(150),
  upiRef: z.string().max(120).optional(),
  rawSms: z.string().max(2000).optional(),
});

const parseSmsRequestSchema = z.object({
  smsText: z.string().max(MAX_SMS_CHAR_LENGTH).optional(),
  texts: z.array(z.string().max(MAX_SMS_CHAR_LENGTH)).max(MAX_SMS_BATCH_SIZE).optional(),
  demoMode: z.boolean().optional().default(false),
  aiConsentGranted: z.boolean().optional().default(true),
  existingTransactions: z.array(existingTxLiteSchema).max(200).optional().default([]),
});

const smsSchema = z.object({
  transactions: z.array(
    z.object({
      merchant: z.string().describe("Clean merchant or payee name, e.g. 'Blue Tokai', 'Toit Brewery', 'Zerodha', 'Apartment Rent'"),
      amount: z.number().describe("Amount in Indian Rupees (INR)"),
      date: z.string().describe("ISO format YYYY-MM-DD"),
      category: z.enum([
        "Dining & Social",
        "Quick Commerce & Groceries",
        "Commute & Rides",
        "Subscriptions & Cloud",
        "Shopping & Gear",
        "Rent & Fixed Utilities",
        "Health & Wellness",
        "Investments & SIPs",
      ]),
      spendingType: z.enum([
        "Survival Need",
        "Impulse Want",
        "Silent Subscription Leak",
      ]).describe("Classification for cash-flow runway management"),
      upiRef: z.string().describe("UPI Reference number or transaction ID if present"),
      bank: z.string().describe("Bank, card, or UPI app name"),
      triggerTag: z.string().optional().describe("e.g. 'specialty-coffee', 'weekend-hangout', 'quick-commerce', 'lifestyle-creep'"),
      isSalaryCredit: z.boolean().optional().describe("True if SMS is an incoming salary or income deposit"),
      isFixedCommitment: z.boolean().optional().describe("True if SMS is fixed rent, loan EMI, mutual fund SIP, or utilities"),
      confidenceScore: z.number().min(0).max(1),
      explanation: z.string().describe("One concise sentence explaining classification"),
    })
  ),
});

function attachVerification(
  items: SmsParseResult[],
  rawList: string[],
  maskedList: string[],
  existingTransactions: Transaction[]
): SmsParseResult[] {
  const verifiedList: SmsParseResult[] = [];
  for (let i = 0; i < items.length; i++) {
    const rawText = rawList[i] || items[i].rawText || "";
    const maskedRawText = maskedList[i] || rawText;
    const baseItem: SmsParseResult = {
      ...items[i],
      rawText,
      maskedRawText,
    };
    const verification = verifyParsedTransaction(
      baseItem,
      rawText,
      existingTransactions,
      verifiedList
    );
    verifiedList.push({
      ...baseItem,
      verification,
    });
  }
  return verifiedList;
}

export async function POST(req: Request) {
  try {
    const rate = checkRateLimit(req, {
      routeKey: "api_parse_sms",
      maxRequests: 20,
      windowMs: 60_000,
    });
    if (!rate.allowed) {
      return rateLimitExceededResponse(rate.retryAfterSeconds);
    }

    const parsedBody = await readBoundedJsonBody<unknown>(req, MAX_PARSE_SMS_BODY_BYTES);
    if (!parsedBody.ok) {
      return NextResponse.json({ error: parsedBody.error }, { status: parsedBody.status });
    }

    const bodyCheck = parseSmsRequestSchema.safeParse(parsedBody.data);
    if (!bodyCheck.success) {
      return NextResponse.json(
        {
          error: "Invalid SMS parser request",
          details: bodyCheck.error.issues.slice(0, 5),
        },
        { status: 400 }
      );
    }

    const { smsText, texts, demoMode, aiConsentGranted, existingTransactions } = bodyCheck.data;

    const rawList: string[] = (texts && texts.length > 0 ? texts : smsText ? [smsText] : [])
      .map((t) => t.trim())
      .filter(Boolean);

    if (rawList.length === 0) {
      return NextResponse.json({ error: "No SMS text provided" }, { status: 400 });
    }

    const maskedPairs = rawList.map((raw) => maskSensitiveFinancialData(raw));
    const maskedTexts = maskedPairs.map((m) => m.maskedText);
    const maskedFieldsSummary = Array.from(
      new Set(maskedPairs.flatMap((m) => m.maskedFields))
    );
    const existingLedger = existingTransactions as unknown as Transaction[];

    let fallbackReason: string | null = demoMode
      ? "Simulated demo mode — used deterministic local rule parser."
      : !aiConsentGranted
      ? "Cloud AI paused by user consent setting — deterministic rule-based parser used."
      : !isGeminiConfigured
      ? "Gemini API key not configured — deterministic rule-based parser used."
      : null;

    if (!demoMode && aiConsentGranted && isGeminiConfigured) {
      try {
        const prompt = `You are the PocketSense AI Financial Parser for young working professionals (24–40 age group).
Parse the following masked Indian bank SMS / email notifications into structured transaction records.
Rules:
1. Context: Rent, Mutual Fund SIPs, Cook/Maid, Gym, Groceries are 'Survival Need'. Speciality coffee, weekend brewery/dining splits, apparel sales, gourmet quick commerce are 'Impulse Want'. Recurring streaming/SaaS auto-debits (Apple, Netflix, Spotify) are 'Silent Subscription Leak'.
2. Return amounts strictly in INR (numeric). Extract exact date from the message in YYYY-MM-DD when present, and exact merchant/payee name without modifying figures.
3. Sensitive identifiers are already masked as [ACCOUNT], [CARD], [UPI_ID], [PAN], [PHONE], [EMAIL] — NEVER invent digits for masked tokens. If no valid transaction amount exists in a message, set amount to 0 and confidenceScore to 0.2.

Masked SMS Texts:
${maskedTexts.map((t, idx) => `[SMS #${idx + 1}]: ${t}`).join("\n")}
`;

        const { object } = await withTimeout(
          generateObject({
            model: geminiModel,
            schema: smsSchema,
            prompt,
          }),
          PARSE_SMS_TIMEOUT_MS,
          "SMS parser AI timed out — switched to deterministic rule-based parser."
        );

        const validatedOutput = smsSchema.safeParse(object);
        if (!validatedOutput.success || validatedOutput.data.transactions.length === 0) {
          throw new Error("AI output failed schema check or returned empty records.");
        }

        const parsedResults: SmsParseResult[] = validatedOutput.data.transactions.map((t, idx) => ({
          ...t,
          rawText: rawList[idx] || rawList[0],
          maskedRawText: maskedTexts[idx] || maskedTexts[0],
        }));

        const verifiedResults = attachVerification(
          parsedResults,
          rawList,
          maskedTexts,
          existingLedger
        );

        return NextResponse.json({
          success: true,
          source: "gemini-ai",
          model: geminiModelName,
          usedRuleFallback: false,
          fallbackReason: null,
          maskedFieldsSummary,
          maskedTexts,
          results: verifiedResults,
        });
      } catch (geminiError) {
        fallbackReason =
          geminiError instanceof Error && geminiError.message
            ? `AI unavailable (${geminiError.message}) — deterministic rule-based parser used.`
            : "AI parsing failed — deterministic rule-based parser used.";
        console.warn("Gemini SMS parsing failed; falling back to heuristic parser:", geminiError);
      }
    }

    const fallbackRawResults: SmsParseResult[] = rawList.map((text) => parseSmsHeuristically(text));
    const verifiedResults = attachVerification(
      fallbackRawResults,
      rawList,
      maskedTexts,
      existingLedger
    );

    return NextResponse.json({
      success: true,
      source: demoMode ? "demo-precomputed" : "rule-based-fallback",
      model: null,
      usedRuleFallback: true,
      fallbackReason: fallbackReason || "Deterministic rule-based parser used.",
      maskedFieldsSummary,
      maskedTexts,
      results: verifiedResults,
    });
  } catch (error: unknown) {
    console.error("SMS Parsing Error:", error);
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { error: "Failed to parse SMS", details: message },
      { status: 500 }
    );
  }
}
