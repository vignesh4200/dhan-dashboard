import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { buildNetWorth, todayIst } from "@/lib/networth/engine";
import { loadBankInputs, runningBalance } from "@/lib/bank/running";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  try {
    return NextResponse.json(await buildNetWorth({ rebuildHistory: req.nextUrl.searchParams.get("rebuild") === "1" }));
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message || e), needsSetup: /missing/.test(String(e?.message)) }, { status: 500 });
  }
}

const GROUPS = ["cash", "market", "retirement", "physical", "loans"];
const CLASSES = ["equity", "debt", "gold", "cash", "real"];
const LIQ = ["today", "week", "year", "long"];
const num = (v: any, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const day = (v: any) => (/^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v : todayIst());

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  let b: any;
  try { b = await req.json(); } catch { return NextResponse.json({ error: "invalid JSON" }, { status: 400 }); }
  const fail = (m: string, s = 400) => NextResponse.json({ error: m }, { status: s });
  const done = async (p: any) => { const { error } = await p; return error ? fail(error.message, 500) : NextResponse.json({ ok: true }); };

  switch (b?.action) {
    // Add or edit a manual asset / liability, or the real balance of a linked loan.
    case "saveItem": {
      const it = b.item || {};
      const name = String(it.name || "").trim().slice(0, 60);
      if (!name) return fail("Give it a name");
      const row: any = {
        side: it.side === "liability" ? "liability" : "asset",
        grp: GROUPS.includes(it.grp) ? it.grp : it.side === "liability" ? "loans" : "physical",
        name, value: Math.max(0, num(it.value)), value_date: day(it.value_date),
        rate: Math.max(-60, Math.min(60, num(it.rate))), monthly_add: Math.max(0, num(it.monthly_add)),
        asset_class: CLASSES.includes(it.asset_class) ? it.asset_class : "debt",
        liquidity: LIQ.includes(it.liquidity) ? it.liquidity : "long",
        linked_key: it.linked_key ? String(it.linked_key).slice(0, 60) : null,
        note: it.note ? String(it.note).slice(0, 200) : null,
      };
      if (it.id) return done(supabaseAdmin.from("nw_items").update(row).eq("id", it.id));
      if (row.linked_key) return done(supabaseAdmin.from("nw_items").upsert(row, { onConflict: "linked_key" }));
      return done(supabaseAdmin.from("nw_items").insert(row));
    }
    case "deleteItem":
      return done(supabaseAdmin.from("nw_items").delete().eq("id", b.id));
    case "saveGoal": {
      const g = b.goal || {};
      const name = String(g.name || "").trim().slice(0, 60);
      if (!name || !(num(g.target) > 0)) return fail("Name and target amount needed");
      const row = {
        name, target: num(g.target), target_date: /^\d{4}-\d{2}-\d{2}$/.test(g.target_date || "") ? g.target_date : null,
        linked_keys: Array.isArray(g.linked_keys) ? g.linked_keys.map(String).slice(0, 20) : [], monthly: Math.max(0, num(g.monthly)),
      };
      return done(g.id ? supabaseAdmin.from("nw_goals").update(row).eq("id", g.id) : supabaseAdmin.from("nw_goals").insert(row));
    }
    case "deleteGoal":
      return done(supabaseAdmin.from("nw_goals").delete().eq("id", b.id));
    case "saveSettings": {
      const s = b.settings || {};
      const t = s.target || {};
      const target = { equity: num(t.equity, 50), debt: num(t.debt, 30), gold: num(t.gold, 10), cash: num(t.cash, 10) };
      const sum = target.equity + target.debt + target.gold + target.cash;
      if (Math.abs(sum - 100) > 0.5) return fail(`Target mix adds up to ${sum}% — make it 100%`);
      const r = s.returns || {};
      return done(supabaseAdmin.from("nw_settings").update({
        target,
        returns: { cautious: num(r.cautious, 8), expected: num(r.expected, 11), strong: num(r.strong, 13) },
        monthly_saving: s.monthlySaving === "" || s.monthlySaving == null ? null : Math.max(0, num(s.monthlySaving)),
        monthly_income: s.monthlyIncome === "" || s.monthlyIncome == null ? null : Math.max(0, num(s.monthlyIncome)),
        milestone: Math.max(100000, num(s.milestone, 1e7)),
        inflation: num(s.inflation, 5),
      }).eq("id", 1));
    }
    // Today's HDFC balance from the app: becomes the new starting point, and
    // records how far the running estimate was off.
    case "setBankBalance": {
      const balance = Number(String(b.balance ?? "").replace(/[^\d.-]/g, ""));
      if (!Number.isFinite(balance)) return fail("Enter the balance shown in the HDFC app");
      const at = b.at && !isNaN(Date.parse(b.at)) ? new Date(b.at).toISOString() : new Date().toISOString();
      let estimate: number | null = null;
      try { estimate = runningBalance(await loadBankInputs())?.balance ?? null; } catch { /* first one */ }
      return done(supabaseAdmin.from("bank_anchors").insert({ at, balance, source: b.source === "statement" ? "statement" : "manual", estimate_was: estimate, note: b.note ? String(b.note).slice(0, 120) : null }));
    }
    case "deleteBankBalance":
      return done(supabaseAdmin.from("bank_anchors").delete().eq("id", Number(String(b.id).replace("manual:", ""))));
    // A scheduled auto-debit that doesn't come out of this account.
    case "toggleBankSkip": {
      const { data } = await supabaseAdmin.from("nw_settings").select("bank_skip").eq("id", 1).maybeSingle();
      const cur = new Set<string>((data?.bank_skip as string[]) || []);
      const k = String(b.key || "");
      if (!k) return fail("key needed");
      cur.has(k) ? cur.delete(k) : cur.add(k);
      return done(supabaseAdmin.from("nw_settings").update({ bank_skip: [...cur] }).eq("id", 1));
    }
    default:
      return fail("unknown action");
  }
}
