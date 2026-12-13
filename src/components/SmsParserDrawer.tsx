"use client";

import React, { useState } from "react";
import { useFinancialMemory } from "@/lib/memory/memoryContext";
import { RAW_SMS_SNIPPETS_DEMO } from "@/lib/demo/syntheticStudentData";
import { verifyParsedTransaction } from "@/lib/ai/smsVerification";
import {
  SmsParseResult,
  SmsVerificationResult,
  SuggestionStatus,
  Transaction,
  TransactionCategory,
} from "@/types";
import { formatINR } from "@/lib/utils";
import {
  FileText,
  X,
  Sparkles,
  CheckCircle,
  Plus,
  RefreshCw,
  ShieldCheck,
  Zap,
  Smartphone,
  Radio,
  UploadCloud,
  Bell,
  AlertTriangle,
  Check,
  History,
} from "lucide-react";
import confetti from "canvas-confetti";

const CATEGORY_OPTIONS: TransactionCategory[] = [
  "Dining & Social",
  "Quick Commerce & Groceries",
  "Commute & Rides",
  "Subscriptions & Cloud",
  "Shopping & Gear",
  "Rent & Fixed Utilities",
  "Health & Wellness",
  "Investments & SIPs",
];

interface EditableSmsDraft extends SmsParseResult {
  draftId: string;
  decision: SuggestionStatus;
  verification: SmsVerificationResult;
}

interface SmsParserDrawerProps {
  isOpen: boolean;
  onClose: () => void;
}

export const SmsParserDrawer: React.FC<SmsParserDrawerProps> = ({
  isOpen,
  onClose,
}) => {
  const {
    transactions,
    addBatchTransactions,
    demoMode,
    aiConsentGranted,
    grantAiConsent,
    revokeAiConsent,
    aiSuggestionHistory,
    addAiSuggestion,
  } = useFinancialMemory();
  const [activeTab, setActiveTab] = useState<"auto-sync" | "statement" | "paste">("auto-sync");
  const [rawText, setRawText] = useState("");
  const [isParsing, setIsParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [usedRuleFallback, setUsedRuleFallback] = useState(false);
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);
  const [maskedFieldsSummary, setMaskedFieldsSummary] = useState<string[]>([]);
  const [parseSource, setParseSource] = useState<"gemini" | "rule_fallback">("rule_fallback");
  const [parsedDrafts, setParsedDrafts] = useState<EditableSmsDraft[]>([]);
  const [isCommitted, setIsCommitted] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [incomingAlert, setIncomingAlert] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleParseSms = async (textsToParse: string[], options?: { forceConsent?: boolean }) => {
    const cleanedTexts = textsToParse.map((t) => t.trim()).filter(Boolean);
    if (cleanedTexts.length === 0) return;

    setIsParsing(true);
    setParseError(null);
    setParsedDrafts([]);
    setIsCommitted(false);
    setUsedRuleFallback(false);
    setFallbackReason(null);
    setMaskedFieldsSummary([]);

    try {
      const effectiveConsent =
        typeof options?.forceConsent === "boolean" ? options.forceConsent : aiConsentGranted;

      const res = await fetch("/api/parse-sms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          texts: cleanedTexts,
          demoMode: activeTab !== "paste" && demoMode,
          aiConsentGranted: effectiveConsent,
          existingTransactions: transactions.slice(0, 150).map((t) => ({
            id: t.id,
            date: t.date,
            amount: t.amount,
            merchant: t.merchant,
            upiRef: t.upiRef,
            rawSms: t.rawSms,
          })),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setParseError(data.error || "Failed to parse SMS alert.");
        return;
      }

      setUsedRuleFallback(Boolean(data.usedRuleFallback));
      setFallbackReason(data.fallbackReason || null);
      setMaskedFieldsSummary(Array.isArray(data.maskedFieldsSummary) ? data.maskedFieldsSummary : []);
      setParseSource(data.source === "gemini-ai" ? "gemini" : "rule_fallback");

      if (data.results && Array.isArray(data.results)) {
        const drafts: EditableSmsDraft[] = data.results.map((r: SmsParseResult, idx: number) => {
          const verif =
            r.verification ||
            verifyParsedTransaction(r, r.rawText, transactions, data.results.slice(0, idx));
          return {
            ...r,
            draftId: `draft_${Date.now()}_${idx}`,
            decision: "pending",
            verification: verif,
          };
        });
        setParsedDrafts(drafts);
      }
    } catch (e) {
      console.error("SMS parser failed", e);
      setParseError("Network error while parsing SMS alerts.");
    } finally {
      setIsParsing(false);
    }
  };

  const handleUpdateDraft = (
    draftId: string,
    updates: Partial<Pick<EditableSmsDraft, "merchant" | "amount" | "date" | "category">>
  ) => {
    setParsedDrafts((prev) =>
      prev.map((item, idx) => {
        if (item.draftId !== draftId) return item;
        const merged: EditableSmsDraft = {
          ...item,
          ...updates,
        };
        const updatedVerification = verifyParsedTransaction(
          merged,
          merged.rawText,
          transactions,
          prev.slice(0, idx)
        );
        return {
          ...merged,
          verification: updatedVerification,
        };
      })
    );
  };

  const handleSetDecision = (draftId: string, decision: SuggestionStatus) => {
    setParsedDrafts((prev) =>
      prev.map((item) => (item.draftId === draftId ? { ...item, decision } : item))
    );
  };

  const handleAcceptAllClean = () => {
    setParsedDrafts((prev) =>
      prev.map((item) => {
        if (item.decision !== "pending") return item;
        const hasBlocker = item.verification.isMalformed || item.verification.isDuplicate;
        return hasBlocker ? item : { ...item, decision: "accepted" };
      })
    );
  };

  const handleSimulateIncomingAlert = () => {
    const merchants = [
      { name: "Swiggy Gourmet Bowl", amount: 480, tag: "weekend-hangout", cat: "Dining & Social", type: "Impulse Want" as const },
      { name: "Blue Tokai Coffee", amount: 380, tag: "specialty-coffee", cat: "Dining & Social", type: "Impulse Want" as const },
      { name: "Zepto 10-Min Munchies", amount: 520, tag: "quick-commerce", cat: "Quick Commerce & Groceries", type: "Impulse Want" as const },
    ];
    const pick = merchants[Math.floor(Math.random() * merchants.length)];
    const tx: Transaction = {
      id: "tx_sim_" + Date.now(),
      merchant: pick.name,
      amount: pick.amount,
      date: new Date().toISOString().split("T")[0],
      category: pick.cat as TransactionCategory,
      spendingType: pick.type,
      upiRef: "UPI" + Math.floor(1000000000 + Math.random() * 9000000000),
      bank: "Google Pay / HDFC Bank",
      triggerTag: pick.tag,
      rawSms: `Simulated debit: Paid Rs. ${pick.amount} to ${pick.name}`,
    };

    addBatchTransactions([tx]);
    setIncomingAlert(`Simulated debit captured: ${formatINR(pick.amount)} to ${pick.name}.`);
    confetti({ particleCount: 25, spread: 40, origin: { y: 0.2 } });
    setTimeout(() => setIncomingAlert(null), 4000);
  };

  const handleConfirmReviewedRecords = () => {
    const accepted = parsedDrafts.filter((d) => d.decision === "accepted");
    const rejected = parsedDrafts.filter((d) => d.decision === "rejected");
    if (accepted.length === 0 && rejected.length === 0) return;

    const validAccepted = accepted.filter(
      (r) => Number.isFinite(r.amount) && r.amount > 0 && !r.isSalaryCredit && !/\bsalary\b/i.test(r.rawText)
    );

    if (validAccepted.length > 0) {
      const newTransactions: Transaction[] = validAccepted.map((r, idx) => ({
        id: "tx_parsed_" + Date.now() + "_" + idx,
        merchant: r.merchant.trim() || "Merchant Transaction",
        amount: Math.round(r.amount),
        date: r.date,
        category: r.category,
        spendingType: r.spendingType,
        upiRef: r.upiRef,
        bank: r.bank,
        triggerTag: r.triggerTag,
        rawSms: r.rawText,
      }));
      addBatchTransactions(newTransactions);
    }

    // Record user decision + underlying data snapshot for audit trail
    for (const item of [...accepted, ...rejected]) {
      addAiSuggestion({
        feature: "sms_parser",
        title: `${item.merchant} — ${formatINR(item.amount)}`,
        summary: `${item.date} • ${item.category} • ${item.verification.isValid ? "Verified" : "Reviewed with warnings"}`,
        source: parseSource,
        status: item.decision,
        dataSnapshot: {
          merchant: item.merchant,
          amount: item.amount,
          date: item.date,
          category: item.category,
          isDuplicate: item.verification.isDuplicate,
          warnings: item.verification.warnings,
          maskedPreview: item.maskedRawText || "",
        },
      });
    }

    setIsCommitted(true);
    if (validAccepted.length > 0) {
      confetti({
        particleCount: 40,
        spread: 60,
        origin: { y: 0.6 },
        colors: ["#059669", "#0284C7", "#D97706"],
      });
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex sm:items-center sm:justify-end items-end bg-black/40 backdrop-blur-sm animate-fade-in">
      <div className="w-full sm:max-w-lg h-[92vh] sm:h-full bg-white border-t sm:border-t-0 sm:border-l border-slate-200 rounded-t-3xl sm:rounded-none shadow-2xl flex flex-col justify-between overflow-hidden animate-slide-up-mobile sm:animate-fade-in">
        {/* Mobile Drag Indicator Handle */}
        <div className="w-12 h-1.5 bg-slate-200 rounded-full mx-auto my-2.5 sm:hidden shrink-0" />

        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-emerald-50 text-emerald-700">
              <Smartphone className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 tracking-tight">
                Auto-Track Spends{" "}
                <span className="ml-1.5 text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                  Simulated
                </span>
              </h3>
              <p className="text-xs text-slate-500">Zero daily manual logging • Device sync &amp; monthly statements</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 transition-colors"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Live alert toast */}
        {incomingAlert && (
          <div className="mx-5 sm:mx-6 mt-3 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
            <Bell className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{incomingAlert}</span>
          </div>
        )}

        {/* Content body */}
        <div className="p-5 sm:p-6 flex-1 overflow-y-auto space-y-4">
          {/* Simple Consent Banner (Masking & Cloud AI permission) */}
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-start justify-between gap-3">
            <div className="text-[11px] text-slate-600 leading-snug">
              <strong className="text-slate-900">Privacy &amp; AI Consent:</strong>{" "}
              Account, card, UPI ID, PAN, and phone numbers are masked before leaving your device. Only merchant, amount, and date are sent when AI is allowed.
            </div>
            <button
              type="button"
              onClick={() => (aiConsentGranted ? revokeAiConsent() : grantAiConsent())}
              className={`px-2.5 py-1.5 rounded-lg text-[10px] font-mono font-bold shrink-0 transition-colors cursor-pointer ${
                aiConsentGranted
                  ? "bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100"
                  : "bg-slate-900 text-white hover:bg-black"
              }`}
            >
              {aiConsentGranted ? "Masked AI: ON" : "Allow Masked AI"}
            </button>
          </div>

          <div className="flex rounded-xl bg-slate-100 border border-slate-200 p-1 text-xs font-semibold">
            <button
              onClick={() => setActiveTab("auto-sync")}
              className={`flex-1 py-2 sm:py-1.5 rounded-lg transition-all min-h-[38px] ${
                activeTab === "auto-sync"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-500 hover:text-slate-900"
              }`}
            >
              1-Tap Auto-Sync
            </button>
            <button
              onClick={() => setActiveTab("statement")}
              className={`flex-1 py-2 sm:py-1.5 rounded-lg transition-all min-h-[38px] ${
                activeTab === "statement"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-500 hover:text-slate-900"
              }`}
            >
              Monthly e-Statement
            </button>
            <button
              onClick={() => setActiveTab("paste")}
              className={`flex-1 py-2 sm:py-1.5 rounded-lg transition-all min-h-[38px] ${
                activeTab === "paste"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-500 hover:text-slate-900"
              }`}
            >
              Paste SMS / Email
            </button>
          </div>

          {/* TAB 1: 1-Tap Auto-Sync */}
          {activeTab === "auto-sync" && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-900 flex items-center gap-2">
                    <Radio className="w-3 h-3 text-emerald-600 animate-pulse" />
                    Background Notification Listener
                  </span>
                  <span className="text-[10px] font-mono text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded font-bold">
                    Simulated
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  PocketSense monitors incoming UPI debits from Google Pay, PhonePe, and Cred silently in background. You never have to copy-paste SMS.
                </p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    onClick={handleSimulateIncomingAlert}
                    className="flex-1 py-2.5 sm:py-2 rounded-xl text-xs font-semibold bg-white border border-slate-200 hover:bg-slate-100 text-slate-800 transition-colors flex items-center justify-center gap-1.5 min-h-[44px] active:scale-98"
                  >
                    <Bell className="w-3.5 h-3.5 text-slate-500" />
                    <span>Test Incoming Alert</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleParseSms(RAW_SMS_SNIPPETS_DEMO)}
                    className="flex-1 py-2.5 sm:py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm flex items-center justify-center gap-1.5 transition-colors min-h-[44px] active:scale-98"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    <span>1-Tap Sync Spends</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <span className="text-[11px] text-slate-500 uppercase tracking-wider block font-semibold">
                  Recent Device Alerts Ready to Ingest:
                </span>
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {RAW_SMS_SNIPPETS_DEMO.slice(0, 5).map((snippet, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs flex flex-col gap-1.5"
                    >
                      <p className="font-mono text-slate-700 text-[11px] leading-relaxed">
                        {snippet}
                      </p>
                      <button
                        onClick={() => handleParseSms([snippet])}
                        className="self-start text-[11px] font-bold text-emerald-700 hover:text-emerald-800 flex items-center gap-1 min-h-[36px]"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>Classify Alert</span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: Monthly Statement */}
          {activeTab === "statement" && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex items-center gap-2">
                  <UploadCloud className="w-4 h-4 text-blue-600" />
                  <span className="font-bold text-xs text-slate-900">Once-A-Month Statement Drop</span>
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Drop your HDFC, ICICI, SBI or Axis e-statement (PDF or CSV) on payday. PocketSense configures your whole monthly budget in one shot with zero daily logging.
                </p>
                <button
                  type="button"
                  onClick={() => handleParseSms(RAW_SMS_SNIPPETS_DEMO)}
                  className="w-full py-3 sm:py-2.5 rounded-xl text-xs font-bold bg-slate-900 hover:bg-black text-white shadow-sm flex items-center justify-center gap-1.5 transition-all min-h-[44px] active:scale-98"
                >
                  <FileText className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Load Sample Monthly Statement</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 3: Advanced Paste Fallback */}
          {activeTab === "paste" && (
            <div className="space-y-3">
              <p className="text-[11px] text-slate-500">
                Optional fallback for custom text testing or non-Android devices:
              </p>
              <textarea
                rows={4}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder="Paste raw SMS text here..."
                className="w-full p-3.5 text-base sm:text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-emerald-500 transition-colors"
              />
              <button
                disabled={isParsing || !rawText.trim()}
                onClick={() => handleParseSms([rawText])}
                className="w-full py-3 sm:py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-40 flex items-center justify-center gap-2 shadow-sm transition-all min-h-[44px] active:scale-98"
              >
                {isParsing ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Parsing...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Parse Text</span>
                  </>
                )}
              </button>
            </div>
          )}

          {/* Error Banner */}
          {parseError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{parseError}</span>
            </div>
          )}

          {/* Fallback / Masking Banner */}
          {parsedDrafts.length > 0 && usedRuleFallback && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>Rule-Based Fallback Used</span>
              </div>
              {fallbackReason && <p className="text-[11px] text-amber-900">{fallbackReason}</p>}
            </div>
          )}

          {parsedDrafts.length > 0 && maskedFieldsSummary.length > 0 && (
            <div className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] font-mono text-emerald-900 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>Masked before parsing: {maskedFieldsSummary.join(", ")}</span>
            </div>
          )}

          {/* Parsed Output + Verification + Confirm/Reject Review */}
          {parsedDrafts.length > 0 && (
            <div className="space-y-3 pt-3 border-t border-slate-200">
              <div className="flex items-center justify-between gap-2 text-xs font-mono text-slate-600 flex-wrap">
                <span>Review Extracted ({parsedDrafts.length})</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleAcceptAllClean}
                    disabled={isCommitted}
                    className="px-2 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 hover:bg-emerald-100 text-[10px] font-bold disabled:opacity-50 cursor-pointer"
                  >
                    Accept Clean Records
                  </button>
                </div>
              </div>

              <div className="space-y-2.5 max-h-72 overflow-y-auto">
                {parsedDrafts.map((item) => {
                  const v = item.verification;
                  const hasWarning =
                    v.isMalformed ||
                    v.amountMismatch ||
                    v.dateMismatch ||
                    v.merchantMismatch ||
                    v.isDuplicate;
                  return (
                    <div
                      key={item.draftId}
                      className={`p-3.5 rounded-xl border space-y-2 ${
                        item.decision === "rejected"
                          ? "bg-slate-50/60 border-slate-200 opacity-65"
                          : hasWarning
                          ? "bg-amber-50/40 border-amber-300"
                          : "bg-slate-50 border-slate-200"
                      }`}
                    >
                      {/* Verification Badges */}
                      <div className="flex items-center gap-1.5 flex-wrap text-[10px] font-mono">
                        <span
                          className={`px-1.5 py-0.5 rounded border font-semibold ${
                            v.amountVerified
                              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                              : "bg-rose-50 border-rose-200 text-rose-800"
                          }`}
                        >
                          {v.isMalformed
                            ? "Malformed Amount"
                            : v.amountVerified
                            ? "Amount ✓"
                            : "Amount Mismatch"}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded border font-semibold ${
                            v.dateVerified
                              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                              : v.dateAssumedToday
                              ? "bg-amber-50 border-amber-200 text-amber-800"
                              : "bg-rose-50 border-rose-200 text-rose-800"
                          }`}
                        >
                          {v.dateVerified
                            ? "Date ✓"
                            : v.dateAssumedToday
                            ? "Date Assumed Today"
                            : "Date Mismatch"}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded border font-semibold ${
                            v.merchantVerified
                              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                              : "bg-rose-50 border-rose-200 text-rose-800"
                          }`}
                        >
                          {v.merchantVerified ? "Merchant ✓" : "Merchant Mismatch"}
                        </span>
                        {v.isDuplicate && (
                          <span className="px-1.5 py-0.5 rounded border bg-rose-50 border-rose-300 text-rose-800 font-bold">
                            Duplicate Flagged
                          </span>
                        )}
                      </div>

                      {/* Warnings explanation */}
                      {v.warnings.length > 0 && (
                        <ul className="text-[11px] text-amber-900 bg-amber-50/90 border border-amber-200 rounded-lg px-2.5 py-1.5 space-y-0.5">
                          {v.warnings.map((w, i) => (
                            <li key={i}>• {w}</li>
                          ))}
                        </ul>
                      )}

                      {/* Editable Merchant, Amount, Date, Category */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                        <input
                          type="text"
                          disabled={isCommitted}
                          value={item.merchant}
                          onChange={(e) =>
                            handleUpdateDraft(item.draftId, { merchant: e.target.value })
                          }
                          aria-label="Merchant name"
                          className="sm:col-span-2 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 font-semibold text-slate-900"
                        />
                        <input
                          type="number"
                          min={0}
                          disabled={isCommitted}
                          value={Number.isFinite(item.amount) ? item.amount : 0}
                          onChange={(e) =>
                            handleUpdateDraft(item.draftId, {
                              amount: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          aria-label="Amount INR"
                          className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 font-mono font-bold text-slate-900"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                        <input
                          type="date"
                          disabled={isCommitted}
                          value={item.date}
                          onChange={(e) =>
                            handleUpdateDraft(item.draftId, { date: e.target.value })
                          }
                          aria-label="Transaction date"
                          className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 font-mono text-slate-700"
                        />
                        <select
                          disabled={isCommitted}
                          value={item.category}
                          onChange={(e) =>
                            handleUpdateDraft(item.draftId, {
                              category: e.target.value as TransactionCategory,
                            })
                          }
                          aria-label="Transaction category"
                          className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700"
                        >
                          {CATEGORY_OPTIONS.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Original message snippet & Accept / Reject controls */}
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className="text-[10px] font-mono text-slate-500 truncate max-w-[55%]">
                          Raw: {item.rawText}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={isCommitted}
                            onClick={() => handleSetDecision(item.draftId, "accepted")}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 border transition-colors cursor-pointer ${
                              item.decision === "accepted"
                                ? "bg-emerald-600 text-white border-emerald-600"
                                : "bg-white text-slate-700 border-slate-200 hover:border-emerald-400"
                            }`}
                          >
                            <Check className="w-3 h-3" />
                            <span>Accept</span>
                          </button>
                          <button
                            type="button"
                            disabled={isCommitted}
                            onClick={() => handleSetDecision(item.draftId, "rejected")}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 border transition-colors cursor-pointer ${
                              item.decision === "rejected"
                                ? "bg-rose-600 text-white border-rose-600"
                                : "bg-white text-slate-700 border-slate-200 hover:border-rose-400"
                            }`}
                          >
                            <X className="w-3 h-3" />
                            <span>Reject</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <button
                disabled={
                  isCommitted ||
                  !parsedDrafts.some(
                    (d) => d.decision === "accepted" || d.decision === "rejected"
                  )
                }
                onClick={handleConfirmReviewedRecords}
                className={`w-full py-3 sm:py-2.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 min-h-[48px] active:scale-98 disabled:opacity-45 ${
                  isCommitted
                    ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                    : "bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm cursor-pointer"
                }`}
              >
                {isCommitted ? (
                  <>
                    <CheckCircle className="w-4 h-4 text-emerald-700" />
                    <span>Review Recorded &amp; Saved</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4" />
                    <span>
                      Confirm &amp; Save (
                      {parsedDrafts.filter((d) => d.decision === "accepted").length} Accept,{" "}
                      {parsedDrafts.filter((d) => d.decision === "rejected").length} Reject)
                    </span>
                  </>
                )}
              </button>
            </div>
          )}

          {/* Compact Suggestion History Toggle */}
          <div className="pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setShowHistory(!showHistory)}
              className="w-full flex items-center justify-between text-[11px] font-mono text-slate-600 hover:text-slate-900 py-1 cursor-pointer"
            >
              <span className="flex items-center gap-1.5 font-semibold">
                <History className="w-3.5 h-3.5 text-slate-500" />
                <span>Suggestion Review History ({aiSuggestionHistory.length})</span>
              </span>
              <span>{showHistory ? "Hide ▴" : "Show ▾"}</span>
            </button>
            {showHistory && (
              <div className="mt-2 space-y-1.5 max-h-40 overflow-y-auto">
                {aiSuggestionHistory.length === 0 ? (
                  <p className="text-[11px] text-slate-500">No reviewed suggestions recorded yet.</p>
                ) : (
                  aiSuggestionHistory.slice(0, 12).map((entry) => (
                    <div
                      key={entry.id}
                      className="p-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{entry.title}</div>
                        <div className="text-[10px] font-mono text-slate-500 truncate">
                          {entry.summary} • {entry.source === "gemini" ? "Gemini" : "Rule Fallback"}
                        </div>
                      </div>
                      <span
                        className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border shrink-0 ${
                          entry.status === "accepted"
                            ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                            : entry.status === "rejected"
                            ? "bg-rose-50 border-rose-200 text-rose-800"
                            : "bg-amber-50 border-amber-200 text-amber-800"
                        }`}
                      >
                        {entry.status.toUpperCase()}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 py-3.5 border-t border-slate-200 bg-slate-50/70 text-[11px] text-slate-500 flex items-center justify-between font-mono">
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>Client-side non-custodial</span>
          </span>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-900 transition-colors p-1">
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
