// Numbers for the Spends page: month overview (budget vs spent, safe-to-spend,
// daily trend), analytics (6-month trend, forecast, money flow, payment modes,
// merchants, day/time pattern, recurring payments, things worth a look).
import { UNCAT, budgetsFor, merchantKey, type SpendData, type Txn } from "./data";

const DAY = 86_400_000;
const IST = 330 * 60 * 1000;
export const istDate = (iso: string) => new Date(+new Date(iso) + IST).toISOString().slice(0, 10);
export const istMonth = (iso: string) => istDate(iso).slice(0, 7);
export const todayIst = () => new Date(Date.now() + IST).toISOString().slice(0, 10);
const daysInMonth = (ym: string) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
export const shiftMonth = (ym: string, n: number) => {
  const d = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthLabel = (ym: string) => `${MON[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
const round = (n: number) => Math.round(n);
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function spendCategoryNames(d: SpendData) {
  const set = new Set(d.categories.filter((c) => c.is_spend).map((c) => c.name));
  set.add(UNCAT);
  return set;
}

// Net spend of a set of rows: money out minus refunds, in spend categories only.
function isSpendRow(t: Txn, spendCats: Set<string>) {
  return !t.excluded && !t.isCardBill && (t.dir === "out" || t.isRefund) && spendCats.has(t.category);
}
const signed = (t: Txn) => (t.dir === "out" ? t.amount : -t.amount);

export function monthRows(d: SpendData, ym: string) {
  return d.txns.filter((t) => istMonth(t.at) === ym);
}

export function buildOverview(d: SpendData, ym: string) {
  const spendCats = spendCategoryNames(d);
  const today = todayIst();
  const dim = daysInMonth(ym);
  const isCurrent = today.slice(0, 7) === ym;
  const dayNo = isCurrent ? +today.slice(8, 10) : today.slice(0, 7) > ym ? dim : 0;
  const daysLeft = isCurrent ? dim - dayNo + 1 : 0; // today counts as still spendable

  const rows = monthRows(d, ym);
  const spend = rows.filter((t) => isSpendRow(t, spendCats));
  // Refunds with no category match (merchant "Refund") reduce the merchant's
  // category only when we know it; otherwise they sit in Uncategorised.
  const spent = Math.max(0, spend.reduce((s, t) => s + signed(t), 0));
  const monthBudget = budgetsFor(d, ym);
  const budgetCats = d.categories.filter((c) => c.is_spend).map((c) => ({ ...c, budget: monthBudget.get(c.name)?.amount ?? c.budget }));
  const budget = budgetCats.reduce((s, c) => s + c.budget, 0);
  const customBudget = d.categories.some((c) => c.is_spend && monthBudget.get(c.name)?.custom);

  // Spent so far today (for safe-to-spend) and per day.
  const daily = Array.from({ length: dim }, (_, i) => ({ day: i + 1, amount: 0 }));
  for (const t of spend) daily[+istDate(t.at).slice(8, 10) - 1].amount += signed(t);
  const spentBeforeToday = isCurrent ? daily.slice(0, dayNo - 1).reduce((s, x) => s + x.amount, 0) : spent;
  const leftForRest = budget - spentBeforeToday;
  const safePerDay = isCurrent && daysLeft > 0 ? Math.max(0, leftForRest / daysLeft) : 0;
  const spentToday = isCurrent ? daily[dayNo - 1].amount : 0;

  const byCat = new Map<string, { spent: number; n: number }>();
  for (const t of spend) {
    const e = byCat.get(t.category) || { spent: 0, n: 0 };
    e.spent += signed(t);
    if (t.dir === "out") e.n += 1;
    byCat.set(t.category, e);
  }
  const cats = budgetCats.map((c) => {
    const e = byCat.get(c.name) || { spent: 0, n: 0 };
    const s = Math.max(0, e.spent);
    return { name: c.name, color: c.color, budget: c.budget, spent: round(s), left: round(c.budget - s), pct: c.budget ? round((s / c.budget) * 100) : null, n: e.n };
  });
  const unc = byCat.get(UNCAT);
  if (unc && unc.spent > 0) cats.push({ name: UNCAT, color: "#5cc8d6", budget: 0, spent: round(unc.spent), left: 0, pct: null, n: unc.n });

  // Same point last month, for a fair "vs last month".
  const prev = shiftMonth(ym, -1);
  const prevRows = monthRows(d, prev).filter((t) => isSpendRow(t, spendCats));
  const cutoff = isCurrent ? dayNo : dim;
  const prevToDate = prevRows.filter((t) => +istDate(t.at).slice(8, 10) <= cutoff).reduce((s, t) => s + signed(t), 0);
  const vsLastMonthPct = prevToDate > 0 ? ((spent - prevToDate) / prevToDate) * 100 : null;

  const small = spend.filter((t) => t.dir === "out" && t.amount <= 500);
  const elapsed = isCurrent ? dayNo : dim;

  return {
    month: ym,
    label: monthLabel(ym),
    isCurrent,
    daysInMonth: dim,
    daysLeft,
    spent: round(spent),
    budget: round(budget),
    customBudget,
    left: round(budget - spent),
    pct: budget ? round((spent / budget) * 100) : null,
    safePerDay: round(safePerDay),
    spentToday: round(spentToday),
    avgDaily: elapsed ? round(spent / elapsed) : 0,
    dailyBudget: round(budget / dim),
    vsLastMonthPct,
    small: { n: small.length, amount: round(small.reduce((s, t) => s + t.amount, 0)) },
    daily: daily.map((x) => ({ ...x, amount: round(x.amount) })),
    cats,
    overCats: cats.filter((c) => c.budget > 0 && c.spent > c.budget).map((c) => c.name),
    uncategorised: rows.filter((t) => !t.excluded && t.dir === "out" && t.needsConfirm).length,
  };
}

export function buildAnalytics(d: SpendData, ym: string) {
  const spendCats = spendCategoryNames(d);
  const ov = buildOverview(d, ym);
  const catColor = new Map(d.categories.map((c) => [c.name, c.color]));
  catColor.set(UNCAT, "#5cc8d6");

  // ---- 6-month trend, top 5 categories + rest --------------------------------
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(ym, i - 5));
  const perMonth = months.map((m) => {
    const map = new Map<string, number>();
    for (const t of monthRows(d, m)) if (isSpendRow(t, spendCats)) map.set(t.category, (map.get(t.category) || 0) + signed(t));
    return map;
  });
  const totals = new Map<string, number>();
  for (const mp of perMonth) for (const [k, v] of mp) totals.set(k, (totals.get(k) || 0) + v);
  const top = [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k]) => k);
  const trend = months.map((m, i) => {
    const mp = perMonth[i];
    const segs = top.map((k) => ({ name: k, color: catColor.get(k) || "#a3adc2", amount: round(Math.max(0, mp.get(k) || 0)) }));
    const rest = [...mp.entries()].filter(([k]) => !top.includes(k)).reduce((s, [, v]) => s + v, 0);
    segs.push({ name: "Everything else", color: "#56607a", amount: round(Math.max(0, rest)) });
    return { month: m, label: MON[+m.slice(5, 7) - 1], total: segs.reduce((s, x) => s + x.amount, 0), segs };
  });
  const legend = [...top.map((k) => ({ name: k, color: catColor.get(k) || "#a3adc2" })), { name: "Everything else", color: "#56607a" }];

  // ---- Forecast ---------------------------------------------------------------
  const elapsed = ov.isCurrent ? ov.daysInMonth - ov.daysLeft + 1 : ov.daysInMonth;
  const forecast = ov.isCurrent ? round(ov.spent + (ov.spent / Math.max(1, elapsed)) * (ov.daysLeft - 1)) : ov.spent;
  const likelyOver = ov.cats
    .filter((c) => c.budget > 0)
    .map((c) => ({ ...c, projected: ov.isCurrent ? round(c.spent + (c.spent / Math.max(1, elapsed)) * (ov.daysLeft - 1)) : c.spent }))
    .filter((c) => c.projected > c.budget)
    .sort((a, b) => b.projected / b.budget - a.projected / a.budget)
    .slice(0, 4)
    .map((c) => ({ name: c.name, spent: c.spent, budget: c.budget, projected: c.projected, already: c.spent > c.budget }));

  // ---- Money flow (this month) -----------------------------------------------
  const rows = monthRows(d, ym).filter((t) => !t.excluded);
  const inflow = rows.filter((t) => t.dir === "in" && !t.isRefund && t.category !== "Transfers");
  const income = round(inflow.reduce((s, t) => s + t.amount, 0));
  const sumCat = (name: string) => round(rows.filter((t) => t.dir === "out" && (t.category === name || (name === "EMIs & card bills" && t.isCardBill))).reduce((s, t) => s + t.amount, 0));
  const flow = { income, spends: ov.spent, emis: sumCat("EMIs & card bills"), invested: sumCat("Investments"), transfers: sumCat("Transfers") };

  // ---- Payment modes ------------------------------------------------------------
  const spendRows = rows.filter((t) => isSpendRow(t, spendCats) && t.dir === "out");
  const modeMap = new Map<string, { amount: number; n: number }>();
  for (const t of spendRows) {
    const k = t.mode.startsWith("Credit card") ? "Credit card" : t.mode;
    const e = modeMap.get(k) || { amount: 0, n: 0 };
    e.amount += t.amount; e.n += 1;
    modeMap.set(k, e);
  }
  const modeTotal = [...modeMap.values()].reduce((s, e) => s + e.amount, 0) || 1;
  const modes = [...modeMap.entries()].sort((a, b) => b[1].amount - a[1].amount)
    .map(([name, e]) => ({ name, amount: round(e.amount), n: e.n, pct: round((e.amount / modeTotal) * 100) }));

  // ---- Merchants: this month vs average of the 3 months before -----------------
  const prev3 = [1, 2, 3].map((i) => shiftMonth(ym, -i));
  const mAgg = (rs: Txn[]) => {
    const mp = new Map<string, { name: string; cat: string; amount: number; n: number }>();
    for (const t of rs) {
      const k = merchantKey(t.merchant);
      const e = mp.get(k) || { name: t.merchant, cat: t.category, amount: 0, n: 0 };
      e.amount += t.amount; e.n += 1;
      mp.set(k, e);
    }
    return mp;
  };
  const nowM = mAgg(spendRows);
  const beforeM = mAgg(d.txns.filter((t) => prev3.includes(istMonth(t.at)) && isSpendRow(t, spendCats) && t.dir === "out"));
  const merchants = [...nowM.entries()].sort((a, b) => b[1].amount - a[1].amount).slice(0, 8).map(([k, e]) => {
    const b = beforeM.get(k);
    const avg3 = b ? b.amount / 3 : 0;
    return { name: e.name, category: e.cat, amount: round(e.amount), n: e.n, avgTicket: round(e.amount / e.n), vs3m: avg3 > 0 ? round(((e.amount - avg3) / avg3) * 100) : null };
  });

  // ---- When you spend (only rows whose email had a time) ------------------------
  const lookback = d.txns.filter((t) => t.timeKnown && isSpendRow(t, spendCats) && t.dir === "out" && +new Date(t.at) > Date.now() - 90 * DAY);
  const heat = Array.from({ length: 7 }, () => [0, 0, 0, 0]);
  for (const t of lookback) {
    const ist = new Date(+new Date(t.at) + IST);
    const dow = (ist.getUTCDay() + 6) % 7; // Mon = 0
    const h = ist.getUTCHours();
    const slot = h >= 5 && h < 12 ? 0 : h < 17 && h >= 12 ? 1 : h >= 17 && h < 22 ? 2 : 3;
    heat[dow][slot] += t.amount;
  }
  const heatMax = Math.max(1, ...heat.flat());
  const weekend = heat[5].concat(heat[6]).reduce((s, x) => s + x, 0);
  const heatTotal = heat.flat().reduce((s, x) => s + x, 0);

  // ---- Recurring ------------------------------------------------------------------
  const recurring = detectRecurring(d, ym);

  // ---- Insights -----------------------------------------------------------------
  const insights: { tag: string; tone: "bad" | "good" | "info" | "accent"; title: string; sub: string }[] = [];
  const catNow = new Map(ov.cats.map((c) => [c.name, c.spent]));
  const catPrev = new Map<string, number>();
  for (const t of d.txns) if (prev3.includes(istMonth(t.at)) && isSpendRow(t, spendCats)) catPrev.set(t.category, (catPrev.get(t.category) || 0) + signed(t) / 3);
  const scale = ov.isCurrent ? ov.daysInMonth / Math.max(1, elapsed) : 1; // compare a full-month pace
  const changes = [...catNow.entries()].filter(([k]) => (catPrev.get(k) || 0) > 500)
    .map(([k, v]) => ({ k, v, p: catPrev.get(k)!, chg: ((v * scale - catPrev.get(k)!) / catPrev.get(k)!) * 100 }));
  const upMost = changes.filter((c) => c.chg > 15).sort((a, b) => b.chg - a.chg)[0];
  const downMost = changes.filter((c) => c.chg < -10).sort((a, b) => a.chg - b.chg)[0];
  if (upMost) insights.push({ tag: "Trend", tone: "bad", title: `${upMost.k} running ${round(upMost.chg)}% above usual`, sub: `On pace for ₹${round(upMost.v * scale).toLocaleString("en-IN")} vs ₹${round(upMost.p).toLocaleString("en-IN")} three-month average` });
  if (ov.budget > 0) insights.push({ tag: "Forecast", tone: forecast > ov.budget ? "bad" : "accent", title: `Month ends ~₹${forecast.toLocaleString("en-IN")}`, sub: forecast > ov.budget ? `₹${(forecast - ov.budget).toLocaleString("en-IN")} over budget at this pace` : `₹${(ov.budget - forecast).toLocaleString("en-IN")} under budget if the pace holds` });
  if (lookback.length >= 20 && heatTotal > 0) insights.push({ tag: "Habit", tone: "info", title: `Weekends are ${round((weekend / heatTotal) * 100)}% of spend`, sub: "Last 90 days, payments with a time on the email" });
  if (downMost) insights.push({ tag: "Saving", tone: "good", title: `${downMost.k} ${round(-downMost.chg)}% below usual`, sub: `₹${round(downMost.v).toLocaleString("en-IN")} so far this month` });
  if (insights.length < 4 && ov.small.n) insights.push({ tag: "Small spends", tone: "info", title: `${ov.small.n} payments of ₹500 or less`, sub: `₹${ov.small.amount.toLocaleString("en-IN")} — no SMS for these from 1 Jan 2027, email still comes` });

  return {
    overview: ov,
    trend,
    legend,
    trendMax: Math.max(ov.budget, ...trend.map((t) => t.total), 1),
    forecast,
    likelyOver,
    flow,
    modes,
    merchants,
    heat: heat.map((r, i) => ({ day: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][i], cells: r.map((v) => round((v / heatMax) * 100) / 100) })),
    heatRows: lookback.length,
    recurring,
    flags: findFlags(d, ym),
    insights: insights.slice(0, 4),
  };
}

// Same merchant charged in at least 3 of the last 4 months at a similar amount,
// plus AutoPay mandates HDFC has announced.
export function detectRecurring(d: SpendData, ym: string) {
  const months = [0, 1, 2, 3].map((i) => shiftMonth(ym, -i));
  const by = new Map<string, Txn[]>();
  for (const t of d.txns) {
    if (t.dir !== "out" || t.excluded || t.isCardBill || !months.includes(istMonth(t.at))) continue;
    const k = merchantKey(t.merchant);
    if (!k || k === "unknown" || /atm/.test(k)) continue;
    (by.get(k) || by.set(k, []).get(k)!).push(t);
  }
  const out: { name: string; category: string; amount: number; lastAt: string; nextDue: string; priceUp: boolean; months: number }[] = [];
  for (const list of by.values()) {
    const ms = new Set(list.map((t) => istMonth(t.at)));
    if (ms.size < 3 || list.length > ms.size * 2) continue; // daily tea isn't a subscription
    const amts = list.map((t) => t.amount);
    const med = median(amts);
    if (med < 49 || amts.some((a) => Math.abs(a - med) / med > 0.25)) continue;
    const latest = list[0];
    const last = istDate(latest.at);
    const dueDay = +last.slice(8, 10);
    const nextYm = shiftMonth(last.slice(0, 7), 1);
    const nextDue = `${nextYm}-${String(Math.min(dueDay, daysInMonth(nextYm))).padStart(2, "0")}`;
    const older = list.slice(1).map((t) => t.amount);
    out.push({ name: latest.merchant, category: latest.category, amount: round(latest.amount), lastAt: last, nextDue, priceUp: older.length > 0 && latest.amount > median(older) * 1.05, months: ms.size });
  }
  return out.sort((a, b) => a.nextDue.localeCompare(b.nextDue));
}

// "Worth a look": unusual bills, possible duplicates, new merchants.
export function findFlags(d: SpendData, ym: string, rules: Record<string, { on?: boolean; value?: number }> = d.alertRules) {
  const spendCats = spendCategoryNames(d);
  const unusualX = rules.unusual?.value ?? 3;
  const newMin = rules.newMerchant?.value ?? 300;
  const rows = d.txns.filter((t) => isSpendRow(t, spendCats) && t.dir === "out");
  const flags: { key: string; kind: "unusual" | "duplicate" | "new"; title: string; sub: string; txnKey: string; at: string }[] = [];
  const now = rows.filter((t) => istMonth(t.at) === ym);
  for (const t of now) {
    const k = merchantKey(t.merchant);
    const history = rows.filter((x) => merchantKey(x.merchant) === k && x.at < t.at);
    if (history.length >= 3) {
      const med = median(history.map((x) => x.amount));
      if (t.amount >= 500 && t.amount >= med * unusualX) flags.push({ key: `unusual:${t.key}`, kind: "unusual", txnKey: t.key, at: t.at, title: `${t.merchant} ₹${round(t.amount).toLocaleString("en-IN")} — ${round(t.amount / med)}× your usual`, sub: `${istDate(t.at)} · ${t.mode} · usual ₹${round(med).toLocaleString("en-IN")}` });
    } else if (history.length === 0 && t.category !== "Cash" && t.amount >= newMin && rows.some((x) => x.at < t.at && +new Date(t.at) - +new Date(x.at) > 60 * DAY)) {
      flags.push({ key: `new:${t.key}`, kind: "new", txnKey: t.key, at: t.at, title: `New merchant: ${t.merchant} ₹${round(t.amount).toLocaleString("en-IN")}`, sub: `${istDate(t.at)} · ${t.mode} · first payment here` });
    }
  }
  // Same merchant + amount within 10 minutes (or same day when the email had no time).
  const sorted = [...now].sort((a, b) => a.at.localeCompare(b.at));
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1], b = sorted[i];
    if (merchantKey(a.merchant) !== merchantKey(b.merchant) || Math.abs(a.amount - b.amount) > 0.5 || a.amount < 100) continue;
    const close = a.timeKnown && b.timeKnown ? +new Date(b.at) - +new Date(a.at) <= 10 * 60_000 : false;
    if (close) flags.push({ key: `dupe:${b.key}`, kind: "duplicate", txnKey: b.key, at: b.at, title: `Possible duplicate: ${b.merchant} ₹${round(b.amount).toLocaleString("en-IN")} twice`, sub: `${istDate(b.at)} · within 10 minutes` });
  }
  return flags.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12);
}
