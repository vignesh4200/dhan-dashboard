// Spends & Budgets: one list of money-out / money-in rows built from
//   • cc_transactions — every HDFC alert email (card, UPI, debit card, ATM),
//   • spend_manual    — cash spends typed in on the page + Axio history,
//   • cc_payments     — loan / EMI instalments ticked paid on the Credit page
//                       (auto-debits HDFC often doesn't email), unless a bank
//                       debit email of the same amount already covers them,
// with the category resolved as: your fix on that row → your merchant rule →
// built-in keywords → "Uncategorised" (shown in the review queue).
import { supabaseAdmin } from "@/lib/supabaseAdmin";

const DAY = 86_400_000;
export const UNCAT = "Uncategorised";
export const EMI_CAT = "EMIs & card bills";

export type Category = { id: number; name: string; color: string; budget: number; is_spend: boolean; sort: number };
export type Rule = { id: number; pattern: string; match: "exact" | "contains"; category: string };

export type Txn = {
  key: string;              // 'cc:<gmail id>' | 'm:<external_id>' | 'lp:<cc_payments external_id>'
  at: string;               // ISO
  timeKnown: boolean;       // false when only the date was in the email
  amount: number;           // always positive
  dir: "out" | "in";        // money out (spend) or in (refund / credit)
  merchant: string;
  category: string;
  catSource: "fix" | "rule" | "auto" | "none";
  mode: string;             // UPI | Credit card ••1234 | Debit card | ATM | Cash | Axio …
  source: "email" | "manual" | "axio" | "credit";
  excluded: boolean;
  note: string | null;
  isCardBill: boolean;      // card bill paid from the bank (never a spend)
  isRefund: boolean;        // money back from a merchant: reduces spends. Other credits are income.
  needsConfirm: boolean;    // category is only a guess (new merchant / no rule yet) — you're asked to confirm
  suggested: string | null; // the guess, when there is one
  parentKey: string | null; // set on the parts of a split payment
  split: { id: number; category: string; amount: number; note: string | null; source: string }[] | null; // on the parent
  total: number;            // the full payment, for split parts and parents
  dateChanged: boolean;
};

// Built-in keywords, checked in order. Names must match spend_categories.
const KEYWORDS: [RegExp, string][] = [
  // Loan / EMI instalments count against the EMI budget.
  [/snapmint|\bemi\b|\bloan\b|\bnach\b|\bach ?d|\bbajaj fin|dsp fin|groww credit|creditserv/i, EMI_CAT],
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

const IST_MS = 330 * 60 * 1000;

// "Always ask": a category counts as settled only when you set it (on the
// payment, or as a rule for the merchant). Keyword guesses are suggestions.
function confirmFields(r: { category: string; catSource: string }, moneyIn: boolean) {
  const settled = r.catSource === "fix" || r.catSource === "rule";
  return {
    needsConfirm: !settled && !moneyIn,
    suggested: r.catSource === "auto" ? r.category : null,
  };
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
  const [cats, rules, fixes, cc, manual, settings, ccSettings, splits, monthBudgets, loanCards, loanPays] = await Promise.all([
    supabaseAdmin.from("spend_categories").select("*").order("sort").order("id"),
    supabaseAdmin.from("spend_rules").select("*").order("id"),
    supabaseAdmin.from("spend_overrides").select("*").limit(5000),
    supabaseAdmin.from("cc_transactions").select("*").gte("txn_at", since).order("txn_at", { ascending: false }).limit(6000),
    supabaseAdmin.from("spend_manual").select("*").gte("txn_at", since).order("txn_at", { ascending: false }).limit(6000),
    supabaseAdmin.from("spend_settings").select("*").eq("id", 1).maybeSingle(),
    supabaseAdmin.from("cc_settings").select("last_sync_at").eq("id", 1).maybeSingle(),
    supabaseAdmin.from("spend_splits").select("*").order("id").limit(5000),
    supabaseAdmin.from("spend_month_budgets").select("month, category, amount").limit(5000),
    supabaseAdmin.from("cc_cards").select("last4, name, kind").neq("kind", "card"),
    supabaseAdmin.from("cc_payments").select("*").gte("paid_at", since).order("paid_at", { ascending: false }).limit(2000),
  ]);
  if (cats.error) throw new Error(`spend tables missing — run sql/spends.sql in Supabase (${cats.error.message})`);

  const categories: Category[] = (cats.data || []).map((c: any) => ({ ...c, budget: Number(c.budget || 0) }));
  const ruleList: Rule[] = rules.data || [];
  const fixBy = new Map<string, any>((fixes.data || []).map((f: any) => [f.txn_key, f]));

  // Bank emails count from this date; anything earlier comes from the Axio import.
  // (They stay in cc_transactions for the Credit page.)
  const emailFrom: string | null = settings.data?.email_from || null;
  const istDay = (iso: string) => new Date(+new Date(iso) + IST_MS).toISOString().slice(0, 10);

  const txns: Txn[] = [];
  for (const t of cc.data || []) {
    if (emailFrom && istDay(t.txn_at) < emailFrom) continue;
    const out = ["purchase", "cash", "mandate_paid", "bank_debit"].includes(t.kind);
    const isIn = ["refund", "bank_credit"].includes(t.kind);
    const isCardBill = t.kind === "payment";
    if (!out && !isIn && !isCardBill) continue; // upcoming / declined mandates are not money moved
    const key = `cc:${t.external_id}`;
    const f = fixBy.get(key);
    const merchant = (t.merchant || (t.kind === "refund" ? "Refund" : "Unknown")).trim();
    const r = isCardBill ? { category: EMI_CAT, catSource: "auto" as const } : resolveCategory(merchant, ruleList, f?.category);
    txns.push({
      key, at: t.txn_at, timeKnown: !isNoonIst(t.txn_at), amount: Math.abs(Number(t.amount)),
      dir: isIn ? "in" : "out", merchant, ...r,
      mode: modeOf(t), source: "email", excluded: !!f?.excluded, note: f?.note || null, isCardBill,
      isRefund: t.kind === "refund",
      ...confirmFields(r, isCardBill || isIn), parentKey: null, split: null, total: Math.abs(Number(t.amount)), dateChanged: false,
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
      // Rows Axio itself doesn't count as an expense start excluded; "Include" overrides.
      excluded: f ? !!f.excluded : m.is_expense === false,
      note: f?.note || (m.is_expense === false ? "not an expense in Axio" : null) || m.note || null, isCardBill: false,
      // A credit typed in or imported counts as a refund only when you put it in a spend category.
      isRefund: m.direction === "credit" && !!(f?.category || m.category),
      // Axio history isn't "new" — it never waits in the confirm list.
      ...(String(m.external_id).startsWith("axio:") ? { needsConfirm: false, suggested: r.catSource === "auto" ? r.category : null } : confirmFields(r, m.direction === "credit")), parentKey: null, split: null, total: Math.abs(Number(m.amount)), dateChanged: false,
    });
  }
  // Loan / EMI instalments ticked paid on the Credit page. HDFC often sends no
  // email for NACH / standing-instruction debits, so the tick is the record.
  // When a bank debit email of about the same amount (±₹1) came within 4 days,
  // that email row is the payment and the tick is skipped (no double count).
  const loanName = new Map<string, string>((loanCards.data || []).map((c: any) => [c.last4, c.name]));
  const usedEmail = new Set<string>();
  for (const p of loanPays.data || []) {
    if (!p.card_last4 || !loanName.has(p.card_last4)) continue;
    if (emailFrom && istDay(p.paid_at) < emailFrom) continue;
    const amt = Math.abs(Number(p.amount));
    const twin = txns.find((t) => t.source === "email" && t.dir === "out" && !t.isCardBill && !usedEmail.has(t.key)
      && Math.abs(t.amount - amt) <= 1 && Math.abs(+new Date(t.at) - +new Date(p.paid_at)) <= 4 * DAY);
    if (twin) {
      usedEmail.add(twin.key);
      // The email is the EMI: put it in the EMI budget unless you've categorised it yourself.
      if (twin.catSource !== "fix" && twin.catSource !== "rule") Object.assign(twin, { category: EMI_CAT, catSource: "auto", needsConfirm: false, suggested: null });
      continue;
    }
    const key = `lp:${p.external_id}`;
    const f = fixBy.get(key);
    txns.push({
      key, at: p.paid_at, timeKnown: !isNoonIst(p.paid_at), amount: amt, dir: "out",
      merchant: `${loanName.get(p.card_last4)} EMI`, category: f?.category || EMI_CAT, catSource: f?.category ? "fix" : "auto",
      mode: "Auto-debit", source: "credit", excluded: !!f?.excluded, note: f?.note || "ticked paid on Credit page",
      isCardBill: false, isRefund: false, needsConfirm: false, suggested: null,
      parentKey: null, split: null, total: amt, dateChanged: false,
    });
  }

  // Date fixes: keep the time of day, move the day.
  for (const t of txns) {
    const nd = fixBy.get(t.key)?.txn_date;
    if (nd) {
      const ist = new Date(+new Date(t.at) + IST_MS);
      const [y, m, dd] = String(nd).slice(0, 10).split("-").map(Number);
      ist.setUTCFullYear(y, m - 1, dd);
      t.at = new Date(+ist - IST_MS).toISOString();
      t.dateChanged = true;
    }
  }

  // Split payments: each part becomes its own row; what isn't split stays put.
  const splitBy = new Map<string, any[]>();
  for (const sp of splits.data || []) (splitBy.get(sp.txn_key) || splitBy.set(sp.txn_key, []).get(sp.txn_key)!).push(sp);
  const out: Txn[] = [];
  for (const t of txns) {
    const parts = splitBy.get(t.key);
    if (!parts?.length) { out.push(t); continue; }
    const list = parts.map((p) => ({ id: p.id, category: p.category, amount: Math.abs(Number(p.amount)), note: p.note || null, source: p.source }));
    const used = list.reduce((a, p) => a + p.amount, 0);
    const rest = Math.round((t.amount - used) * 100) / 100;
    if (rest > 0.5) out.push({ ...t, amount: rest, split: list, total: t.amount, needsConfirm: false });
    else out.push({ ...t, amount: 0, split: list, total: t.amount, needsConfirm: false, excluded: true, note: t.note || "fully split" });
    list.forEach((p) => out.push({
      ...t, key: `${t.key}#${p.id}`, parentKey: t.key, merchant: t.merchant, amount: p.amount, category: p.category,
      catSource: "fix", needsConfirm: false, suggested: null, split: null, total: t.amount, note: p.note || (p.source === "bill" ? "from bill" : null),
    }));
  }
  out.sort((a, b) => b.at.localeCompare(a.at));

  return {
    categories,
    monthBudgets: (monthBudgets.data || []).map((r: any) => ({ month: r.month as string, category: r.category as string, amount: Number(r.amount) || 0 })),
    rules: ruleList,
    txns: out,
    alertRules: (settings.data?.alert_rules || {}) as Record<string, { on?: boolean; value?: number }>,
    emailAlerts: settings.data?.email_alerts ?? true,
    emailFrom,
    lastSyncAt: ccSettings.data?.last_sync_at || null,
  };
}
export type SpendData = Awaited<ReturnType<typeof loadSpendData>>;

// The budget of each category for one month: that month's own figure when
// you've set one, else the default on the category.
export function budgetsFor(d: Pick<SpendData, "categories" | "monthBudgets">, ym: string) {
  const own = new Map<string, number>();
  for (const r of d.monthBudgets || []) if (r.month === ym) own.set(r.category, r.amount);
  const out = new Map<string, { amount: number; custom: boolean }>();
  for (const c of d.categories) out.set(c.name, own.has(c.name) ? { amount: own.get(c.name)!, custom: true } : { amount: c.budget, custom: false });
  return out;
}
