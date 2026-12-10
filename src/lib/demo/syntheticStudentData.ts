import { FinancialMemoryProfile, GoalJar, SpendingTrap, Transaction, CalendarEvent } from "@/types";
import {
  buildRelativeDemoCalendarEvents,
  calculateDaysToPayday,
  formatLocalDateISO,
} from "@/lib/finance/safePool";

function relativePastCycleDate(daysAgo: number): string {
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth(), Math.max(1, now.getDate() - daysAgo));
  return formatLocalDateISO(target);
}

function relativeFutureShortDate(daysAhead: number): string {
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysAhead);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${String(target.getDate()).padStart(2, "0")}-${months[target.getMonth()]}-${target.getFullYear()}`;
}

export const INITIAL_CALENDAR_EVENTS: CalendarEvent[] = buildRelativeDemoCalendarEvents();

export const INITIAL_GOAL_JARS: GoalJar[] = [
  {
    id: "goal_iphone",
    title: "New iPhone",
    targetAmount: 80000,
    currentAmount: 42000,
    deadline: "2027-10-15",
    emoji: "📱",
    category: "Tech",
    color: "#3B82F6", // Blue
    totalSavedFromNudges: 14000,
  },
  {
    id: "goal_gold",
    title: "24K Gold",
    targetAmount: 120000,
    currentAmount: 68000,
    deadline: "2027-12-31",
    emoji: "🪙",
    category: "Wealth",
    color: "#F59E0B", // Gold / Amber
    totalSavedFromNudges: 22000,
  },
  {
    id: "goal_headphones",
    title: "Noise-Cancelling Headphones",
    targetAmount: 22000,
    currentAmount: 14500,
    deadline: "2027-03-31",
    emoji: "🎧",
    category: "Tech",
    color: "#8B5CF6", // Violet
    totalSavedFromNudges: 6800,
  },
  {
    id: "goal_emergency_shield",
    title: "3-Month Emergency Shield",
    targetAmount: 90000,
    currentAmount: 55000,
    deadline: "2027-06-30",
    emoji: "🛡️",
    category: "Emergency",
    color: "#10B981", // Emerald
    totalSavedFromNudges: 12500,
  },
];

export const INITIAL_SPENDING_TRAPS: SpendingTrap[] = [
  {
    id: "trap_weekend_socials",
    title: "Weekend Social Splurge",
    pattern: "Friday/Saturday dining and craft beer bills exceeding ₹3,000 per outing",
    frequencyMonthly: 4,
    estimatedMonthlyBurn: 14000,
    emoji: "🍻",
    severity: "high",
    coachAdvice:
      "Pre-set a ₹1,800 Extra Spend UPI cap before heading out. Split rounds upfront rather than floating the whole table card.",
  },
  {
    id: "trap_quick_commerce",
    title: "10-Minute Cart Creep",
    pattern: "Frequent Blinkit/Zepto gourmet snacks and beverage orders placed 4-5 times a week",
    frequencyMonthly: 18,
    estimatedMonthlyBurn: 6500,
    emoji: "🛍️",
    severity: "medium",
    coachAdvice:
      "Batch your weekly household groceries every Sunday. Individual ₹300-₹450 impulse carts quietly burn 15% of your Cash Left.",
  },
  {
    id: "trap_specialty_coffee",
    title: "Specialty Coffee Blindspot",
    pattern: "₹380-₹450 daily specialty pour-overs and cafe coworking sessions",
    frequencyMonthly: 16,
    estimatedMonthlyBurn: 6400,
    emoji: "☕",
    severity: "medium",
    coachAdvice:
      "Invest in an Aeropress or French Press for weekdays. Reserve third-wave cafe visits for dedicated deep-work sessions or social meets.",
  },
];

export const SYNTHETIC_TRANSACTIONS: Transaction[] = [
  {
    id: "tx_01",
    date: relativePastCycleDate(9),
    time: "08:30",
    amount: 20000,
    merchant: "Apartment Rent Transfer",
    rawSms: "Debited Rs. 20000.00 from HDFC Bank A/C **4412 to RAJESH (LANDLORD) on 01-Nov-2026. Ref: 6311029381.",
    category: "Rent & Fixed Utilities",
    spendingType: "Survival Need",
    upiRef: "6311029381",
    bank: "HDFC Bank",
    notes: "Monthly 2BHK flat rent share",
  },
  {
    id: "tx_02",
    date: relativePastCycleDate(9),
    time: "10:00",
    amount: 8000,
    merchant: "Nifty 50 Index Mutual Fund SIP",
    rawSms: "Auto-debit of INR 8000.00 from HDFC Bank A/C **4412 for ZERODHA COIN SIP on 01-Nov-2026. Ref: 6311440192.",
    category: "Investments & SIPs",
    spendingType: "Survival Need",
    upiRef: "6311440192",
    bank: "HDFC Bank",
    notes: "Automated wealth accumulation",
  },
  {
    id: "tx_03",
    date: relativePastCycleDate(8),
    time: "09:15",
    amount: 420,
    merchant: "Blue Tokai Coffee Roasters",
    rawSms: "Paid Rs. 420.00 to BLUE TOKAI via GPay on 02-Nov-2026. Ref: 6312458921. Specialty pour-over.",
    category: "Dining & Social",
    spendingType: "Impulse Want",
    upiRef: "6312458921",
    bank: "Google Pay",
    triggerTag: "specialty-coffee",
    opportunityCostEquivalent: "Could fund 0.3% of Japan Trip Jar",
  },
  {
    id: "tx_04",
    date: relativePastCycleDate(7),
    time: "20:30",
    amount: 680,
    merchant: "Zepto 10-Min Gourmet Munchies",
    rawSms: "Paid Rs. 680.00 to ZEPTO QUICK via PhonePe on 03-Nov-2026 20:30. Ref: 6313498112",
    category: "Quick Commerce & Groceries",
    spendingType: "Impulse Want",
    upiRef: "6313498112",
    bank: "PhonePe",
    triggerTag: "quick-commerce",
  },
  {
    id: "tx_05",
    date: relativePastCycleDate(6),
    time: "09:45",
    amount: 450,
    merchant: "Uber Premier to Tech Park",
    rawSms: "Sent Rs. 450.00 to UBER INDIA on 04-Nov-2026. UPI Ref: 6314872134",
    category: "Commute & Rides",
    spendingType: "Survival Need",
    upiRef: "6314872134",
    bank: "HDFC Bank",
  },
  {
    id: "tx_06",
    date: relativePastCycleDate(5),
    time: "00:05",
    amount: 1199,
    merchant: "Cult.fit Elite Gym Membership",
    rawSms: "Auto-debit of INR 1199.00 from ICICI CC ending 8810 on 05-Nov-2026 for CULT.FIT. Ref: 6315998124",
    category: "Health & Wellness",
    spendingType: "Survival Need",
    upiRef: "6315998124",
    bank: "ICICI Bank",
  },
  {
    id: "tx_07",
    date: relativePastCycleDate(4),
    time: "21:30",
    amount: 3450,
    merchant: "Toit Microbrewery - Friday Team Split",
    rawSms: "Paid Rs. 3450.00 to TOIT BREWERY on 06-Nov-2026 via Cred UPI. Ref: 6316223401",
    category: "Dining & Social",
    spendingType: "Impulse Want",
    upiRef: "6316223401",
    bank: "Cred UPI",
    triggerTag: "weekend-hangout",
    opportunityCostEquivalent: "Costs 6.2 days of your daily safe Extra Spend limit",
  },
  {
    id: "tx_08",
    date: relativePastCycleDate(4),
    time: "14:00",
    amount: 4000,
    merchant: "Monthly Cook & Maid Salary",
    rawSms: "Sent Rs. 4000.00 to REKHA (COOK) via GPay on 07-Nov-2026. Ref: 6317109283.",
    category: "Rent & Fixed Utilities",
    spendingType: "Survival Need",
    upiRef: "6317109283",
    bank: "Google Pay",
  },
  {
    id: "tx_09",
    date: relativePastCycleDate(3),
    time: "17:15",
    amount: 2990,
    merchant: "Zara Autumn Weekend Cart",
    rawSms: "Txn of INR 2990.00 on ICICI CC ending 8810 at ZARA INDIA on 08-Nov-2026. Ref: 6318334912",
    category: "Shopping & Gear",
    spendingType: "Impulse Want",
    upiRef: "6318334912",
    bank: "ICICI Bank",
    triggerTag: "lifestyle-creep",
    opportunityCostEquivalent: "Equal to 2.5% of your MacBook Pro goal",
  },
  {
    id: "tx_10",
    date: relativePastCycleDate(2),
    time: "09:00",
    amount: 380,
    merchant: "Third Wave Coffee - Cold Brew",
    rawSms: "Paid Rs. 380.00 to THIRD WAVE COFFEE on 09-Nov-2026. Ref: 6319448102",
    category: "Dining & Social",
    spendingType: "Impulse Want",
    upiRef: "6319448102",
    bank: "HDFC Bank",
    triggerTag: "specialty-coffee",
  },
  {
    id: "tx_11",
    date: relativePastCycleDate(2),
    time: "01:10",
    amount: 499,
    merchant: "Apple One Family Bundle",
    rawSms: "Auto-debit of INR 499.00 from HDFC A/C **4412 for APPLE.COM/BILL on 10-Nov-2026. Ref: 6320556190",
    category: "Subscriptions & Cloud",
    spendingType: "Silent Subscription Leak",
    upiRef: "6320556190",
    bank: "HDFC Bank",
  },
  {
    id: "tx_12",
    date: relativePastCycleDate(1),
    time: "20:45",
    amount: 850,
    merchant: "Swiggy Gourmet Sushi Bowl",
    rawSms: "Paid Rs. 850.00 to SWIGGY via PhonePe on 11-Nov-2026. Ref: 6321667281",
    category: "Dining & Social",
    spendingType: "Impulse Want",
    upiRef: "6321667281",
    bank: "PhonePe",
    triggerTag: "weekend-hangout",
  },
  {
    id: "tx_13",
    date: relativePastCycleDate(1),
    time: "11:30",
    amount: 620,
    merchant: "Nature's Basket Organic Groceries",
    rawSms: "Paid Rs. 620.00 to NATURES BASKET on 12-Nov-2026. Ref: 6322778392",
    category: "Quick Commerce & Groceries",
    spendingType: "Survival Need",
    upiRef: "6322778392",
    bank: "ICICI Bank",
  },
  {
    id: "tx_14",
    date: relativePastCycleDate(0),
    time: "19:00",
    amount: 450,
    merchant: "Uber Ride Home in Peak Traffic",
    rawSms: "Paid Rs. 450.00 to UBER INDIA on 13-Nov-2026. Ref: 6323889403",
    category: "Commute & Rides",
    spendingType: "Survival Need",
    upiRef: "6323889403",
    bank: "Google Pay",
  },
  {
    id: "tx_15",
    date: relativePastCycleDate(0),
    time: "14:15",
    amount: 420,
    merchant: "Blue Tokai Flat White & Cookie",
    rawSms: "Paid Rs. 420.00 to BLUE TOKAI on 14-Nov-2026. Ref: 6324990514",
    category: "Dining & Social",
    spendingType: "Impulse Want",
    upiRef: "6324990514",
    bank: "HDFC Bank",
    triggerTag: "specialty-coffee",
  },
];

export const SYNTHETIC_DEMO_PROFILE: FinancialMemoryProfile = {
  userName: "Rohan Mehta",
  role: "Senior Product Designer (Age 26)",
  monthlySalary: 75000,
  fixedEssentials: 32000, // Rent 20k + SIP 8k + Cook/Maid 4k
  salaryCreditDay: 1,
  daysInMonth: calculateDaysToPayday(1).totalDaysInCycle,
  currentDayOfMonth: calculateDaysToPayday(1).cycleDay,
  useRealCalendarDate: true,
  disciplineStreak: 5,
  totalSavedToJars: 27100,
  isAutoPayPaused: true,
  creditCardDues: 17908,
  totalLinkedBankCash: 48500,
  calendarEvents: INITIAL_CALENDAR_EVENTS,
  vulnerabilityZones: [
    "Friday & Saturday night bistro/craft beer tabs exceeding ₹2,500",
    "Daily ₹420 third-wave coffee habits",
    "Quick-commerce micro-deliveries (Zepto/Blinkit) on work evenings",
    "Flash sales on tech gadgets & fast fashion carts",
  ],
  activeTraps: INITIAL_SPENDING_TRAPS,
  goals: INITIAL_GOAL_JARS,
  knownMerchants: {
    "Blue Tokai Coffee Roasters": { category: "Dining & Social", type: "Impulse Want" },
    "Toit Microbrewery - Friday Team Split": { category: "Dining & Social", type: "Impulse Want" },
    "Zepto 10-Min Gourmet Munchies": { category: "Quick Commerce & Groceries", type: "Impulse Want" },
    "Cult.fit Elite Gym Membership": { category: "Health & Wellness", type: "Survival Need" },
    "Apartment Rent Transfer": { category: "Rent & Fixed Utilities", type: "Survival Need" },
    "Nifty 50 Index Mutual Fund SIP": { category: "Investments & SIPs", type: "Survival Need" },
    "Zara Autumn Weekend Cart": { category: "Shopping & Gear", type: "Impulse Want" },
    "Apple One Family Bundle": { category: "Subscriptions & Cloud", type: "Silent Subscription Leak" },
  },
  pastImpulseDecisions: [
    {
      id: "impulse_01",
      timestamp: "2026-11-10T20:30:00Z",
      prompt: "Can I buy a ₹14,990 mechanical watch on sale?",
      amount: 14990,
      merchant: "Tissot Flash Sale",
      verdict: "BLOCKED",
      actionTaken: "skipped_and_saved",
      amountSaved: 14990,
      targetGoalJarId: "goal_japan_trip",
    },
    {
      id: "impulse_02",
      timestamp: "2026-11-12T19:00:00Z",
      prompt: "Should I book a ₹4,500 weekend staycation?",
      amount: 4500,
      merchant: "Weekend Resort Stay",
      verdict: "BLOCKED",
      actionTaken: "skipped_and_saved",
      amountSaved: 3000,
      targetGoalJarId: "goal_macbook",
    },
  ],
};

export const RAW_SMS_SNIPPETS_DEMO = [
  `Salary of INR 75,000.00 credited to HDFC Bank A/C **4412 on 01-Nov-2026 by TECH CORP PVT LTD. Ref: 9921440123.`,
  `Debited Rs. 20000.00 from HDFC Bank A/C **4412 to RAJESH (RENT) on 01-Nov-2026. Ref: 6311029381`,
  `Auto-debit of INR 8000.00 from HDFC Bank A/C **4412 for ZERODHA MUTUAL FUND SIP on 01-Nov-2026. Ref: 6311440192`,
  `Sent Rs. 4000.00 to REKHA (COOK) via GPay on 07-Nov-2026. Ref: 6317109283.`,
  `Paid Rs. 3,450.00 to TOIT BREWERY on 06-Nov-2026 via Cred UPI. Ref: 6316223401`,
  `Paid Rs. 420.00 to BLUE TOKAI via GPay on 02-Nov-2026. Ref: 6312458921. Pour-over.`,
  `Paid Rs. 680.00 to ZEPTO QUICK via PhonePe on 03-Nov-2026. Ref: 6313498112`,
  `Auto-debit of INR 499.00 from HDFC A/C **4412 for APPLE.COM/BILL on 10-Nov-2026. Ref: 6320556190`,
  `Txn of INR 2990.00 on ICICI CC ending 8810 at ZARA INDIA on 08-Nov-2026. Ref: 6318334912`,
  `Paid Rs. 850.00 to SWIGGY via PhonePe on 11-Nov-2026. Ref: 6321667281`,
];

export const MULTI_BANK_SMS_FEED_DEMO = [
  // HDFC Bank Salary & Balance Alert
  `HDFC Bank: Salary of INR 75,000.00 credited to A/C **4412 on 01-Nov-2026 by TECH CORP PVT LTD. Avail Bal: INR 28,400.00. Ref: 9921440123.`,
  // SBI Secondary Account & UPI Debit
  `SBI UPI: Rs 1,450.00 debited from A/C **9012 to DMART SUPERSTORE on 11-Nov-2026. Avail Bal: Rs 14,800.00. Ref: 6322998811.`,
  // ICICI Amazon Pay Credit Card Statement Due
  `ICICI Bank Credit Card ending 8810: Total Amt Due is INR 16,200.00, Min Amt Due INR 1,600.00. Payment Due Date: 22-Nov-2026. Avoid 42% APR charges.`,
  // HDFC Millennia Credit Card Bill Due
  `HDFC Bank Card ending 3321: Total Due INR 12,800.00 by 26-Nov-2026. Pay full bill to prevent interest fee. Ref: CC332199.`,
  // Axis Bank Fixed Deposit (FD)
  `Axis Bank: Your Fixed Deposit No. **7721 of INR 50,000.00 @ 6.85% / yr is active. Quarterly interest accrued INR 856. Maturity date: 15-Oct-2027.`,
  // UTI Nifty 50 Index Fund SIP
  `BSE StAR MF: Auto-debit of INR 8,000.00 for UTI NIFTY 50 INDEX FUND DIRECT-GROWTH executed on 01-Nov-2026. Current Portfolio NAV Value: INR 45,200.00.`,
  // PhonePe UPI Spend with Spare Change Round-up
  `PhonePe: Paid Rs. 165.00 to CHAI POINT on 13-Nov-2026. Rs. 35.00 spare change rounded-up and added to Vault Jar. Ref: 6323110022.`,
  // Google Pay UPI Spend with Spare Change Round-up
  `Google Pay: Sent Rs. 420.00 to BLUE TOKAI on 14-Nov-2026. Rs. 80.00 spare change round-up deposited. Ref: 6324221133.`,
  // Rent Transfer
  `Debited Rs. 20,000.00 from HDFC Bank A/C **4412 to RAJESH (APARTMENT RENT) on 01-Nov-2026. Ref: 6311029381.`,
  // Quick Commerce Zepto
  `Paid Rs. 680.00 to ZEPTO QUICK via PhonePe on 03-Nov-2026 from SBI A/C **9012. Ref: 6313498112.`,
];

export const INITIAL_MONEY_BRAIN_DATA = {
  totalBankCash: 43200, // HDFC 28,400 + SBI 14,800
  totalCreditCardBills: 29000, // ICICI CC 16,200 + HDFC CC 12,800
  trueSafeToSpendCash: 14200, // 43,200 - 29,000 = 14,200
  totalInvestments: 95200, // Axis FD 50,000 + UTI Nifty 50 Index Fund 45,200
  roundUpTotal: 2150,
  roundUpTransactionsCount: 28,
  bankBadges: [
    {
      id: "acc_hdfc",
      bankName: "HDFC Bank",
      accountType: "Salary" as const,
      accountNumber: "**4412",
      balance: 28400,
      color: "#059669",
    },
    {
      id: "acc_sbi",
      bankName: "SBI Account",
      accountType: "UPI Stash" as const,
      accountNumber: "**9012",
      balance: 14800,
      color: "#0284C7",
    },
  ],
  cardBadges: [
    {
      id: "card_icici",
      cardName: "Amazon Pay Card",
      bank: "ICICI Bank",
      last4: "8810",
      totalDue: 16200,
      minDue: 1600,
      dueDate: relativeFutureShortDate(4),
      daysUntilDue: 4,
      color: "#E11D48",
    },
    {
      id: "card_hdfc",
      cardName: "Millennia Credit Card",
      bank: "HDFC Bank",
      last4: "3321",
      totalDue: 12800,
      minDue: 1280,
      dueDate: relativeFutureShortDate(7),
      daysUntilDue: 8,
      color: "#E11D48",
    },
  ],
  investmentBadges: [
    {
      id: "inv_axis_fd",
      name: "Emergency Reserve FD",
      type: "FD" as const,
      institution: "Axis Bank",
      amount: 50000,
      rateOrCagr: "6.85% / yr",
      status: "Maturing Oct 2027",
      color: "#8B5CF6",
    },
    {
      id: "inv_uti_nifty",
      name: "Nifty 50 Index Fund",
      type: "Index Fund" as const,
      institution: "UTI Mutual Fund",
      amount: 45200,
      rateOrCagr: "~12.8% CAGR",
      status: "Active SIP (₹8k/mo)",
      color: "#10B981",
    },
  ],
  rawSmsFeed: MULTI_BANK_SMS_FEED_DEMO,
};

export const PORTFOLIO_RISK_PRESETS = {
  inflation_trap: {
    key: "inflation_trap" as const,
    name: "Scattered FDs / Inflation Trap",
    flagColor: "yellow" as const,
    flagLabel: "Inflation Drag Alert",
    tagline: "Your money is safe, but losing purchasing power every year",
    trueCashModifier: 14200,
    creditCardTotal: 12000,
    idleCash: 14800,
    fdTotal: 50000,
    adviceBullets: [
      "You have ₹50,000 locked in 6.85% FDs. After 30% slab taxes (~4.8% net return), inflation (5.5%) quietly eats away your purchasing power each year.",
      "Smart Action: Move ₹5,000/month of idle SBI cash into a Nifty 50 Index Fund SIP, while keeping 3 months of fixed bills in your emergency FD helmet.",
    ],
  },
  debt_danger: {
    key: "debt_danger" as const,
    name: "Multi-Card Debt Danger",
    flagColor: "red" as const,
    flagLabel: "Critical Debt Trap",
    tagline: "Upcoming card bills are 39% of your salary • 42% APR risk",
    trueCashModifier: -600, // Deficit scenario
    creditCardTotal: 43800,
    idleCash: 43200,
    fdTotal: 50000,
    adviceBullets: [
      "Heads up: ICICI + HDFC credit card bills total ₹29,000 due in 4–8 days. Paying only minimum dues will trigger toxic ~42% / yr interest (₹1,100/mo fees).",
      "Immediate Action: Clear the ₹16,200 ICICI bill immediately using HDFC liquid balance before committing any new money to Extra Spend shopping or SIPs.",
    ],
  },
  balanced_autopilot: {
    key: "balanced_autopilot" as const,
    name: "Balanced Autopilot",
    flagColor: "green" as const,
    flagLabel: "Optimal Wealth Mode",
    tagline: "Zero high-interest debt • Guaranteed emergency shield + 12% Growth",
    trueCashModifier: 24200,
    creditCardTotal: 6500,
    idleCash: 30700,
    fdTotal: 50000,
    adviceBullets: [
      "Perfect health: Credit card balances are fully auto-paid on statement dates with zero interest. 3 months of emergency expenses safely protected in FD.",
      "Wealth compounding: Automated ₹8,000 monthly SIP into Nifty 50 Index Fund compounder runs untouched on the 1st of every month without stress.",
    ],
  },
};

