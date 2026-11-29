// Spends & Budgets: one list of money-out / money-in rows built from
//   • cc_transactions — every HDFC alert email (card, UPI, debit card, ATM),
//   • spend_manual    — cash spends typed in on the page + Axio history,
// with the category resolved as: your fix on that row → your merchant rule →
// built-in keywords → "Uncategorised" (shown in the review queue).
import { supabaseAdmin } from "@/lib/supabaseAdmin";

const DAY = 86_400_000;
export const UNCAT = "Uncategorised";

export type Category = { id: number; name: string; color: string; budget: number; is_spend: boolean; sort: number };
export type Rule = { id: number; pattern: string; match: "exact" | "contains"; category: string };

export type Txn = {
  key: string;              // 'cc:<gmail id>' | 'm:<external_id>'
  at: string;               // ISO
  timeKnown: boolean;       // false when only the date was in the email
  amount: number;           // always positive
  dir: "out" | "in";        // money out (spend) or in (refund / credit)
  merchant: string;
  category: string;
  catSource: "fix" | "rule" | "auto" | "none";
  mode: string;             // UPI | Credit card ••1234 | Debit card | ATM | Cash | Axio …
  source: "email" | "manual" | "axio";
  excluded: boolean;
  note: string | null;
  isCardBill: boolean;      // card bill paid from the bank (never a spend)
  isRefund: boolean;        // money back from a merchant: reduces spends. Other credits are income.
};

// Built-in keywords, checked in order. Names must match spend_categories.
const KEYWORDS: [RegExp, string][] = [
  // Wallet top-ups move money, they aren't spends (the spend happens later).
  [/payzapp wallet|wallet (load|top.?up)|paytm wallet|amazon pay (balance|wallet)/i, "Transfers"],
  [/instamart|blinkit|zepto|bigbasket|\bbb ?now\b|bbdaily|d ?mart|avenue supermarts|supermart|supermarket|more retail|ratnadeep|reliance (fresh|smart|retail)|jiomart|kirana|provision|vegetable|fruits|milk|dairy|nandini|namdhari|spar\b|star bazaar/i, "Groceries"],
  [/swiggy|zomato|eatsure|restaurant|hotel|cafe|coffee|\btea\b|chai|bakery|bakes|sweets|idli|dosa|biryani|darshini|pizza|domino|kfc|mcdonald|burger|starbucks|subway|barbeque|adda|mess\b|canteen|juice|food|tiffin|kitchen/i, "Food & Dining"],
  [/filling station|petrol|fuel|\bhpcl\b|\bbpcl\b|\biocl?\b|indian oil|bharat petroleum|hindustan petroleum|shell|nayara|service station/i, "Fuel"],
  [/bescom|bwssb|electricity|airtel|\bjio\b|vodafone|\bvi\b|broadband|fibernet|act fibernet|indane|bharat ?gas|hp ?gas|recharge|\bdth\b|tata ?play|maintenance|society|insurance|lic\b|max life|hdfc life|star health/i, "Bills & Utilities"],
  [/netflix|hotstar|jiocinema|prime video|spotify|youtube|google ?play|bookmyshow|\bpvr\b|inox|cinepolis|gaming|steam|playstation/i, "Entertainment"],
  [/amazon|flipkart|myntra|ajio|nykaa|meesho|tata ?cliq|croma|reliance digital|ikea|decathlon|lifestyle|westside|pantaloons|max fashion|trends|zudio|lenskart|firstcry/i, "Shopping"],
  [/\buber\b|\bola\b|rapido|namma ?metro|bmrcl|\bmetro\b|bmtc|ksrtc|fastag|parking|toll|auto ?rickshaw/i, "Transport"],
  [/irctc|indigo|air ?india|vistara|akasa|spicejet|makemytrip|goibibo|cleartrip|redbus|ixigo|oyo|airbnb|airways|airline/i, "Travel"],
  [/hospital|pharma|apollo|medplus|clinic|diagnostic|\blabs?\b|1mg|netmeds|pharmeasy|dental|medical/i, "Health"],
  [/zerodha|groww(?!.*loan)|indmoney|kuvera|paytm money|\bcoin\b|mutual ?fund|\bsip\b|indian clearing|nse clearing|bse ?ltd|dhan\b|raise securities|smallcase|ppf|\bnps\b/i, "Investments"],
  [/atm withdrawal|\batm\b|cash withdrawal/i, "Cash"],
];

export function autoCategory(merchant: string): string | null {
  for (const [re, c] of KEYWORDS) if (re.test(merchant)) return c;
  return null;
}

const norm = (s: string | null | undefined) => (s || "").trim().replace(/\s+/g, " ").toLowerCase();
export const merchantKey = norm;

export function resolveCategory(merchant: string, rules: Rule[], fix: string | null | undefined) {
  if (fix) return { category: fix, catSource: "fix" as const };
  const m = norm(merchant);
  const exact = rules.find((r) => r.match === "exact" && r.pattern === m);
  if (exact) return { category: exact.category, catSource: "rule" as const };
  const part = rules.find((r) => r.match === "contains" && r.pattern && m.includes(r.pattern));
  if (part) return { category: part.category, catSource: "rule" as const };
  const auto = autoCategory(merchant);
  if (auto) return { category: auto, catSource: "auto" as const };
  return { category: UNCAT, catSource: "none" as const };
}

function modeOf(t: any): string {
  if (t.card_last4) return `Credit card ••${t.card_last4}`;
  if (/atm/i.test(t.merchant || "")) return "ATM";
  const s = `${t.subject || ""}`;
  if (/upi/i.test(s)) return "UPI";
  if (/debit card/i.test(s)) return "Debit card";
  if (/neft|imps|rtgs|net ?banking/i.test(s)) return "Netbanking";
  return "UPI";
}

// HDFC account alerts carry only a date; the parser stores noon IST then.
const isNoonIst = (iso: string) => new Date(iso).toISOString().slice(11, 19) === "06:30:00";

export async function loadSpendData(monthsBack = 7) {
  const since = new Date(Date.now() - (monthsBack * 31 + 5) * DAY).toISOString();
  const [cats, rules, fixes, cc, manual, settings, ccSettings] = await Promise.all([
    supabaseAdmin.from("spend_categories").select("*").order("sort").order("id"),
    supabaseAdmin.from("spend_rules").select("*").order("id"),
    supabaseAdmin.from("spend_overrides").select("*").limit(5000),
    supabaseAdmin.from("cc_transactions").select("*").gte("txn_at", since).order("txn_at", { ascending: false }).limit(6000),
    supabaseAdmin.from("spend_manual").select("*").gte("txn_at", since).order("txn_at", { ascending: false }).limit(6000),
    supabaseAdmin.from("spend_settings").select("*").eq("id", 1).maybeSingle(),
    supabaseAdmin.from("cc_settings").select("last_sync_at").eq("id", 1).maybeSingle(),
  ]);
  if (cats.error) throw new Error(`spend tables missing — run sql/spends.sql in Supabase (${cats.error.message})`);

  const categories: Category[] = (cats.data || []).map((c: any) => ({ ...c, budget: Number(c.budget || 0) }));
  const ruleList: Rule[] = rules.data || [];
  const fixBy = new Map<string, any>((fixes.data || []).map((f: any) => [f.txn_key, f]));

  const txns: Txn[] = [];
  for (const t of cc.data || []) {
    const out = ["purchase", "cash", "mandate_paid", "bank_debit"].includes(t.kind);
    const isIn = ["refund", "bank_credit"].includes(t.kind);
    const isCardBill = t.kind === "payment";
    if (!out && !isIn && !isCardBill) continue; // upcoming / declined mandates are not money moved
    const key = `cc:${t.external_id}`;
    const f = fixBy.get(key);
    const merchant = (t.merchant || (t.kind === "refund" ? "Refund" : "Unknown")).trim();
    const r = isCardBill ? { category: "EMIs & card bills", catSource: "auto" as const } : resolveCategory(merchant, ruleList, f?.category);
    txns.push({
      key, at: t.txn_at, timeKnown: !isNoonIst(t.txn_at), amount: Math.abs(Number(t.amount)),
      dir: isIn ? "in" : "out", merchant, ...r,
      mode: modeOf(t), source: "email", excluded: !!f?.excluded, note: f?.note || null, isCardBill,
      isRefund: t.kind === "refund",
    });
  }
  for (const m of manual.data || []) {
    const key = `m:${m.external_id}`;
    const f = fixBy.get(key);
    const merchant = (m.merchant || "Cash spend").trim();
    const r = f?.category ? { category: f.category, catSource: "fix" as const }
      : m.category ? { category: m.category, catSource: "fix" as const }
      : resolveCategory(merchant, ruleList, null);
    txns.push({
      key, at: m.txn_at, timeKnown: !String(m.external_id).startsWith("axio:") || !isNoonIst(m.txn_at),
      amount: Math.abs(Number(m.amount)), dir: m.direction === "credit" ? "in" : "out", merchant, ...r,
      mode: m.mode || "Cash", source: String(m.external_id).startsWith("axio:") ? "axio" : "manual",
      excluded: !!f?.excluded, note: f?.note || m.note || null, isCardBill: false,
      // A credit typed in or imported counts as a refund only when you put it in a spend category.
      isRefund: m.direction === "credit" && !!(f?.category || m.category),
    });
  }
  txns.sort((a, b) => b.at.localeCompare(a.at));

  return {
    categories,
    rules: ruleList,
    txns,
    alertRules: (settings.data?.alert_rules || {}) as Record<string, { on?: boolean; value?: number }>,
    emailAlerts: settings.data?.email_alerts ?? true,
    lastSyncAt: ccSettings.data?.last_sync_at || null,
  };
}
export type SpendData = Awaited<ReturnType<typeof loadSpendData>>;
