import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getCurrentUser } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isTelegramConfigured } from "@/lib/telegram";
import { budgetsFor, loadSpendData, merchantKey, UNCAT } from "@/lib/spends/data";
import { buildAnalytics, istDate, monthLabel, shiftMonth, todayIst } from "@/lib/spends/summary";
import { effectiveRules } from "@/lib/spends/alerts";
import { parseAxioCsv } from "@/lib/spends/import";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  let d;
  try { d = await loadSpendData(7); }
  catch (e: any) { return NextResponse.json({ error: String(e?.message || e), needsSetup: true }, { status: 500 }); }

  const cur = todayIst().slice(0, 7);
  const qm = req.nextUrl.searchParams.get("month");
  const month = qm && /^\d{4}-\d{2}$/.test(qm) && qm <= shiftMonth(cur, 1) ? qm : cur; // next month allowed, to set its budget early
  const a = buildAnalytics(d, month);

  const { data: dismissed } = await supabaseAdmin.from("spend_alert_log").select("dedupe_key").like("dedupe_key", "dismiss:%").limit(500);
  const gone = new Set((dismissed || []).map((r: any) => r.dedupe_key.slice(8)));
  const { data: log } = await supabaseAdmin.from("spend_alert_log").select("*").not("dedupe_key", "like", "dismiss:%").order("sent_at", { ascending: false }).limit(15);

  const firstEmail = [...d.txns].reverse().find((t) => t.source === "email");
  const { data: bills } = await supabaseAdmin.from("spend_bills").select("id, txn_key").not("txn_key", "is", null).limit(2000);
  const billBy = new Map<string, number>((bills || []).map((x: any) => [x.txn_key, x.id]));
  const { count: backfillPending } = await supabaseAdmin.from("spend_backfill_queue").select("message_id", { count: "exact", head: true }).eq("done", false);
  const txns = d.txns.filter((t) => istDate(t.at).slice(0, 7) === month).map((t) => ({
    key: t.key, at: t.at, timeKnown: t.timeKnown, amount: t.amount, dir: t.dir, merchant: t.merchant,
    category: t.category, catSource: t.catSource, mode: t.mode, source: t.source, excluded: t.excluded, note: t.note, isCardBill: t.isCardBill,
    needsConfirm: t.needsConfirm, suggested: t.suggested, parentKey: t.parentKey, split: t.split, total: t.total, dateChanged: t.dateChanged,
    billId: billBy.get(t.parentKey || t.key) || null,
  }));

  return NextResponse.json({
    month,
    monthLabel: monthLabel(month),
    prevMonth: shiftMonth(month, -1),
    nextMonth: month <= cur ? shiftMonth(month, 1) : null,
    isFuture: month > cur,
    lastSyncAt: d.lastSyncAt,
    backfillPending: backfillPending || 0,
    firstEmailDate: d.emailFrom || (firstEmail ? istDate(firstEmail.at) : null),
    emailFrom: d.emailFrom,
    axio: (() => {
      const ax = d.txns.filter((t) => t.source === "axio");
      return ax.length ? { count: ax.length, from: istDate(ax[ax.length - 1].at), to: istDate(ax[0].at) } : null;
    })(),
    categories: d.categories,
    // This month's budget per category, last month's (to copy), and whether this month has its own.
    monthBudget: d.categories.map((c) => {
      const b = budgetsFor(d, month).get(c.name)!;
      return { category: c.name, amount: b.amount, custom: b.custom, default: c.budget, prev: budgetsFor(d, shiftMonth(month, -1)).get(c.name)!.amount };
    }),
    rules: d.rules,
    ...a,
    flags: a.flags.filter((f) => !gone.has(f.key)),
    txns,
    alerts: {
      rules: effectiveRules(d.alertRules),
      emailAlerts: d.emailAlerts,
      telegram: isTelegramConfigured(),
      log: log || [],
    },
  });
}

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  let b: any;
  try { b = await req.json(); } catch { return NextResponse.json({ error: "invalid JSON" }, { status: 400 }); }
  const fail = (m: string, s = 400) => NextResponse.json({ error: m }, { status: s });
  const ok = (extra: any = {}) => NextResponse.json({ ok: true, ...extra });

  switch (b?.action) {
    // Re-tag one transaction; optionally remember it for the merchant.
    case "categorise": {
      if (!b.key || !b.category) return fail("key and category needed");
      // A part of a split payment: change that part only.
      const part = /#(\d+)$/.exec(b.key);
      if (part) {
        const { error } = await supabaseAdmin.from("spend_splits").update({ category: b.category }).eq("id", +part[1]);
        return error ? fail(error.message, 500) : ok();
      }
      const { error } = await supabaseAdmin.from("spend_overrides").upsert({ txn_key: b.key, category: b.category, updated_at: new Date().toISOString() }, { onConflict: "txn_key" });
      if (error) return fail(error.message, 500);
      if (b.remember && b.merchant) {
        const pattern = merchantKey(b.merchant);
        if (pattern && pattern !== "unknown") {
          await supabaseAdmin.from("spend_rules").upsert({ pattern, match: "exact", category: b.category }, { onConflict: "pattern" });
          // The rule should win over earlier one-off fixes for that merchant.
          await supabaseAdmin.from("spend_overrides").delete().eq("txn_key", b.key);
        }
      }
      return ok();
    }
    // Confirm many at once: [{ key, merchant, category }], remembered per merchant.
    case "confirmMany": {
      const list = Array.isArray(b.items) ? b.items.slice(0, 300) : [];
      const rules = new Map<string, string>();
      const fixes: any[] = [];
      for (const it of list) {
        if (!it?.key || !it?.category || /#\d+$/.test(it.key)) continue;
        const pattern = merchantKey(it.merchant);
        if (b.remember !== false && pattern && pattern !== "unknown") rules.set(pattern, it.category);
        else fixes.push({ txn_key: it.key, category: it.category, updated_at: new Date().toISOString() });
      }
      if (rules.size) {
        const { error } = await supabaseAdmin.from("spend_rules").upsert([...rules].map(([pattern, category]) => ({ pattern, match: "exact", category })), { onConflict: "pattern" });
        if (error) return fail(error.message, 500);
      }
      if (fixes.length) {
        const { error } = await supabaseAdmin.from("spend_overrides").upsert(fixes, { onConflict: "txn_key" });
        if (error) return fail(error.message, 500);
      }
      return ok({ confirmed: list.length });
    }
    // Move a payment to another date (null puts the bank's date back).
    case "setDate": {
      if (!b.key || /#\d+$/.test(b.key)) return fail("key needed");
      const date = b.date && /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : null;
      const { error } = await supabaseAdmin.from("spend_overrides").upsert({ txn_key: b.key, txn_date: date, updated_at: new Date().toISOString() }, { onConflict: "txn_key" });
      return error ? fail(error.message, 500) : ok();
    }
    // Replace the split of one payment: [{ category, amount, note }].
    case "saveSplits": {
      if (!b.key || /#\d+$/.test(b.key)) return fail("key needed");
      const parts = (Array.isArray(b.splits) ? b.splits : [])
        .map((x: any) => ({ category: String(x.category || ""), amount: Math.round(Number(x.amount) * 100) / 100, note: x.note ? String(x.note).slice(0, 120) : null }))
        .filter((x: any) => x.category && x.amount > 0);
      const total = Number(b.total) || 0;
      const sum = parts.reduce((a: number, x: any) => a + x.amount, 0);
      if (total && sum > total + 0.5) return fail(`Split adds up to ₹${sum.toFixed(0)}, more than the payment (₹${total.toFixed(0)})`);
      const del = await supabaseAdmin.from("spend_splits").delete().eq("txn_key", b.key);
      if (del.error) return fail(del.error.message, 500);
      if (parts.length) {
        const { error } = await supabaseAdmin.from("spend_splits").insert(parts.map((x: any) => ({ ...x, txn_key: b.key, source: b.source === "bill" ? "bill" : "manual", bill_id: b.billId || null })));
        if (error) return fail(error.message, 500);
      }
      return ok();
    }
    case "exclude": {
      if (!b.key) return fail("key needed");
      const { error } = await supabaseAdmin.from("spend_overrides").upsert({ txn_key: b.key, excluded: !!b.excluded, updated_at: new Date().toISOString() }, { onConflict: "txn_key" });
      return error ? fail(error.message, 500) : ok();
    }
    case "addRule": {
      const pattern = merchantKey(b.pattern);
      if (!pattern || !b.category) return fail("pattern and category needed");
      const { error } = await supabaseAdmin.from("spend_rules").upsert({ pattern, match: b.match === "contains" ? "contains" : "exact", category: b.category }, { onConflict: "pattern" });
      return error ? fail(error.message, 500) : ok();
    }
    case "deleteRule": {
      const { error } = await supabaseAdmin.from("spend_rules").delete().eq("id", b.id);
      return error ? fail(error.message, 500) : ok();
    }
    case "addManual": {
      const amount = Number(b.amount);
      if (!(amount > 0)) return fail("Enter an amount");
      const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || "") ? b.date : todayIst();
      const at = new Date(Date.parse(`${date}T${/^\d{2}:\d{2}$/.test(b.time || "") ? b.time : "12:00"}:00+05:30`)).toISOString();
      const { error } = await supabaseAdmin.from("spend_manual").insert({
        external_id: `manual:${randomUUID()}`, txn_at: at, amount, direction: b.direction === "credit" ? "credit" : "debit",
        merchant: String(b.merchant || "Cash spend").slice(0, 80), category: b.category || null, mode: b.mode || "Cash", note: b.note ? String(b.note).slice(0, 200) : null,
      });
      return error ? fail(error.message, 500) : ok();
    }
    case "deleteManual": {
      const id = String(b.key || "").replace(/^m:/, "");
      if (!id.startsWith("manual:") && !id.startsWith("axio:")) return fail("Only manual or imported rows can be deleted");
      const { error } = await supabaseAdmin.from("spend_manual").delete().eq("external_id", id);
      return error ? fail(error.message, 500) : ok();
    }
    // [{ id?, name, color, budget, is_spend, sort }]
    case "saveCategories": {
      const list = Array.isArray(b.categories) ? b.categories : [];
      for (const c of list) {
        const name = String(c.name || "").trim().slice(0, 40);
        if (!name || name === UNCAT) continue;
        const row = { name, color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : "#a3adc2", budget: Math.max(0, Number(c.budget) || 0), is_spend: c.is_spend !== false, sort: Number(c.sort) || 100 };
        if (c.id) {
          // A rename carries the merchant rules and one-off fixes along.
          const { data: old } = await supabaseAdmin.from("spend_categories").select("name").eq("id", c.id).maybeSingle();
          if (old && old.name !== name) {
            await supabaseAdmin.from("spend_rules").update({ category: name }).eq("category", old.name);
            await supabaseAdmin.from("spend_overrides").update({ category: name }).eq("category", old.name);
            await supabaseAdmin.from("spend_manual").update({ category: name }).eq("category", old.name);
            await supabaseAdmin.from("spend_month_budgets").update({ category: name }).eq("category", old.name);
          }
        }
        const q = c.id ? supabaseAdmin.from("spend_categories").update(row).eq("id", c.id) : supabaseAdmin.from("spend_categories").upsert(row, { onConflict: "name" });
        const { error } = await q;
        if (error) return fail(error.message, 500);
      }
      return ok();
    }
    // Budgets for one month: [{ category, amount }]. alsoDefault also makes them
    // the default for months you haven't set.
    case "saveMonthBudgets": {
      if (!/^\d{4}-\d{2}$/.test(b.month || "")) return fail("month needed");
      const rows = (Array.isArray(b.budgets) ? b.budgets : [])
        .filter((x: any) => x?.category && x.category !== UNCAT)
        .map((x: any) => ({ month: b.month, category: String(x.category).slice(0, 40), amount: Math.max(0, Math.round(Number(x.amount) || 0)), updated_at: new Date().toISOString() }));
      if (!rows.length) return fail("No budgets to save");
      const { error } = await supabaseAdmin.from("spend_month_budgets").upsert(rows, { onConflict: "month,category" });
      if (error) return fail(error.message, 500);
      if (b.alsoDefault) for (const r of rows) await supabaseAdmin.from("spend_categories").update({ budget: r.amount }).eq("name", r.category);
      return ok();
    }
    case "resetMonthBudgets": {
      if (!/^\d{4}-\d{2}$/.test(b.month || "")) return fail("month needed");
      const { error } = await supabaseAdmin.from("spend_month_budgets").delete().eq("month", b.month);
      return error ? fail(error.message, 500) : ok();
    }
    case "deleteCategory": {
      const { data: cat } = await supabaseAdmin.from("spend_categories").select("name").eq("id", b.id).maybeSingle();
      if (!cat) return fail("Not found", 404);
      await supabaseAdmin.from("spend_rules").update({ category: "Others" }).eq("category", cat.name);
      await supabaseAdmin.from("spend_overrides").update({ category: "Others" }).eq("category", cat.name);
      await supabaseAdmin.from("spend_month_budgets").delete().eq("category", cat.name);
      const { error } = await supabaseAdmin.from("spend_categories").delete().eq("id", b.id);
      return error ? fail(error.message, 500) : ok();
    }
    case "saveAlerts": {
      const rules: Record<string, { on: boolean; value?: number }> = {};
      for (const [k, v] of Object.entries(b.rules || {})) {
        const r = v as any;
        rules[k] = { on: !!r.on, ...(r.value != null && Number.isFinite(Number(r.value)) ? { value: Number(r.value) } : {}) };
      }
      const { error } = await supabaseAdmin.from("spend_settings").update({ alert_rules: rules, email_alerts: b.emailAlerts !== false }).eq("id", 1);
      return error ? fail(error.message, 500) : ok();
    }
    case "dismissFlag": {
      if (!b.key) return fail("key needed");
      const { error } = await supabaseAdmin.from("spend_alert_log").upsert({ dedupe_key: `dismiss:${b.key}`, level: "dismiss" }, { onConflict: "dedupe_key" });
      return error ? fail(error.message, 500) : ok();
    }
    // From which date bank emails count in Spends (null = all).
    case "setEmailFrom": {
      const v = b.date && /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : null;
      const { error } = await supabaseAdmin.from("spend_settings").update({ email_from: v }).eq("id", 1);
      return error ? fail(error.message, 500) : ok();
    }
    // Remove everything imported from Axio (to re-import a fresh statement).
    case "clearAxio": {
      const { error } = await supabaseAdmin.from("spend_manual").delete().like("external_id", "axio:%");
      if (error) return fail(error.message, 500);
      await supabaseAdmin.from("spend_overrides").delete().like("txn_key", "m:axio:%");
      await supabaseAdmin.from("spend_splits").delete().like("txn_key", "m:axio:%");
      return ok();
    }
    case "importAxio": {
      if (typeof b.csv !== "string" || b.csv.length > 6_000_000) return fail("Attach the CSV exported from Axio (under 6 MB)");
      const before = /^\d{4}-\d{2}-\d{2}$/.test(b.before || "") ? new Date(Date.parse(`${b.before}T00:00:00+05:30`)).toISOString() : null;
      let parsed;
      try { parsed = parseAxioCsv(b.csv, before); } catch (e: any) { return fail(String(e?.message || e)); }
      if (b.preview) return ok({ preview: { count: parsed.rows.length, skippedAfter: parsed.skippedAfter, bad: parsed.bad, sample: parsed.rows.slice(0, 5), monthly: parsed.monthly, hasExpenseFlag: parsed.hasExpenseFlag } });
      // A fresh statement replaces the old import, so changed rows don't double up.
      if (b.replace) {
        await supabaseAdmin.from("spend_manual").delete().like("external_id", "axio:%");
      }
      for (let i = 0; i < parsed.rows.length; i += 500) {
        const { error } = await supabaseAdmin.from("spend_manual").upsert(parsed.rows.slice(i, i + 500), { onConflict: "external_id" });
        if (error) return fail(error.message, 500);
      }
      return ok({ imported: parsed.rows.length, skippedAfter: parsed.skippedAfter, bad: parsed.bad });
    }
    default:
      return fail("unknown action");
  }
}
