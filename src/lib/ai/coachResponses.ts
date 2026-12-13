/**
 * PocketSense AI - Coach Response Shape & Plain-Language Jargon Translator
 * All coach calculations, presets, and verdicts come from live tool-grounded Pay Guard logic.
 */

export interface CoachAnswer {
  id: string;
  question: string;
  category: "dinner" | "investing" | "banking" | "cards" | "goals" | "shopping" | "general";
  directAnswer: string;
  bulletPoints: string[];
  actionPill: string;
  actionTone: "green" | "amber" | "rose" | "blue";
  concreteAction: string;
  simplerOneLiner: string;
}

/**
 * Auto-Translator: Replaces finance jargon with everyday synonyms.
 */
export function translateFinanceJargon(text: string): string {
  if (!text) return "";
  return text
    .replace(/\bdiscretionary\b/gi, "Extra Spend")
    .replace(/\bcommitted obligations\b|\bfixed obligations\b|\bcommitted\b/gi, "Fixed Bills")
    .replace(/\brunway\b/gi, "Cash Left")
    .replace(/\bpacing\b/gi, "Spend Speed")
    .replace(/\bliquid \/ arbitrage fund\b|\barbitrage fund\b|\bliquid fund\b/gi, "Instant Safe")
    .replace(/\binflation hedge\b|\binflation\b/gi, "Price Rise")
    .replace(/\basset allocation\b|\bdiversification\b|\bdiversify\b/gi, "Money Mix")
    .replace(/\bvolatility\b|\bvolatile\b/gi, "Price Swings")
    .replace(/\bcompounding\b|\bcompound\b/gi, "Growth")
    .replace(/\be-mandate\b/gi, "Auto-Save")
    .replace(/\bcorpus\b/gi, "Total Saved")
    .replace(/\bprincipal\b/gi, "Base Cash")
    .replace(/\bliquidity\b/gi, "Quick Cash")
    .replace(/\bp\.a\.\b|\byield\b/gi, "/ yr")
    .replace(/\bexpense ratio\b/gi, "fund fee")
    .replace(/\bdepreciation\b/gi, "falling rupee value");
}
