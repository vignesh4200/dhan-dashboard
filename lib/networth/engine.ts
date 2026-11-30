// Net worth: every asset and liability as one list of "lines", most read live
// from the rest of the dashboard, the rest typed in on the Net worth page.
//
//   Auto lines   stocks (Dhan), mutual funds (Groww), gold (IBJA rate),
//                HDFC savings (balance quoted in bank alert emails),
//                card dues and loans (Credit page; loan balances worked out
//                from their terms unless you enter the real balance).
//   Manual lines nw_items: EPF, PPF, NPS, property, vehicle, FDs… Values roll
//                forward from their "as of" date by a yearly rate (interest,
//                appreciation or depreciation) plus a monthly contribution.
//
// A snapshot is kept per day (nw_snapshots) so changes can be explained; the
// months before the module existed are rebuilt from combined_snapshots.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { loadAll, buildBills, buildLoans, currentCycle } from "@/lib/cards/summary";
import { loadBankInputs, runningBalance } from "@/lib/bank/running";
import { loadSpendData } from "@/lib/spends/data";
import { buildOverview, shiftMonth } from "@/lib/spends/summary";

const DAY = 86_400_000;
const IST = 330 * 60 * 1000;
export const todayIst = () => new Date(Date.now() + IST).toISOString().slice(0, 10);
const r0 = (n: number) => Math.round(n);
const monthsBetweenDays = (a: string, b: string) => (+new Date(b + "T00:00:00Z") - +new Date(a + "T00:00:00Z")) / DAY / 30.4375;

export type Side = "asset" | "liability";
export type Group = "cash" | "market" | "retirement" | "physical" | "loans" | "cards";
export type AssetClass = "equity" | "debt" | "gold" | "cash" | "real";
export type Liquidity = "today" | "week" | "year" | "long";

export type Line = {
  key: string;
  side: Side;
  group: Group;
  name: string;
  value: number;
  invested: number | null;        // market lines: money put in
  source: "auto" | "manual" | "estimate";
  sourceLabel: string;
  meta: string;
  asOf: string | null;            // date the value is from
  assetClass: AssetClass | null;
  equityPart?: number;            // for mixed lines (mutual funds): ₹ in equity
  liquidity: Liquidity;
  rate: number | null;            // % a year
  emi: number | null;
  endDate: string | null;
  needsInput: boolean;            // a loan whose balance we can't work out
  stale: boolean;                 // manual value older than 60 days with nothing rolling it forward
  itemId: number | null;          // nw_items row behind it
  linkedKey: string | null;
};

export const GROUP_LABEL: Record<Group, string> = {
  cash: "Cash & deposits", market: "Market investments", retirement: "Retirement", physical: "Property, vehicle & jewellery",
  loans: "Loans & EMIs", cards: "Credit cards",
};

// Value of a manual item on a given day, rolled forward/back from its as-of date.
export function itemValueOn(it: any, day: string) {
  const m = monthsBetweenDays(String(it.value_date).slice(0, 10), day);
  const rate = Number(it.rate) || 0;
  const add = Number(it.monthly_add) || 0;
  const grown = Number(it.value) * Math.pow(1 + rate / 100, m / 12);
  // Contributions earn the same rate on average half the time.
  const adds = add * m * Math.pow(1 + rate / 100, m / 24);
  return Math.max(0, grown + adds);
}

async function loadInputs() {
  const [cc, combined, mf, gold, items, goals, settings] = await Promise.all([
    loadAll(),
    supabaseAdmin.from("combined_snapshots").select("captured_at, stocks_current, stocks_invested, mf_current, mf_invested, gold_current, gold_invested").order("captured_at", { ascending: false }).limit(1).maybeSingle(),
    supabaseAdmin.from("mf_holdings").select("scheme_name, category, sub_category, current_value, invested_amount"),
    supabaseAdmin.from("gold_holdings").select("purity, weight_grams, current_value, amount_paid, current_rate_per_gram, rate_updated_at"),
    supabaseAdmin.from("nw_items").select("*").order("sort").order("id"),
    supabaseAdmin.from("nw_goals").select("*").order("id"),
    supabaseAdmin.from("nw_settings").select("*").eq("id", 1).maybeSingle(),
  ]);
  if (items.error) throw new Error(`net worth tables missing — run sql/networth.sql (${items.error.message})`);
  let bank: ReturnType<typeof runningBalance> = null;
  try { bank = runningBalance(await loadBankInputs(cc)); } catch { /* bank_anchors missing */ }
  return {
    cc, bank, combined: combined.data, mf: mf.data || [], gold: gold.data || [],
    items: items.data || [], goals: goals.data || [],
    settings: settings.data || { target: { equity: 50, debt: 30, gold: 10, cash: 10 }, returns: { cautious: 8, expected: 11, strong: 13 }, milestone: 1e7, inflation: 5 },
  };
}
type Inputs = Awaited<ReturnType<typeof loadInputs>>;

const isDebtFund = (h: any) => /debt|liquid|gilt|money market|overnight|corporate bond|banking and psu|credit risk|duration|floater|fixed maturity/i.test(`${h.category || ""} ${h.sub_category || ""} ${h.scheme_name || ""}`);
const isHybrid = (h: any) => /hybrid|balanced|asset allocation|arbitrage|multi asset|equity savings/i.test(`${h.category || ""} ${h.sub_category || ""} ${h.scheme_name || ""}`);

export function buildLines(inp: Inputs, today = todayIst()): Line[] {
  const lines: Line[] = [];
  const overrides = new Map<string, any>(inp.items.filter((i: any) => i.linked_key).map((i: any) => [i.linked_key, i]));
  const base = { invested: null, rate: null, emi: null, endDate: null, needsInput: false, stale: false, itemId: null, linkedKey: null } as const;

  // ---- Cash: HDFC savings — running balance from the last confirmed figure.
  const bk = inp.bank;
  if (bk) {
    const conf = new Date(+new Date(bk.anchor.at) + IST).toISOString().slice(0, 10);
    lines.push({ ...base, key: "bank:hdfc", side: "asset", group: "cash", name: "HDFC savings", value: r0(Math.max(0, bk.balance)),
      source: bk.count ? "estimate" : "auto", sourceLabel: bk.count ? "Running balance" : bk.anchor.source === "email" ? "Bank alert email" : "You",
      meta: `confirmed ${conf} (${bk.anchor.source === "email" ? "email" : "entered"})${bk.count ? ` · ${bk.count} transaction${bk.count === 1 ? "" : "s"} since` : ""}${bk.negative ? " · below zero — confirm the balance" : ""}`,
      asOf: today, assetClass: "cash", liquidity: "today", stale: bk.needsCheck });
  }

  // ---- Market: stocks, mutual funds, gold (bars / coins / digital = 999).
  const c = inp.combined;
  if (c) lines.push({ ...base, key: "mkt:stocks", side: "asset", group: "market", name: "Stocks · Dhan", value: r0(Number(c.stocks_current) || 0), invested: r0(Number(c.stocks_invested) || 0),
    source: "auto", sourceLabel: "Dhan", meta: "live portfolio value", asOf: String(c.captured_at).slice(0, 10), assetClass: "equity", liquidity: "week" });
  if (inp.mf.length) {
    const val = inp.mf.reduce((s: number, h: any) => s + Number(h.current_value ?? h.invested_amount ?? 0), 0);
    const inv = inp.mf.reduce((s: number, h: any) => s + Number(h.invested_amount ?? 0), 0);
    const eq = inp.mf.reduce((s: number, h: any) => s + (isDebtFund(h) ? 0 : isHybrid(h) ? 0.6 : 1) * Number(h.current_value ?? h.invested_amount ?? 0), 0);
    lines.push({ ...base, key: "mkt:mf", side: "asset", group: "market", name: "Mutual funds · Groww", value: r0(val), invested: r0(inv), source: "auto", sourceLabel: "Groww",
      meta: `${inp.mf.length} fund${inp.mf.length === 1 ? "" : "s"} · ${Math.round((eq / Math.max(1, val)) * 100)}% equity`, asOf: today, assetClass: "equity", equityPart: r0(eq), liquidity: "week" });
  }
  const pure = inp.gold.filter((g: any) => /999|24/.test(String(g.purity)));
  const jewel = inp.gold.filter((g: any) => !/999|24/.test(String(g.purity)));
  const gsum = (list: any[], k: string) => list.reduce((s, g) => s + Number(g[k] ?? 0), 0);
  if (pure.length) lines.push({ ...base, key: "mkt:gold", side: "asset", group: "market", name: "Gold · 24K", value: r0(gsum(pure, "current_value")), invested: r0(gsum(pure, "amount_paid")),
    source: "auto", sourceLabel: "IBJA rate", meta: `${gsum(pure, "weight_grams").toFixed(1)} g`, asOf: today, assetClass: "gold", liquidity: "week" });
  if (jewel.length) lines.push({ ...base, key: "phy:jewellery", side: "asset", group: "physical", name: "Gold jewellery", value: r0(gsum(jewel, "current_value")), invested: r0(gsum(jewel, "amount_paid")),
    source: "auto", sourceLabel: "IBJA rate", meta: `${gsum(jewel, "weight_grams").toFixed(1)} g · ${[...new Set(jewel.map((g: any) => g.purity))].join(", ")}`, asOf: today, assetClass: "gold", liquidity: "year" });

  // ---- Credit cards: unpaid statements + spends since the last statement.
  const bills = buildBills(inp.cc, today);
  const cardDue = bills.filter((b) => b.kind === "card" && b.left > 1).reduce((s, b) => s + b.left, 0);
  const cyc = currentCycle(inp.cc, today);
  if (cardDue + cyc.total > 1) lines.push({ ...base, key: "card:all", side: "liability", group: "cards", name: "Credit cards", value: r0(cardDue + Math.max(0, cyc.total)),
    source: "auto", sourceLabel: "Credit page", meta: `${cardDue > 1 ? `₹${r0(cardDue).toLocaleString("en-IN")} billed · ` : ""}₹${r0(Math.max(0, cyc.total)).toLocaleString("en-IN")} since last statement`,
    asOf: today, assetClass: null, liquidity: "today", rate: 0 });

  // ---- Loans & EMI plans from the Credit page.
  for (const l of buildLoans(inp.cc, bills, today)) {
    if (l.status !== "active") continue;
    const key = `loan:${l.key}`;
    const ov = overrides.get(key);
    const end = l.lastEmi;
    let value = l.outstanding;
    let source: Line["source"] = l.outstandingIsEstimate ? "estimate" : "auto";
    const lastBill = l.next?.totalDue ? r0(l.next.totalDue) : null;
    let meta = l.emi ? `EMI ₹${r0(l.emi).toLocaleString("en-IN")}${l.emisTotal && l.emisDone != null ? ` · ${l.emisTotal - l.emisDone} left` : ""}${end ? ` · ends ${end.slice(0, 7)}` : ""}`
      : l.interestOnly ? `interest only${lastBill ? ` · ₹${lastBill.toLocaleString("en-IN")}/month` : ""}` : lastBill ? `last bill ₹${lastBill.toLocaleString("en-IN")}` : "";
    if (ov) {
      value = itemValueOn(ov, today);
      source = "manual";
      meta = `${meta ? meta + " · " : ""}balance you entered on ${String(ov.value_date).slice(0, 10)}`;
    }
    if (value != null && value <= 1 && !ov) continue; // paid off
    lines.push({ ...base, key, side: "liability", group: "loans", name: l.name, value: r0(value ?? 0), source, sourceLabel: ov ? "You" : "Credit page", meta,
      asOf: ov ? String(ov.value_date).slice(0, 10) : today, assetClass: null, liquidity: "long", rate: ov?.rate != null && Number(ov.rate) ? Math.abs(Number(ov.rate)) : l.annualRate,
      emi: l.emi, endDate: end, needsInput: value == null, itemId: ov?.id ?? null, linkedKey: key });
  }

  // ---- Manual items.
  for (const it of inp.items) {
    if (it.linked_key) continue;
    const v = itemValueOn(it, today);
    const asOf = String(it.value_date).slice(0, 10);
    const rolling = Number(it.rate) !== 0 || Number(it.monthly_add) !== 0;
    const age = monthsBetweenDays(asOf, today);
    const bits = [
      Number(it.rate) ? `${Number(it.rate) > 0 ? "+" : ""}${Number(it.rate)}%/yr` : "",
      Number(it.monthly_add) ? `+₹${r0(Number(it.monthly_add)).toLocaleString("en-IN")}/mo` : "",
      `as of ${asOf}`,
    ].filter(Boolean);
    lines.push({ ...base, key: `item:${it.id}`, side: it.side === "liability" ? "liability" : "asset", group: it.grp as Group, name: it.name, value: r0(v),
      source: rolling && age > 0.5 ? "estimate" : "manual", sourceLabel: "You", meta: bits.join(" · "), asOf,
      assetClass: it.side === "liability" ? null : (it.asset_class as AssetClass), liquidity: it.liquidity as Liquidity,
      rate: Number(it.rate) || null, stale: age > 2 && !rolling, itemId: it.id });
  }
  return lines;
}

export function totals(lines: Line[]) {
  const assets = lines.filter((l) => l.side === "asset").reduce((s, l) => s + l.value, 0);
  const liabilities = lines.filter((l) => l.side === "liability").reduce((s, l) => s + l.value, 0);
  return { assets, liabilities, net: assets - liabilities };
}

// ---- Snapshots -------------------------------------------------------------
export async function saveSnapshot(lines: Line[], day = todayIst(), reconstructed = false) {
  const t = totals(lines);
  await supabaseAdmin.from("nw_snapshots").upsert({
    day, assets: r0(t.assets), liabilities: r0(t.liabilities), net: r0(t.net), reconstructed, updated_at: new Date().toISOString(),
    lines: lines.map((l) => (l.invested != null ? { k: l.key, v: l.value, i: l.invested } : { k: l.key, v: l.value })),
  }, { onConflict: "day" });
}

// Rebuild daily history from combined_snapshots (market values since they
// started), bank balances from alert emails, loan balances from their terms,
// and manual items rolled back by their rate.
async function backfill(inp: Inputs, today: string) {
  const since = new Date(Date.now() - 400 * DAY).toISOString();
  const rows: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await supabaseAdmin.from("combined_snapshots").select("captured_at, stocks_current, stocks_invested, mf_current, mf_invested, gold_current, gold_invested")
      .gte("captured_at", since).order("captured_at").range(from, from + 999);
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  const lastOfDay = new Map<string, any>();
  for (const r of rows) lastOfDay.set(new Date(+new Date(r.captured_at) + IST).toISOString().slice(0, 10), r);
  const days = [...lastOfDay.keys()].filter((d) => d < today).sort();
  if (!days.length) return;

  const cur = buildLines(inp, today);
  const goldNow = cur.filter((l) => l.key === "mkt:gold" || l.key === "phy:jewellery");
  const goldTotalNow = goldNow.reduce((s, l) => s + l.value, 0) || 1;
  const balances = inp.cc.txns.filter((t: any) => t.bank_balance != null).map((t: any) => ({ day: new Date(+new Date(t.txn_at) + IST).toISOString().slice(0, 10), v: Number(t.bank_balance) })).sort((a: any, b: any) => a.day.localeCompare(b.day));
  const bills = buildBills(inp.cc, today);
  const out: any[] = [];
  for (const day of days) {
    const r = lastOfDay.get(day);
    const L: { k: string; v: number; i?: number }[] = [];
    L.push({ k: "mkt:stocks", v: r0(Number(r.stocks_current) || 0), i: r0(Number(r.stocks_invested) || 0) });
    L.push({ k: "mkt:mf", v: r0(Number(r.mf_current) || 0), i: r0(Number(r.mf_invested) || 0) });
    for (const g of goldNow) L.push({ k: g.key, v: r0((Number(r.gold_current) || 0) * (g.value / goldTotalNow)), i: g.invested != null ? r0((Number(r.gold_invested) || 0) * (g.value / goldTotalNow)) : undefined });
    const b = [...balances].reverse().find((x) => x.day <= day);
    if (b) L.push({ k: "bank:hdfc", v: r0(b.v) });
    let liab = 0;
    for (const l of buildLoans(inp.cc, bills, day)) {
      if (l.status !== "active") continue;
      const ov = inp.items.find((i: any) => i.linked_key === `loan:${l.key}`);
      const v = ov ? itemValueOn(ov, day) : l.outstanding;
      if (v == null || v <= 1) continue;
      L.push({ k: `loan:${l.key}`, v: r0(v) }); liab += v;
    }
    let assets = L.filter((x) => !x.k.startsWith("loan:")).reduce((s, x) => s + x.v, 0);
    for (const it of inp.items) {
      if (it.linked_key || String(it.created_at).slice(0, 10) > today) continue;
      const v = r0(itemValueOn(it, day));
      L.push({ k: `item:${it.id}`, v });
      if (it.side === "liability") liab += v; else assets += v;
    }
    out.push({ day, assets: r0(assets), liabilities: r0(liab), net: r0(assets - liab), lines: L, reconstructed: true, updated_at: new Date().toISOString() });
  }
  for (let i = 0; i < out.length; i += 200) await supabaseAdmin.from("nw_snapshots").upsert(out.slice(i, i + 200), { onConflict: "day" });
}

// ---- Everything the page needs ---------------------------------------------
export async function buildNetWorth(opts: { rebuildHistory?: boolean } = {}) {
  const today = todayIst();
  const inp = await loadInputs();
  const lines = buildLines(inp, today);
  const t = totals(lines);

  // History: rebuild once (or on request), then keep today's row current.
  const { count } = await supabaseAdmin.from("nw_snapshots").select("day", { count: "exact", head: true }).eq("reconstructed", true);
  if (opts.rebuildHistory || !count) await backfill(inp, today);
  await saveSnapshot(lines, today);
  const { data: snaps } = await supabaseAdmin.from("nw_snapshots").select("day, assets, liabilities, net, lines, reconstructed")
    .gte("day", new Date(Date.now() - 400 * DAY).toISOString().slice(0, 10)).order("day");
  const hist = (snaps || []).map((s: any) => ({ ...s, assets: Number(s.assets), liabilities: Number(s.liabilities), net: Number(s.net) }));

  // Spending & income (from the Spends page), for cover and ratios.
  let avgSpend = 0, income = 0;
  try {
    const sd = await loadSpendData(4);
    const cur = today.slice(0, 7);
    const months = [1, 2, 3].map((i) => shiftMonth(cur, -i));
    const spends = months.map((m) => buildOverview(sd, m).spent).filter((x) => x > 0);
    avgSpend = spends.length ? spends.reduce((a, b) => a + b, 0) / spends.length : 0;
    const credits = months.map((m) => sd.txns.filter((x) => x.dir === "in" && !x.isRefund && !x.excluded && x.category !== "Transfers" && new Date(+new Date(x.at) + IST).toISOString().slice(0, 7) === m).reduce((s, x) => s + x.amount, 0));
    income = credits.reduce((a, b) => a + b, 0) / 3;
  } catch { /* Spends not set up */ }
  const s = inp.settings as any;
  if (s.monthly_income) income = Number(s.monthly_income);

  // ---- Monthly series (last day of each month) + today.
  const monthEnd = new Map<string, any>();
  for (const h of hist) monthEnd.set(h.day.slice(0, 7), h);
  const series = [...monthEnd.values()].slice(-12).map((h: any) => ({ month: h.day.slice(0, 7), day: h.day, net: h.net, assets: h.assets, liabilities: h.liabilities, reconstructed: h.reconstructed }));

  // ---- What changed since the start of this month (or the first snapshot).
  const monthStart = today.slice(0, 7) + "-01";
  const opening = [...hist].reverse().find((h) => h.day < monthStart) || hist[0];
  const change = explainChange(opening, lines, inp);
  const yearAgo = hist.find((h) => h.day >= new Date(Date.now() - 365 * DAY).toISOString().slice(0, 10));

  // ---- Allocation (investable assets only; property & vehicle shown apart).
  const cls = { equity: 0, debt: 0, gold: 0, cash: 0, real: 0 } as Record<AssetClass, number>;
  for (const l of lines) {
    if (l.side !== "asset" || !l.assetClass) continue;
    if (l.equityPart != null) { cls.equity += l.equityPart; cls.debt += l.value - l.equityPart; } else cls[l.assetClass] += l.value;
  }
  const investable = cls.equity + cls.debt + cls.gold + cls.cash;
  const target = s.target || { equity: 50, debt: 30, gold: 10, cash: 10 };
  const allocation = (["equity", "debt", "gold", "cash"] as const).map((k) => ({ key: k, value: r0(cls[k]), pct: investable ? (cls[k] / investable) * 100 : 0, target: Number(target[k]) || 0 }));

  // ---- Liquidity ladder (cumulative, then minus everything owed).
  const liq = (want: Liquidity[]) => lines.filter((l) => l.side === "asset" && want.includes(l.liquidity)).reduce((a, l) => a + l.value, 0);
  const ladder = [
    { key: "today", label: "Today", value: r0(liq(["today"])) },
    { key: "week", label: "Within a week", value: r0(liq(["today", "week"])) },
    { key: "year", label: "Within a year", value: r0(liq(["today", "week", "year"])) },
    { key: "long", label: "Everything", value: r0(t.assets) },
  ];

  // ---- Loans: monthly outgo, payoff dates, best one to prepay.
  const loans = lines.filter((l) => l.group === "loans");
  const emiTotal = loans.reduce((a, l) => a + (l.emi || (l.rate && l.value ? (l.value * l.rate) / 1200 : 0)), 0);
  const amortising = loans.filter((l) => l.emi && l.endDate);
  const debtFree = amortising.length && !loans.some((l) => !l.endDate) ? amortising.map((l) => l.endDate!).sort().slice(-1)[0] : null;
  const prepay = bestPrepay(loans);

  const cashLike = lines.filter((l) => l.side === "asset" && (l.group === "cash")).reduce((a, l) => a + l.value, 0);
  const expensive = loans.filter((l) => (l.rate || 0) >= 10).reduce((a, l) => a + l.value, 0);
  const equityPct = allocation[0].pct;
  const ratios = {
    debtToAssets: t.assets ? (t.liabilities / t.assets) * 100 : null,
    emiToIncome: income ? (emiTotal / income) * 100 : null,
    emergencyMonths: avgSpend ? cashLike / avgSpend : null,
    savingsRate: income ? ((income - avgSpend - emiTotal) / income) * 100 : null,
    equityPct, equityTarget: Number(target.equity) || 0,
    expensiveDebt: r0(expensive),
    emiTotal: r0(emiTotal), income: r0(income), avgSpend: r0(avgSpend), cashLike: r0(cashLike),
  };

  // ---- Biggest movers since the oldest snapshot within 12 months.
  const firstLines = new Map<string, number>(((yearAgo || hist[0])?.lines || []).map((x: any) => [x.k, Number(x.v)]));
  const movers = lines.map((l) => {
    const was = firstLines.get(l.key) ?? 0;
    const delta = l.side === "asset" ? l.value - was : was - l.value; // a falling loan is good
    return { key: l.key, name: l.name, side: l.side, was: r0(was), now: l.value, delta: r0(delta) };
  }).filter((m) => Math.abs(m.delta) >= 100).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 8);

  // ---- Projection & goals.
  const monthlySaving = s.monthly_saving != null ? Number(s.monthly_saving) : Math.max(0, Math.round((income - avgSpend - emiTotal) / 1000) * 1000);
  const { fiYear, ...projection } = project(lines, inp, { monthlySaving, returns: s.returns, milestone: Number(s.milestone) || 1e7, today });
  const annualSpend = avgSpend * 12;
  const fiNumber = annualSpend * 25;
  const investableNet = investable - t.liabilities;
  const goals = inp.goals.map((g: any) => goalStatus(g, lines, t.net, Number(s.returns?.expected) || 11, today));

  return {
    today,
    totals: { assets: r0(t.assets), liabilities: r0(t.liabilities), net: r0(t.net) },
    liquidNet: r0(ladder[1].value - t.liabilities),
    lines,
    groups: (["cash", "market", "retirement", "physical", "loans", "cards"] as Group[]).map((g) => ({ key: g, label: GROUP_LABEL[g], side: g === "loans" || g === "cards" ? "liability" : "asset", total: r0(lines.filter((l) => l.group === g).reduce((a, l) => a + l.value, 0)) })),
    series,
    historyFrom: hist[0]?.day || today,
    monthChange: change,
    yearChange: yearAgo ? { from: yearAgo.day, delta: r0(t.net - yearAgo.net), pct: yearAgo.net ? ((t.net - yearAgo.net) / Math.abs(yearAgo.net)) * 100 : null } : null,
    allocation, realAssets: r0(cls.real), ladder, ratios, movers,
    loans: loans.map((l) => ({ key: l.key, name: l.name, value: l.value, rate: l.rate, emi: l.emi, endDate: l.endDate, needsInput: l.needsInput })),
    debtFree, prepay,
    projection, monthlySaving, monthlySavingIsEstimate: s.monthly_saving == null,
    fi: { number: r0(fiNumber), progress: fiNumber ? Math.max(0, (investableNet / fiNumber) * 100) : null, investableNet: r0(investableNet), year: fiYear(fiNumber) },
    goals,
    settings: { target, returns: s.returns, monthlySaving: s.monthly_saving, monthlyIncome: s.monthly_income, milestone: Number(s.milestone) || 1e7, inflation: Number(s.inflation) || 5 },
    items: inp.items,
    stale: lines.filter((l) => l.stale || l.needsInput).map((l) => ({ key: l.key, name: l.name, needsInput: l.needsInput, asOf: l.key === "bank:hdfc" && inp.bank ? inp.bank.anchor.at : l.asOf })),
    bank: inp.bank,
  };
}

// Why net worth moved: market gains (value change minus money added), debt
// paid down, property/vehicle/jewellery revaluation, and the rest (saving,
// spending, new money) — adds up exactly to the change.
function explainChange(opening: any, lines: Line[], inp: Inputs) {
  const t = totals(lines);
  if (!opening) return null;
  const was = new Map<string, { v: number; i?: number }>((opening.lines || []).map((x: any) => [x.k, { v: Number(x.v), i: x.i != null ? Number(x.i) : undefined }]));
  let market = 0, debt = 0, physical = 0;
  for (const l of lines) {
    const w = was.get(l.key);
    if (l.group === "market") {
      const dv = l.value - (w?.v ?? 0);
      const di = (l.invested ?? 0) - (w?.i ?? (l.invested ?? 0));
      market += dv - di;
    } else if (l.side === "liability") debt += (w?.v ?? l.value) - l.value;
    else if (l.group === "physical") physical += l.value - (w?.v ?? l.value);
  }
  // Loans that disappeared (paid off) count as debt reduced.
  for (const [k, w] of was) if (k.startsWith("loan:") && !lines.some((l) => l.key === k)) debt += w.v;
  const delta = t.net - opening.net;
  const other = delta - market - debt - physical;
  return {
    from: opening.day, opening: r0(opening.net), closing: r0(t.net), delta: r0(delta),
    steps: [
      { key: "market", label: "Market gains", value: r0(market) },
      { key: "saving", label: "Saved & invested", value: r0(other) },
      { key: "debt", label: "Debt paid down", value: r0(debt) },
      { key: "physical", label: "Gold jewellery, property & car", value: r0(physical) },
    ],
  };
}

// Which loan to prepay first: highest rate among those with an EMI.
function bestPrepay(loans: Line[], extra = 10000) {
  const cand = loans.filter((l) => l.emi && l.rate && l.value > 0).sort((a, b) => (b.rate || 0) - (a.rate || 0))[0];
  if (!cand) return null;
  const sim = (pay: number) => {
    let bal = cand.value, m = 0, interest = 0;
    const r = (cand.rate || 0) / 1200;
    while (bal > 1 && m < 600) { const int = bal * r; interest += int; bal = bal + int - pay; m++; }
    return { months: m, interest };
  };
  const a = sim(cand.emi!), b = sim(cand.emi! + extra);
  return { key: cand.key, name: cand.name, rate: cand.rate, extra, monthsSaved: a.months - b.months, interestSaved: r0(a.interest - b.interest), months: b.months };
}

// Month-by-month projection under three return rates. Investable assets grow
// and get the monthly saving; when a loan finishes, its EMI joins the saving.
// Property & vehicle follow their own rates; loans follow their schedules.
function project(lines: Line[], inp: Inputs, o: { monthlySaving: number; returns: any; milestone: number; today: string }) {
  const investable0 = lines.filter((l) => l.side === "asset" && l.assetClass && l.assetClass !== "real").reduce((a, l) => a + l.value, 0);
  const realItems = lines.filter((l) => l.side === "asset" && l.assetClass === "real");
  const loans = lines.filter((l) => l.side === "liability");
  const loanAt = (l: Line, mm: number) => {
    if (l.group === "cards") return 0; // card bills are paid each month
    if (!l.emi || !l.rate) return l.endDate && monthsBetweenDays(o.today, l.endDate) < mm ? 0 : l.value; // interest-only / unknown: stays until end
    let bal = l.value; const r = l.rate / 1200;
    for (let i = 0; i < mm && bal > 1; i++) bal = bal * (1 + r) - l.emi;
    return Math.max(0, bal);
  };
  const scenarios = { cautious: Number(o.returns?.cautious) || 8, expected: Number(o.returns?.expected) || 11, strong: Number(o.returns?.strong) || 13 };
  const months = 12 * 10;
  const run = (rate: number) => {
    const out: { m: number; net: number }[] = [];
    let inv = investable0, crossed: number | null = null;
    for (let m = 1; m <= months; m++) {
      inv = inv * (1 + rate / 1200) + o.monthlySaving;
      // Once a loan is finished, its EMI is saved too.
      inv += loans.filter((l) => l.emi && loanAt(l, m) <= 1).reduce((a, l) => a + (l.emi || 0), 0);
      const real = realItems.reduce((a, l) => a + l.value * Math.pow(1 + (l.rate || 0) / 100, m / 12), 0);
      const debt = loans.reduce((a, l) => a + loanAt(l, m), 0);
      const net = inv + real - debt;
      out.push({ m, net });
      if (crossed == null && net >= o.milestone) crossed = m;
    }
    return { out, crossed };
  };
  const res = Object.fromEntries(Object.entries(scenarios).map(([k, r]) => [k, run(r)])) as Record<string, ReturnType<typeof run>>;
  const monthLabel = (m: number | null) => (m == null ? null : shiftMonth(o.today.slice(0, 7), m));
  const y0 = Number(o.today.slice(0, 4));
  const years = Array.from({ length: 10 }, (_, i) => y0 + i + 1).map((y) => {
    const m = (y - y0) * 12 - Number(o.today.slice(5, 7)) + 12; // December of year y
    const pick = (k: string) => Math.round(res[k].out[Math.min(months, Math.max(1, m)) - 1].net);
    return { year: y, cautious: pick("cautious"), expected: pick("expected"), strong: pick("strong") };
  });
  return {
    scenarios, years, milestone: o.milestone,
    milestoneAt: { cautious: monthLabel(res.cautious.crossed), expected: monthLabel(res.expected.crossed), strong: monthLabel(res.strong.crossed) },
    in10y: years[years.length - 1],
    fiYear: (fi: number) => {
      if (!fi) return null;
      let inv = investable0;
      for (let m = 1; m <= 12 * 40; m++) {
        inv = inv * (1 + scenarios.expected / 1200) + o.monthlySaving;
        const debt = loans.reduce((a, l) => a + (m <= months ? loanAt(l, m) : 0), 0);
        if (inv - debt >= fi) return shiftMonth(o.today.slice(0, 7), m);
      }
      return null;
    },
  };
}

function goalStatus(g: any, lines: Line[], net: number, expected: number, today: string) {
  const keys: string[] = g.linked_keys || [];
  const have = keys.includes("networth") ? net : lines.filter((l) => keys.includes(l.key)).reduce((a, l) => a + (l.side === "asset" ? l.value : -l.value), 0);
  const target = Number(g.target);
  const n = g.target_date ? Math.max(0, Math.round(monthsBetweenDays(today, String(g.target_date).slice(0, 10)))) : null;
  const i = expected / 1200;
  let needed: number | null = null;
  if (n != null && n > 0 && have < target) needed = Math.max(0, ((target - have * Math.pow(1 + i, n)) * i) / (Math.pow(1 + i, n) - 1));
  const monthly = Number(g.monthly) || 0;
  // When would it be reached at the current monthly amount?
  let eta: string | null = null;
  if (have >= target) eta = today.slice(0, 7);
  else { let v = have; for (let m = 1; m <= 600; m++) { v = v * (1 + i) + monthly; if (v >= target) { eta = shiftMonth(today.slice(0, 7), m); break; } } }
  const status = have >= target ? "done" : needed == null ? (eta ? "on track" : "no date") : monthly >= needed * 0.95 ? "on track" : "behind";
  return { id: g.id, name: g.name, target, targetDate: g.target_date, linkedKeys: keys, monthly, have: Math.round(have), pct: target ? Math.min(100, (have / target) * 100) : 0, needed: needed == null ? null : Math.round(needed), eta, status };
}

export const __test = { buildLines, explainChange, project, goalStatus, bestPrepay };

// Called by the combined-snapshot cron: keeps today's net worth row current
// (and rebuilds history the first time), without the page being opened.
export async function snapshotToday() {
  const today = todayIst();
  const inp = await loadInputs();
  const { count } = await supabaseAdmin.from("nw_snapshots").select("day", { count: "exact", head: true }).eq("reconstructed", true);
  if (!count) await backfill(inp, today);
  const lines = buildLines(inp, today);
  await saveSnapshot(lines, today);
  return totals(lines);
}
