import { NextResponse } from "next/server";
import { generateText, streamText } from "ai";
import { geminiModel, isGeminiConfigured } from "@/lib/ai/gemini";
import { translateFinanceJargon } from "@/lib/ai/coachResponses";
import { classifyPayGuardIntent } from "@/lib/ai/payGuardIntent";
import {
  AgentToolTraceItem,
  PurchaseCheckResult,
  SafePoolResult,
  payGuardTools,
  parseAgentReplyToCoachAnswer,
  runOfflinePayGuardAgent,
  verifyReplyNumbersAgainstTools,
} from "@/lib/ai/payGuardTools";

/**
 * System prompt for the Ask AI Pay Guard tool-calling agent.
 * Notice:
 * - ZERO user balances, bills, events, or spend figures are included here.
 * - ZERO hardcoded example prices or percentages are included here.
 * - The LLM is strictly forbidden from performing any mental math and must quote
 *   every total, percentage, and Safe Pool number verbatim from tool outputs.
 */
const PAY_GUARD_AGENT_SYSTEM_PROMPT = `You are PocketSense AI Pay Guard, a friendly, privacy-first Behavioral Money Coach texting a young working professional in India.

CRITICAL ZERO-MATH & TOOL-CALLING RULES:
1. NO PROMPT DATA: You have NO account balances, salary numbers, bills, calendar events, or category spending data in this prompt.
2. NEVER DO MATH YOURSELF: Never add, subtract, multiply, divide, round, or compute percentages yourself. Every total, percentage, day count, and Safe Pool number MUST come from calling the tools and quoting their returned fields verbatim.
3. REQUIRED TOOLS: Call the appropriate tools before answering:
   - get_safe_pool() -> Safe Pool, salary percentages, daily safe spend, days left, and primary goal totals/percentages.
   - get_upcoming_bills() -> Upcoming card AutoPay bills, salary percentage, guard threshold amount, and Silent Risk Guard status.
   - get_ring_fenced_events() -> Pre-locked calendar event budgets and totals.
   - get_spend_by_category() -> Month-to-date spending totals and category percentages.
   - check_purchase({ amount, category }) -> Pre-computed purchase verdict, post-purchase Safe Pool, goal delay days, and Indian swap savings.
   - calculate_days_spending_allowance({ days }) -> Pre-computed allowance for N days using (Safe Pool / days to payday) * N - ring-fenced event money, with step-by-step working.
   - calculate_skip_eating_out_savings({ days }) -> Pre-computed savings from skipping N days of eating out, with working.
4. DO NOT WRITE ANY UNGROUNDED NUMBERS: Only write ₹ amounts, percentages, or counts that explicitly appear in the tool outputs you received. Do not use numbered lists ("1.", "2.") — use "•" bullets instead.

FRIEND-TEXTING RESPONSE FORMAT:
- Line 1 (Bold): Start with a clear "Yes—", "Wait—do this instead:", "You can...", or "No—" verdict in plain everyday words.
- Bullet Points ("• ..."): Short scannable points quoting exact ₹ figures, working steps, and percentages returned by your tool calls.
- Concrete Next Step ("👉 **Next Step:** ..."): Actionable next step quoting exact tool figures and Indian market swap recommendations only when a purchase check has a cheaper swap.
- Final Line ("💡 **Explain Even Simpler:** ..."): One ultra-simple sentence using only tool-verified numbers.
- Ban finance jargon (use everyday words like "Extra Spend", "Fixed Bills", "Cash Left", "Price Rise", "Quick Cash", "Safe Bank Lockbox").`;

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { prompt, stream = false, overrideAmount } = body;

    if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
      return NextResponse.json({ error: "Prompt is required" }, { status: 400 });
    }

    const cleanPrompt = prompt.trim();

    // STEP 1: Classify intent BEFORE anything else ("purchase_check" vs "question")
    const intentResult = classifyPayGuardIntent(
      cleanPrompt,
      typeof overrideAmount === "number" ? overrideAmount : undefined
    );

    const intentInstruction =
      intentResult.intent === "question"
        ? `Classified Intent: "question"${
            intentResult.questionSubType === "days_spend_allowance" && intentResult.timePeriodDays
              ? ` (ask about spending allowance over ${intentResult.timePeriodDays} days — call calculate_days_spending_allowance({ days: ${intentResult.timePeriodDays} }) and show the full working)`
              : intentResult.questionSubType === "skip_dining_days" && intentResult.timePeriodDays
              ? ` (what-if about skipping ${intentResult.timePeriodDays} days of eating out — call calculate_skip_eating_out_savings({ days: ${intentResult.timePeriodDays} }) and show the working)`
              : ""
          }. DO NOT call check_purchase and DO NOT propose a Smart Swap.`
        : `Classified Intent: "purchase_check" (extracted price: ₹${intentResult.extractedPrice}, category: "${intentResult.category}"). Call check_purchase({ amount: ${intentResult.extractedPrice}, category: "${intentResult.category}" }).${
            intentResult.skipSwapFlow
              ? " Because the amount is under ₹100, DO NOT propose a Smart Swap — skip the swap flow."
              : ""
          }`;

    // Live Gemini Tool-Calling Agent path
    if (isGeminiConfigured) {
      try {
        const agentPrompt = `${intentInstruction}\nUser input: "${cleanPrompt}"`;

        if (stream) {
          const streamResult = streamText({
            model: geminiModel,
            system: PAY_GUARD_AGENT_SYSTEM_PROMPT,
            prompt: agentPrompt,
            tools: payGuardTools,
            maxSteps: 6,
          });

          return streamResult.toDataStreamResponse({
            headers: {
              "x-pocketsense-source": "gemini-tool-agent",
              "x-pocketsense-intent": intentResult.intent,
            },
          });
        }

        const result = await generateText({
          model: geminiModel,
          system: PAY_GUARD_AGENT_SYSTEM_PROMPT,
          prompt: agentPrompt,
          tools: payGuardTools,
          maxSteps: 6,
          experimental_prepareStep: async ({ stepNumber }) => ({
            toolChoice: stepNumber === 0 ? "required" : "auto",
          }),
        });

        const toolCalls: AgentToolTraceItem[] = [];
        for (const step of result.steps || []) {
          const stepResults = step.toolResults || [];
          for (const tr of stepResults) {
            toolCalls.push({
              toolName: tr.toolName,
              args: (tr.args as Record<string, unknown>) || {},
              result: tr.result,
            });
          }
        }

        const safePoolCall = toolCalls.find((t) => t.toolName === "get_safe_pool");
        const purchaseCall =
          intentResult.intent === "purchase_check"
            ? toolCalls.find((t) => t.toolName === "check_purchase")
            : undefined;

        const safePoolData = (safePoolCall?.result as SafePoolResult | undefined) || null;
        const purchaseCheckData = (purchaseCall?.result as PurchaseCheckResult | undefined) || null;

        const cleanReply = translateFinanceJargon(result.text || "");
        const verification = verifyReplyNumbersAgainstTools(cleanReply, toolCalls);

        if (!verification.isVerified) {
          console.warn(
            "Pay Guard AI reply had numbers not matching tool outputs:",
            verification.mismatches
          );
        }

        const advice = parseAgentReplyToCoachAnswer(
          cleanPrompt,
          cleanReply,
          purchaseCheckData,
          safePoolData
        );

        const verdict: "APPROVED" | "CAUTION" | "BLOCKED" =
          purchaseCheckData?.verdict ||
          (advice.directAnswer.toLowerCase().startsWith("no")
            ? "BLOCKED"
            : advice.directAnswer.toLowerCase().startsWith("wait")
            ? "CAUTION"
            : "APPROVED");

        return NextResponse.json({
          success: true,
          source: "gemini-tool-agent",
          intent: intentResult.intent,
          skipSwapFlow: intentResult.skipSwapFlow,
          extractedPrice: intentResult.extractedPrice,
          reply: cleanReply,
          verdict,
          toolCalls,
          advice,
          purchaseCheck: purchaseCheckData,
          verification,
        });
      } catch (geminiError) {
        console.warn("Gemini tool agent error, falling back to sample tool agent:", geminiError);
      }
    }

    // Deterministic Sample Tool Agent Fallback
    const offlineAgentResult = runOfflinePayGuardAgent(cleanPrompt);

    if (stream) {
      const encoder = new TextEncoder();
      const customStream = new ReadableStream({
        async start(controller) {
          const words = offlineAgentResult.reply.split(" ");
          for (let i = 0; i < words.length; i++) {
            const chunk = (i === 0 ? "" : " ") + words[i];
            controller.enqueue(encoder.encode(`0:${JSON.stringify(chunk)}\n`));
            await new Promise((r) => setTimeout(r, 10));
          }
          controller.close();
        },
      });

      return new Response(customStream, {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "x-pocketsense-verdict": offlineAgentResult.verdict,
          "x-pocketsense-source": "sample-tool-agent",
          "x-pocketsense-intent": offlineAgentResult.intent,
        },
      });
    }

    return NextResponse.json({
      success: true,
      source: "sample-tool-agent",
      intent: offlineAgentResult.intent,
      skipSwapFlow: offlineAgentResult.skipSwapFlow,
      extractedPrice: offlineAgentResult.extractedPrice,
      reply: offlineAgentResult.reply,
      verdict: offlineAgentResult.verdict,
      toolCalls: offlineAgentResult.toolCalls,
      advice: offlineAgentResult.advice,
      purchaseCheck: offlineAgentResult.purchaseCheck,
      verification: offlineAgentResult.verification,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error("Pay Guard Agent API error:", error);
    return NextResponse.json(
      { error: "Failed to run Pay Guard agent", details: message },
      { status: 500 }
    );
  }
}
