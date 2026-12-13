import { z } from "zod";
import { CalendarEvent, FinancialMemoryProfile, GoalJar, Transaction } from "@/types";

export const LiveTransactionSchema = z.object({
  id: z.string().max(80),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amount: z.number().finite().min(0).max(1_000_000_000),
  merchant: z.string().max(120),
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
  ]),
  bank: z.string().max(60).optional(),
  triggerTag: z.string().max(60).optional(),
});

export const LiveCalendarEventSchema = z.object({
  id: z.string().max(80),
  title: z.string().max(120),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  budget: z.number().finite().min(0).max(1_000_000_000),
  category: z.enum(["birthday", "wedding", "party", "autopay", "payday"]),
  isPreLocked: z.boolean(),
  isPaid: z.boolean().optional(),
  notes: z.string().max(240).optional(),
  collisionWarning: z.string().max(240).optional(),
});

export const LiveGoalJarSchema = z.object({
  id: z.string().max(80),
  title: z.string().max(100),
  targetAmount: z.number().finite().min(1).max(1_000_000_000),
  currentAmount: z.number().finite().min(0).max(1_000_000_000),
  deadline: z.string().max(40).optional(),
  category: z.enum(["Travel", "Tech", "Wealth", "Emergency", "Lifestyle"]).optional(),
});

export const ClientFinancialStateSchema = z.object({
  monthlySalary: z.number().finite().min(1).max(1_000_000_000),
  fixedEssentials: z.number().finite().min(0).max(1_000_000_000),
  salaryCreditDay: z.number().int().min(1).max(31),
  creditCardDues: z.number().finite().min(0).max(1_000_000_000),
  totalLinkedBankCash: z.number().finite().min(0).max(1_000_000_000).optional().default(0),
  transactions: z.array(LiveTransactionSchema).max(200),
  calendarEvents: z.array(LiveCalendarEventSchema).max(100),
  goals: z.array(LiveGoalJarSchema).max(30),
});

export type ClientFinancialState = z.infer<typeof ClientFinancialStateSchema>;

/**
 * Builds a sanitized, live state snapshot from client `FinancialMemoryProfile` + `Transaction[]`
 * (deliberately strips `rawSms` and `upiRef` so raw message text never leaks into `/api/coach`).
 */
export function buildSanitizedClientState(
  profile: FinancialMemoryProfile,
  transactions: Transaction[]
): ClientFinancialState {
  return {
    monthlySalary: profile.monthlySalary || 75000,
    fixedEssentials: profile.fixedEssentials ?? 32000,
    salaryCreditDay: Math.min(31, Math.max(1, Math.round(profile.salaryCreditDay || 1))),
    creditCardDues: profile.creditCardDues ?? 0,
    totalLinkedBankCash: profile.totalLinkedBankCash ?? 48500,
    transactions: (transactions || []).slice(0, 200).map((t) => ({
      id: t.id,
      date: /^\d{4}-\d{2}-\d{2}$/.test(t.date) ? t.date : new Date().toISOString().split("T")[0],
      amount: Math.max(0, Number(t.amount) || 0),
      merchant: (t.merchant || "Merchant").slice(0, 120),
      category: t.category,
      spendingType: t.spendingType,
      bank: t.bank?.slice(0, 60),
      triggerTag: t.triggerTag?.slice(0, 60),
    })),
    calendarEvents: ((profile.calendarEvents || []) as CalendarEvent[]).slice(0, 100).map((e) => ({
      id: e.id,
      title: e.title.slice(0, 120),
      date: e.date,
      budget: Math.max(0, Number(e.budget) || 0),
      category: e.category,
      isPreLocked: Boolean(e.isPreLocked),
      isPaid: Boolean(e.isPaid),
      notes: e.notes?.slice(0, 240),
      collisionWarning: e.collisionWarning?.slice(0, 240),
    })),
    goals: ((profile.goals || []) as GoalJar[]).slice(0, 30).map((g) => ({
      id: g.id,
      title: g.title.slice(0, 100),
      targetAmount: Math.max(1, Number(g.targetAmount) || 1),
      currentAmount: Math.max(0, Number(g.currentAmount) || 0),
      deadline: g.deadline?.slice(0, 40),
      category: g.category,
    })),
  };
}
