import { NextResponse } from "next/server";

interface BucketEntry {
  count: number;
  resetAt: number;
}

const rateLimitStore = new Map<string, BucketEntry>();

export interface RateLimitConfig {
  routeKey: string;
  maxRequests: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export function getClientIdentifier(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for") || "";
  const ip = forwarded.split(",")[0]?.trim() || req.headers.get("x-real-ip")?.trim() || "local-client";
  return ip;
}

/**
 * Basic sliding-window in-memory rate limiter for Next.js API routes.
 */
export function checkRateLimit(
  req: Request,
  config: RateLimitConfig,
  nowMs: number = Date.now()
): RateLimitResult {
  const key = `${config.routeKey}:${getClientIdentifier(req)}`;
  const existing = rateLimitStore.get(key);

  if (!existing || nowMs >= existing.resetAt) {
    rateLimitStore.set(key, {
      count: 1,
      resetAt: nowMs + config.windowMs,
    });
    return {
      allowed: true,
      remaining: Math.max(0, config.maxRequests - 1),
      retryAfterSeconds: Math.ceil(config.windowMs / 1000),
    };
  }

  if (existing.count >= config.maxRequests) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000));
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, config.maxRequests - existing.count),
    retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000)),
  };
}

export function clearRateLimitStore() {
  rateLimitStore.clear();
}

export function rateLimitExceededResponse(retryAfterSeconds: number) {
  return NextResponse.json(
    {
      error: "Too many requests. Please wait a moment before trying again.",
      retryAfterSeconds,
    },
    {
      status: 429,
      headers: { "Retry-After": String(retryAfterSeconds) },
    }
  );
}

/**
 * Safely parses JSON body with a hard byte-size limit to protect API routes
 * against oversized payloads.
 */
export async function readBoundedJsonBody<T = Record<string, unknown>>(
  req: Request,
  maxBytes: number
): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  const contentLength = Number(req.headers.get("content-length") || "0");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return {
      ok: false,
      status: 413,
      error: `Request payload too large (max ${Math.round(maxBytes / 1024)} KB allowed).`,
    };
  }

  let rawText = "";
  try {
    rawText = await req.text();
  } catch {
    return { ok: false, status: 400, error: "Unable to read request body." };
  }

  if (Buffer.byteLength(rawText, "utf8") > maxBytes) {
    return {
      ok: false,
      status: 413,
      error: `Request payload exceeds ${Math.round(maxBytes / 1024)} KB limit.`,
    };
  }

  if (!rawText.trim()) {
    return { ok: true, data: {} as T };
  }

  try {
    return { ok: true, data: JSON.parse(rawText) as T };
  } catch {
    return { ok: false, status: 400, error: "Invalid JSON body." };
  }
}

/**
 * Races an async AI call against a strict timeout so hanging LLM requests cleanly
 * fall back to local rules instead of stalling the UI.
 */
export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage = "AI request timed out"
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
