// Spend alerts. Run by the Gmail Apps Script every 15 minutes (right after it
// posts new bank emails) via GET /api/spends/alerts. Each alert is sent once
// (spend_alert_log), to Telegram when the dashboard already has it set up,
// and returned as an email for the script to send from your own inbox.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { ensureTelegramWebhook, isTelegramConfigured, sendTelegramMessage } from "@/lib/telegram";
import { sendSpendAsks } from "./telegram-ask";
import { loadSpendData, type SpendData, type Txn } from "./data";
import { buildOverview, detectRecurring, findFlags, istDate, todayIst } from "./summary";
import { loadBankInputs, runningBalance } from "@/lib/bank/running";

const DAY = 86_400_000;
const IST = 330 * 60 * 1000;
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

export type RuleDef = { id: string; group: "budget" | "unusual" | "reminders"; name: string; desc: string; on: boolean; value?: number; unit?: string; instant?: boolean };

// Defaults; the page saves overrides in spend_settings.alert_rules.
export const RULES: RuleDef[] = [
  { id: "budget80", group: "budget", name: "Category at 80% of budget", desc: "Once per category per month", on: true, value: 80, unit: "%" },
  { id: "budget100", group: "budget", name: "Category over budget", desc: "When a category crosses 100%", on: true },
  { id: "forecast", group: "budget", name: "Month on track to go over", desc: "When the projected month-end crosses your total budget (checked once a day)", on: true },
  { id: "dailySafe", group: "budget", name: "Today over safe-to-spend", desc: "Today's spends go over your per-day safe limit", on: true },
  { id: "askNew", group: "unusual", name: "Confirm the category of new spends", desc: "Every payment to a merchant without a confirmed category — tap the link to confirm", on: true, instant: true },
  { id: "bigTxn", group: "unusual", name: "Large spend", desc: "Any single payment at or above this amount", on: true, value: 2000, unit: "₹", instant: true },
  { id: "unusual", group: "unusual", name: "Unusual for this merchant", desc: "Bill is this many times your usual at that merchant", on: true, value: 3, unit: "×", instant: true },
  { id: "duplicate", group: "unusual", name: "Possible duplicate charge", desc: "Same merchant and amount within 10 minutes", on: true, instant: true },
  { id: "newMerchant", group: "unusual", name: "New merchant", desc: "First payment to a merchant not seen before, at or above this amount", on: false, value: 300, unit: "₹" },
  { id: "recurringDue", group: "reminders", name: "Upcoming recurring payment", desc: "Bills and subscriptions seen in past months, and HDFC AutoPay notices", on: true, value: 2, unit: "days before" },
  { id: "priceUp", group: "reminders", name: "Subscription price went up", desc: "A recurring charge is higher than before", on: true },
  { id: "digest", group: "reminders", name: "Daily digest", desc: "Today's total, top categories and tomorrow's dues", on: true, value: 21, unit: ":00 IST" },
  { id: "weekly", group: "reminders", name: "Weekly summary", desc: "Sunday evening: week vs last week and budget status", on: false, value: 20, unit: ":00 IST" },
  { id: "bankCheck", group: "reminders", name: "Confirm your HDFC balance", desc: "When the running balance goes below zero or hasn't been confirmed for 2 weeks (HDFC doesn't email every credit)", on: true, instant: false },
  { id: "feedStopped", group: "reminders", name: "Email feed stopped", desc: "No bank alert email for this many hours, so spends may be missing", on: true, value: 48, unit: "hours", instant: true },
];

export function effectiveRules(saved: Record<string, { on?: boolean; value?: number }>) {
  return RULES.map((r) => ({ ...r, on: saved[r.id]?.on ?? r.on, value: saved[r.id]?.value ?? r.value }));
}

type Out = { key: string; level: "urgent" | "warn" | "info"; title: string; body: string; instant: boolean; ask?: boolean; txn?: Txn };

export function computeSpendAlerts(d: SpendData, nowMs = Date.now()): Out[] {
  const R = Object.fromEntries(effectiveRules(d.alertRules).map((r) => [r.id, r]));
  const today = todayIst();
  const ym = today.slice(0, 7);
  const ov = buildOverview(d, ym);
  const hour = new Date(nowMs + IST).getUTCHours();
  const out: Out[] = [];

  // Budget levels.
  for (const c of ov.cats) {
    if (!c.budget) continue;
    const pct = (c.spent / c.budget) * 100;
    if (R.budget100.on && pct >= 100) out.push({ key: `budget100:${c.name}:${ym}`, level: "urgent", instant: false, title: `${c.name} is over budget`, body: `${inr(c.spent)} of ${inr(c.budget)} (+${inr(c.spent - c.budget)}). Month left: ${inr(ov.left)} · ${inr(ov.safePerDay)}/day safe.` });
    else if (R.budget80.on && pct >= (R.budget80.value ?? 80)) out.push({ key: `budget80:${c.name}:${ym}`, level: "warn", instant: false, title: `${c.name} at ${Math.round(pct)}% of budget`, body: `${inr(c.spent)} of ${inr(c.budget)} · ${inr(c.budget - c.spent)} left with ${ov.daysLeft} day(s) to go.` });
  }
  // Forecast (once a day, after noon so the day's pattern is in).
  if (R.forecast.on && ov.budget > 0 && hour >= 12) {
    const elapsed = ov.daysInMonth - ov.daysLeft + 1;
    const projected = ov.spent + (ov.spent / Math.max(1, elapsed)) * (ov.daysLeft - 1);
    if (projected > ov.budget && elapsed >= 7) out.push({ key: `forecast:${today}`, level: "warn", instant: false, title: `On track to spend ${inr(projected)} this month`, body: `That's ${inr(projected - ov.budget)} over your ${inr(ov.budget)} budget. Keep to ${inr(ov.safePerDay)}/day to stay inside it.` });
  }
  // Safe-to-spend crossed today.
  if (R.dailySafe.on && ov.isCurrent && ov.safePerDay > 0 && ov.spentToday > ov.safePerDay) {
    out.push({ key: `dailySafe:${today}`, level: "warn", instant: false, title: `Today's spends crossed ${inr(ov.safePerDay)}`, body: `${inr(ov.spentToday)} spent today, your safe-to-spend was ${inr(ov.safePerDay)}.` });
  }

  // Single payments in the last 2 days.
  const recent = d.txns.filter((t) => t.dir === "out" && !t.excluded && !t.isCardBill && t.category !== "Investments" && t.category !== "Transfers" && +new Date(t.at) > nowMs - 2 * DAY);
  const flags = findFlags(d, ym, Object.fromEntries(Object.entries(R).map(([k, r]) => [k, { on: r.on, value: r.value }])));
  const flagged = new Set(flags.filter((f) => (f.kind === "unusual" && R.unusual.on) || (f.kind === "duplicate" && R.duplicate.on)).map((f) => f.txnKey));
  if (R.bigTxn.on) for (const t of recent) if (t.amount >= (R.bigTxn.value ?? 2000) && !flagged.has(t.key)) out.push({ key: `big:${t.key}`, level: "warn", instant: true, title: `Large spend: ${t.merchant} ${inr(t.amount)}`, body: `${istDate(t.at)} · ${t.mode} · ${t.category}` });
  for (const f of flags) {
    if (+new Date(f.at) < nowMs - 2 * DAY) continue;
    if (f.kind === "unusual" && R.unusual.on) out.push({ key: f.key, level: "warn", instant: true, title: f.title, body: f.sub });
    if (f.kind === "duplicate" && R.duplicate.on) out.push({ key: f.key, level: "urgent", instant: true, title: f.title, body: `${f.sub}. If you paid once, raise it with the bank or merchant.` });
    if (f.kind === "new" && R.newMerchant.on) out.push({ key: f.key, level: "info", instant: false, title: f.title, body: f.sub });
  }

  // Ask for a category on anything not yet confirmed (merged into one message when sent).
  if (R.askNew.on) for (const t of d.txns) {
    if (t.dir !== "out" || t.excluded || !t.needsConfirm || +new Date(t.at) < nowMs - 2 * DAY) continue;
    out.push({ key: `ask:${t.key}`, level: "info", instant: true, ask: true, txn: t, title: `${t.merchant} ${inr(t.amount)}`, body: t.suggested ? `looks like ${t.suggested}` : "no guess — please pick" });
  }

  // Recurring payments due soon, and price rises.
  const rec = detectRecurring(d, ym);
  const lead = R.recurringDue.value ?? 2;
  for (const r of rec) {
    const daysTo = Math.round((+new Date(r.nextDue + "T00:00:00Z") - +new Date(today + "T00:00:00Z")) / DAY);
    if (R.recurringDue.on && daysTo >= 0 && daysTo <= lead) out.push({ key: `due:${r.name}:${r.nextDue}`, level: "info", instant: false, title: `${r.name} ~${inr(r.amount)} due ${daysTo === 0 ? "today" : `in ${daysTo} day${daysTo > 1 ? "s" : ""}`}`, body: `Seen in ${r.months} of the last 4 months · expected ${r.nextDue}` });
    if (R.priceUp.on && r.priceUp && r.lastAt.slice(0, 7) === ym) out.push({ key: `priceUp:${r.name}:${r.lastAt}`, level: "info", instant: false, title: `${r.name} now costs ${inr(r.amount)}`, body: `Higher than earlier months · charged ${r.lastAt}` });
  }

  // Daily digest and weekly summary.
  if (R.digest.on && hour >= (R.digest.value ?? 21)) {
    const todays = d.txns.filter((t) => istDate(t.at) === today && t.dir === "out" && !t.excluded && !t.isCardBill);
    const byCat = new Map<string, number>();
    for (const t of todays) byCat.set(t.category, (byCat.get(t.category) || 0) + t.amount);
    const tops = [...byCat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} ${inr(v)}`).join(" · ");
    const tomorrow = new Date(+new Date(today + "T00:00:00Z") + DAY).toISOString().slice(0, 10);
    const dues = rec.filter((r) => r.nextDue === tomorrow).map((r) => `${r.name} ~${inr(r.amount)}`).join(", ");
    out.push({ key: `digest:${today}`, level: "info", instant: false, title: `Today ${inr(ov.spentToday)} · ${todays.length} payment${todays.length === 1 ? "" : "s"}`, body: `${tops || "No spends today"}.${ov.budget ? ` Month: ${inr(ov.spent)} of ${inr(ov.budget)}, ${inr(ov.left)} left.` : ""}${dues ? ` Tomorrow: ${dues}.` : ""}` });
  }
  const dow = new Date(nowMs + IST).getUTCDay();
  if (R.weekly.on && dow === 0 && hour >= (R.weekly.value ?? 20)) {
    const sum = (from: number, to: number) => d.txns.filter((t) => t.dir === "out" && !t.excluded && !t.isCardBill && +new Date(t.at) >= from && +new Date(t.at) < to).reduce((s, t) => s + t.amount, 0);
    const wk = sum(nowMs - 7 * DAY, nowMs), prev = sum(nowMs - 14 * DAY, nowMs - 7 * DAY);
    out.push({ key: `weekly:${today}`, level: "info", instant: false, title: `This week ${inr(wk)}`, body: `${prev ? `${wk >= prev ? "+" : "−"}${Math.abs(Math.round(((wk - prev) / prev) * 100))}% vs last week. ` : ""}Month so far ${inr(ov.spent)}${ov.budget ? ` of ${inr(ov.budget)}` : ""}${ov.overCats.length ? ` · over: ${ov.overCats.join(", ")}` : ""}.` });
  }

  // Feed health: no bank email at all for N hours.
  if (R.feedStopped.on) {
    const lastEmail = d.txns.find((t) => t.source === "email");
    const hrs = R.feedStopped.value ?? 48;
    if (lastEmail && +new Date(lastEmail.at) < nowMs - hrs * 3600_000 - 12 * 3600_000) {
      out.push({ key: `feed:${today}`, level: "warn", instant: true, title: `No bank alert email for ${hrs}+ hours`, body: `Last one: ${lastEmail.merchant} on ${istDate(lastEmail.at)}. Check HDFC email alerts are on and the Gmail sync script is running, or spends will be missing.` });
    }
  }
  return out;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Sends what hasn't been sent yet. Non-urgent alerts wait for 8 AM–10 PM IST.
export async function runSpendAlerts(appUrl: string, opts: { dryRun?: boolean } = {}) {
  const d = await loadSpendData(5);
  const all = computeSpendAlerts(d);
  // Running bank balance needs a real figure now and then.
  try {
    const on = d.alertRules.bankCheck?.on ?? true;
    const bk = on ? runningBalance(await loadBankInputs()) : null;
    if (bk?.needsCheck) {
      const wk = Math.floor(Date.now() / (7 * 86_400_000));
      all.push({ key: `bankCheck:${wk}${bk.negative ? ":neg" : ""}`, level: "info", instant: false,
        title: bk.negative ? `HDFC running balance is below zero (${inr(bk.balance)})` : `Confirm your HDFC balance`,
        body: `Last confirmed ${bk.ageDays} days ago. Open the HDFC app and enter today's balance: ${appUrl}/dashboard/networth` });
    }
  } catch { /* bank tables missing */ }
  const hour = new Date(Date.now() + IST).getUTCHours();
  const awake = hour >= 8 && hour < 22;
  const due = all.filter((a) => a.instant || awake);
  if (!due.length) return { sent: [], emails: [] as any[] };

  const { data: logged } = await supabaseAdmin.from("spend_alert_log").select("dedupe_key").in("dedupe_key", due.map((a) => a.key));
  const seen = new Set((logged || []).map((r: any) => r.dedupe_key));
  const fresh = due.filter((a) => !seen.has(a.key));
  if (!fresh.length || opts.dryRun) return { sent: fresh, emails: [] as any[] };

  await supabaseAdmin.from("spend_alert_log").upsert(fresh.map((a) => ({ dedupe_key: a.key, title: a.ask ? `Confirm category: ${a.title}` : a.title, body: a.body, level: a.level })), { onConflict: "dedupe_key" });

  // "Confirm the category" asks. Email: one message with a link to the review list.
  // Telegram: one message per spend with the categories as buttons (lib/spends/telegram-ask.ts).
  const asks = fresh.filter((a) => a.ask);
  const plain: Out[] = fresh.filter((a) => !a.ask);
  const askList = (list: Out[], n = list.length): Out => ({
    key: "ask", level: "info", instant: true,
    title: n === 1 ? `New spend: ${list[0].title} — which category?` : `${n} new spends need a category`,
    body: list.slice(0, 12).map((a) => `• ${a.title} (${a.body})`).join("\n") + (list.length > 12 ? `\n…and ${list.length - 12} more` : "") + `\nConfirm: ${appUrl}/dashboard/spends?tab=transactions&review=1`,
  });
  const sendList: Out[] = asks.length ? [...plain, askList(asks)] : plain;

  const icon = (a: Out) => (a.level === "urgent" ? "🔴" : a.level === "warn" ? "🟠" : "🔵");
  if (isTelegramConfigured()) {
    const { data: users } = await supabaseAdmin.from("users").select("telegram_chat_id").not("telegram_chat_id", "is", null);
    const chatIds: string[] = (users || []).map((u: any) => String(u.telegram_chat_id));
    let tgList: Out[] = plain;
    const askTxns = asks.map((a) => a.txn).filter(Boolean) as Txn[];
    if (askTxns.length && chatIds.length) {
      try {
        await ensureTelegramWebhook(appUrl);
        const left = await sendSpendAsks(askTxns, chatIds, appUrl);
        const leftKeys = new Set(left.map((t) => t.key));
        const rest = asks.filter((a) => a.txn && leftKeys.has(a.txn.key));
        if (rest.length) tgList = [...plain, askList(rest)];
      } catch {
        // Buttons failed (table missing, webhook refused…): fall back to the plain list.
        tgList = sendList;
      }
    }
    for (const chatId of chatIds) for (const a of tgList) {
      try { await sendTelegramMessage({ chatId, text: `${icon(a)} <b>${esc(a.title)}</b>\n${esc(a.body)}\n<i>Dhan · Spends</i>` }); } catch { /* email still goes */ }
    }
  }
  const emails = !d.emailAlerts ? [] : sendList.map((a) => ({
    subject: `${icon(a)} ${a.title}`,
    text: `${a.body}\n\nOpen: ${appUrl}/dashboard/spends`,
    html:
      `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111">` +
      `<p style="font-size:17px;font-weight:bold;margin:0 0 8px">${esc(a.title)}</p><p style="margin:0 0 14px">${esc(a.body)}</p>` +
      `<a href="${appUrl}/dashboard/spends" style="display:inline-block;background:#c99a48;color:#1a1306;padding:10px 16px;border-radius:999px;text-decoration:none;font-weight:bold">Open Spends</a>` +
      `<p style="color:#666;font-size:12px;margin-top:18px">Sent by your Dhan Vault spends tracker.</p></div>`,
  }));
  return { sent: fresh, emails };
}
