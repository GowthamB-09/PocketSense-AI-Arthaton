export interface AgentToolTraceItem {
  toolName: string;
  args: Record<string, unknown>;
  result: unknown;
}

export interface NumberMismatch {
  rawText: string;
  value: number;
  kind: "currency" | "percentage" | "number";
  reason: string;
}

export interface NumberVerificationResult {
  isVerified: boolean;
  checkedCount: number;
  matchedNumbers: number[];
  mismatches: NumberMismatch[];
  toolGroundedNumbers: number[];
}

/**
 * Recursively collects all numeric values returned inside tool results (plus ISO date parts).
 * Deliberately ignores tool arguments so hallucinated inputs are never treated as verified facts.
 */
export function extractToolGroundedNumbers(toolCalls: AgentToolTraceItem[]): number[] {
  const numbers = new Set<number>();

  const walk = (value: unknown) => {
    if (typeof value === "number" && Number.isFinite(value)) {
      numbers.add(value);
      numbers.add(Math.round(value));
      return;
    }
    if (typeof value === "string") {
      const dateMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (dateMatch) {
        numbers.add(parseInt(dateMatch[1], 10));
        numbers.add(parseInt(dateMatch[2], 10));
        numbers.add(parseInt(dateMatch[3], 10));
      }
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (value && typeof value === "object") {
      Object.values(value).forEach(walk);
    }
  };

  for (const tc of toolCalls || []) {
    walk(tc.result);
  }

  return Array.from(numbers).sort((a, b) => a - b);
}

/**
 * Compares EVERY currency amount, percentage, and standalone number in the AI's reply
 * against the numbers returned by the tool outputs and flags any mismatch.
 */
export function verifyReplyNumbersAgainstTools(
  replyText: string,
  toolCalls: AgentToolTraceItem[]
): NumberVerificationResult {
  const toolGroundedNumbers = extractToolGroundedNumbers(toolCalls);
  const groundedSet = new Set<number>(toolGroundedNumbers);

  if (!replyText || !replyText.trim()) {
    return {
      isVerified: true,
      checkedCount: 0,
      matchedNumbers: [],
      mismatches: [],
      toolGroundedNumbers,
    };
  }

  const cleanedText = replyText.replace(/(^|\n)\s*\d+\.\s+/g, "$1");

  const occupiedRanges: Array<[number, number]> = [];
  const isOverlapping = (start: number, end: number) =>
    occupiedRanges.some(([s, e]) => start < e && end > s);

  const matchedNumbers: number[] = [];
  const mismatches: NumberMismatch[] = [];
  let checkedCount = 0;

  const checkToken = (rawText: string, val: number, kind: NumberMismatch["kind"]) => {
    if (!Number.isFinite(val)) return;
    checkedCount += 1;
    if (groundedSet.has(val) || groundedSet.has(Math.round(val))) {
      matchedNumbers.push(val);
    } else {
      mismatches.push({
        rawText: rawText.trim(),
        value: val,
        kind,
        reason: `Number "${rawText.trim()}" (${val}) in AI reply does not match any tool output.`,
      });
    }
  };

  // 1. Currency tokens: ₹28,092 | Rs. 1,350 | INR 17908 | ₹42k
  const currencyRegex = /(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d+)?)\s*(k\b)?/gi;
  for (const match of cleanedText.matchAll(currencyRegex)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    occupiedRanges.push([start, end]);

    const numericPart = parseFloat(match[1].replace(/,/g, ""));
    const multiplier = match[2] ? 1000 : 1;
    checkToken(match[0], numericPart * multiplier, "currency");
  }

  // 2. Percentage tokens: 24% | 20% | 53%
  const percentRegex = /([\d,]+(?:\.\d+)?)\s*%/g;
  for (const match of cleanedText.matchAll(percentRegex)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (isOverlapping(start, end)) continue;
    occupiedRanges.push([start, end]);

    const numericPart = parseFloat(match[1].replace(/,/g, ""));
    checkToken(match[0], numericPart, "percentage");
  }

  // 3. Remaining standalone numbers: days, amounts without symbol, counts, etc.
  const numberRegex = /\b\d[\d,]*(?:\.\d+)?\b/g;
  for (const match of cleanedText.matchAll(numberRegex)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (isOverlapping(start, end)) continue;
    occupiedRanges.push([start, end]);

    const numericPart = parseFloat(match[0].replace(/,/g, ""));
    checkToken(match[0], numericPart, "number");
  }

  return {
    isVerified: mismatches.length === 0,
    checkedCount,
    matchedNumbers,
    mismatches,
    toolGroundedNumbers,
  };
}
