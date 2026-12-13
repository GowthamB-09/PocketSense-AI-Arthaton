import { createGoogleGenerativeAI } from "@ai-sdk/google";

// Server-side Google Gemini API Key (never exposed to browser bundles)
export const geminiApiKey =
  process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
  process.env.GEMINI_API_KEY ||
  "";

export const isGeminiConfigured = Boolean(
  geminiApiKey &&
  geminiApiKey.length > 5 &&
  !geminiApiKey.includes("your_gemini_api_key_here")
);

/**
 * Gemini model configured via environment variable.
 * Defaults to Google's current low-latency Flash-Lite model (`gemini-3.5-flash-lite`),
 * replacing deprecated `gemini-2.5-flash` and supporting structured JSON & tool calling.
 */
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const geminiModelName = (process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim();

// Create Google Generative AI Provider instance
export const google = createGoogleGenerativeAI({
  apiKey: geminiApiKey,
});

export const geminiModel = google(geminiModelName);
