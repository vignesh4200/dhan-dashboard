import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getCurrentUser } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isTelegramConfigured } from "@/lib/telegram";
import { loadSpendData, merchantKey, UNCAT } from "@/lib/spends/data";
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
  const month = qm && /^\d{4}-\d{2}$/.test(qm) && qm <= cur ? qm : cur;
  const a = buildAnalytics(d, month);

  const { data: dismissed } = await supabaseAdmin.from("spend_alert_log").select("dedupe_key").like("dedupe_key", "dismiss:%").limit(500);
  const gone = new Set((dismissed || []).map((r: any) => r.dedupe_key.slice(8)));
  const { data: log } = await supabaseAdmin.from("spend_alert_log").select("*").not("dedupe_key", "like", "dismiss:%").order("sent_at", { ascending: false }).limit(15);

  const firstEmail = [...d.txns].reverse().find((t) => t.source === "email");
  const txns = d.txns.filter((t) => istDate(t.at).slice(0, 7) === month).map((t) => ({
    key: t.key, at: t.at, timeKnown: t.timeKnown, amount: t.amount, dir: t.dir, merchant: t.merchant,
    category: t.category, catSource: t.catSource, mode: t.mode, source: t.source, excluded: t.excluded, note: t.note, isCardBill: t.isCardBill,
  }));

  return NextResponse.json({
    month,
    monthLabel: monthLabel(month),
    prevMonth: shiftMonth(month, -1),
    nextMonth: month < cur ? shiftMonth(month, 1) : null,
    lastSyncAt: d.lastSyncAt,
    firstEmailDate: firstEmail ? istDate(firstEmail.at) : null,
    categories: d.categories,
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
          }
        }
        const q = c.id ? supabaseAdmin.from("spend_categories").update(row).eq("id", c.id) : supabaseAdmin.from("spend_categories").upsert(row, { onConflict: "name" });
        const { error } = await q;
        if (error) return fail(error.message, 500);
      }
      return ok();
    }
    case "deleteCategory": {
      const { data: cat } = await supabaseAdmin.from("spend_categories").select("name").eq("id", b.id).maybeSingle();
      if (!cat) return fail("Not found", 404);
      await supabaseAdmin.from("spend_rules").update({ category: "Others" }).eq("category", cat.name);
      await supabaseAdmin.from("spend_overrides").update({ category: "Others" }).eq("category", cat.name);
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
    case "importAxio": {
      if (typeof b.csv !== "string" || b.csv.length > 6_000_000) return fail("Attach the CSV exported from Axio (under 6 MB)");
      const before = /^\d{4}-\d{2}-\d{2}$/.test(b.before || "") ? new Date(Date.parse(`${b.before}T00:00:00+05:30`)).toISOString() : null;
      let parsed;
      try { parsed = parseAxioCsv(b.csv, before); } catch (e: any) { return fail(String(e?.message || e)); }
      if (b.preview) return ok({ preview: { count: parsed.rows.length, skippedAfter: parsed.skippedAfter, bad: parsed.bad, sample: parsed.rows.slice(0, 5) } });
      for (let i = 0; i < parsed.rows.length; i += 500) {
        const { error } = await supabaseAdmin.from("spend_manual").upsert(parsed.rows.slice(i, i + 500), { onConflict: "external_id", ignoreDuplicates: true });
        if (error) return fail(error.message, 500);
      }
      return ok({ imported: parsed.rows.length, skippedAfter: parsed.skippedAfter, bad: parsed.bad });
    }
    default:
      return fail("unknown action");
  }
}
