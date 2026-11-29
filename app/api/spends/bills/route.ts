import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getCurrentUser } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { loadSpendData } from "@/lib/spends/data";
import { readBill } from "@/lib/spends/bill-ai";
import { istDate } from "@/lib/spends/summary";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const DAY = 86_400_000;

// Bills: upload a photo / PDF → AI reads line items with categories → you
// check them → they become a split of the matching payment (or cash spends).
//   POST { action: "analyse", data(base64), mime, name, txnKey? }
//   POST { action: "confirm", billId, items: [{ name, amount, category }], txnKey? , date?, mode? }
//   POST { action: "delete", billId }
//   GET  ?id=<billId>  → redirects to a short-lived link to the original file
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  const id = Number(req.nextUrl.searchParams.get("id"));
  const { data: bill } = await supabaseAdmin.from("spend_bills").select("storage_path").eq("id", id).maybeSingle();
  if (!bill) return NextResponse.json({ error: "not found" }, { status: 404 });
  const { data, error } = await supabaseAdmin.storage.from("bills").createSignedUrl(bill.storage_path, 300);
  if (error || !data) return NextResponse.json({ error: error?.message || "no link" }, { status: 500 });
  return NextResponse.redirect(data.signedUrl);
}

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  let b: any;
  try { b = await req.json(); } catch { return NextResponse.json({ error: "File too large or invalid — keep bills under 4 MB" }, { status: 400 }); }
  const fail = (m: string, s = 400) => NextResponse.json({ error: m }, { status: s });

  if (b.action === "analyse") {
    if (typeof b.data !== "string" || !b.data.length) return fail("Attach a photo or PDF of the bill");
    const mime = String(b.mime || "image/jpeg");
    if (!/^image\/(jpeg|png|webp|heic|heif)$|^application\/pdf$/i.test(mime)) return fail("Use a photo (JPG/PNG/WebP) or a PDF");
    const ext = /pdf/i.test(mime) ? "pdf" : mime.split("/")[1].replace("jpeg", "jpg");
    const path = `${new Date().toISOString().slice(0, 7)}/${randomUUID()}.${ext}`;
    const up = await supabaseAdmin.storage.from("bills").upload(path, Buffer.from(b.data, "base64"), { contentType: mime, upsert: false });
    if (up.error) return fail(`Couldn't store the bill: ${up.error.message}`, 500);

    const d = await loadSpendData(4);
    const categories = d.categories.map((c) => c.name);
    let parsed;
    try {
      parsed = await readBill({ data: b.data, mime, name: String(b.name || "bill"), categories, oidcToken: req.headers.get("x-vercel-oidc-token") });
    } catch (e: any) {
      return fail(String(e?.message || e), 502);
    }
    const { data: row, error } = await supabaseAdmin.from("spend_bills").insert({
      storage_path: path, mime, merchant: parsed.merchant, bill_date: parsed.date, total: parsed.total, items: parsed.items,
    }).select("id").single();
    if (error) return fail(error.message, 500);

    // Payments that look like this bill: same amount (±₹2 or 2%) within 4 days.
    const total = parsed.total ?? parsed.items.reduce((a, it) => a + it.amount, 0);
    const ref = parsed.date ? +new Date(parsed.date + "T06:30:00Z") : Date.now();
    const candidates = d.txns
      .filter((t) => t.dir === "out" && !t.parentKey && !t.isCardBill)
      .map((t) => ({ t, diff: Math.abs(t.total - total), days: Math.abs(+new Date(t.at) - ref) / DAY }))
      .filter((x) => (x.diff <= Math.max(2, total * 0.02) && x.days <= 4) || (b.txnKey && x.t.key === b.txnKey))
      .sort((a, b2) => (a.t.key === b.txnKey ? -1 : 0) - (b2.t.key === b.txnKey ? -1 : 0) || a.diff - b2.diff || a.days - b2.days)
      .slice(0, 5)
      .map(({ t }) => ({ key: t.key, merchant: t.merchant, amount: t.total, date: istDate(t.at), mode: t.mode }));
    return NextResponse.json({ bill: { id: row.id, ...parsed }, candidates });
  }

  if (b.action === "confirm") {
    const id = Number(b.billId);
    const items = (Array.isArray(b.items) ? b.items : [])
      .map((it: any) => ({ name: String(it.name || "").slice(0, 60), amount: Math.round(Number(it.amount) * 100) / 100, category: String(it.category || "") }))
      .filter((it: any) => it.category && Number.isFinite(it.amount) && it.amount !== 0);
    if (!items.length) return fail("No line items to save");
    const byCat = new Map<string, { amount: number; names: string[] }>();
    for (const it of items) {
      const e = byCat.get(it.category) || { amount: 0, names: [] };
      e.amount += it.amount; e.names.push(it.name);
      byCat.set(it.category, e);
    }
    const parts = [...byCat].filter(([, e]) => e.amount > 0.5).map(([category, e]) => ({
      category, amount: Math.round(e.amount * 100) / 100, note: e.names.slice(0, 4).join(", ").slice(0, 120) + (e.names.length > 4 ? "…" : ""),
    }));

    if (b.txnKey) {
      // Split that payment by the bill. Anything the bill doesn't cover stays in its own category.
      const d = await loadSpendData(4);
      const t = d.txns.find((x) => x.key === b.txnKey);
      if (!t) return fail("That payment isn't in the last few months");
      const sum = parts.reduce((a, p) => a + p.amount, 0);
      if (sum > t.total + Math.max(2, t.total * 0.02)) return fail(`Bill items add up to ₹${sum.toFixed(0)}, more than the payment (₹${t.total.toFixed(0)}). Remove items paid separately, or record it as a cash bill.`);
      // Scale to the exact payment when the bill is within rounding of it.
      if (Math.abs(sum - t.total) <= Math.max(2, t.total * 0.02) && sum > 0) {
        const k = t.total / sum;
        parts.forEach((p) => (p.amount = Math.round(p.amount * k * 100) / 100));
        const drift = Math.round((t.total - parts.reduce((a, p) => a + p.amount, 0)) * 100) / 100;
        if (drift) parts[0].amount = Math.round((parts[0].amount + drift) * 100) / 100;
      }
      await supabaseAdmin.from("spend_splits").delete().eq("txn_key", b.txnKey);
      const { error } = await supabaseAdmin.from("spend_splits").insert(parts.map((p) => ({ ...p, txn_key: b.txnKey, source: "bill", bill_id: id })));
      if (error) return fail(error.message, 500);
      await supabaseAdmin.from("spend_bills").update({ items, status: "confirmed", txn_key: b.txnKey }).eq("id", id);
      return NextResponse.json({ ok: true, applied: "split", parts });
    }

    // Paid in cash / another bank: one spend per category on the bill date.
    const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || "") ? b.date : new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    const at = new Date(Date.parse(`${date}T12:00:00+05:30`)).toISOString();
    const rows = parts.map((p, i) => ({
      external_id: `manual:bill-${id}-${i}`, txn_at: at, amount: p.amount, direction: "debit",
      merchant: String(b.merchant || "Bill").slice(0, 80), category: p.category, mode: String(b.mode || "Cash").slice(0, 30), note: p.note,
    }));
    const { error } = await supabaseAdmin.from("spend_manual").upsert(rows, { onConflict: "external_id" });
    if (error) return fail(error.message, 500);
    await supabaseAdmin.from("spend_bills").update({ items, status: "confirmed", txn_key: `m:${rows[0].external_id}` }).eq("id", id);
    return NextResponse.json({ ok: true, applied: "manual", parts });
  }

  if (b.action === "delete") {
    const { data: bill } = await supabaseAdmin.from("spend_bills").select("storage_path").eq("id", b.billId).maybeSingle();
    if (bill) await supabaseAdmin.storage.from("bills").remove([bill.storage_path]);
    await supabaseAdmin.from("spend_bills").delete().eq("id", b.billId);
    return NextResponse.json({ ok: true });
  }
  return fail("unknown action");
}
