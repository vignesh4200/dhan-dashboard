import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { runSpendAlerts, computeSpendAlerts } from "@/lib/spends/alerts";
import { loadSpendData } from "@/lib/spends/data";
import { isTelegramConfigured, sendTelegramMessage } from "@/lib/telegram";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Called by the Gmail Apps Script (scripts/gmail-card-sync.gs) every 15 min,
// right after it posts new HDFC emails:
//   GET /api/spends/alerts?secret=CARD_INGEST_SECRET  → { sent, emails }
// The script emails `emails` to you; Telegram goes out from here.
//
// From the Spends page (signed in): POST { test: true } sends a test alert;
// GET ?preview=1 lists what would fire right now without sending.
export async function GET(req: NextRequest) {
  const secret = req.nextUrl.searchParams.get("secret");
  const viaScript = !!process.env.CARD_INGEST_SECRET && secret === process.env.CARD_INGEST_SECRET;
  if (!viaScript) {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    // Signed in, ?run=1: send what's due now instead of waiting for the Gmail script.
    if (req.nextUrl.searchParams.get("run") === "1") {
      const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL;
      const r = await runSpendAlerts(prod ? `https://${prod}` : req.nextUrl.origin);
      return NextResponse.json({ sent: r.sent.map((a) => a.key) });
    }
    const d = await loadSpendData(5);
    return NextResponse.json({ wouldFire: computeSpendAlerts(d) });
  }
  try {
    const r = await runSpendAlerts(req.nextUrl.origin);
    return NextResponse.json({ sent: r.sent.map((a) => a.key), emails: r.emails });
  } catch (e: any) {
    // Spend tables not created yet must never break the card sync.
    return NextResponse.json({ sent: [], emails: [], error: String(e?.message || e) });
  }
}

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  if (!isTelegramConfigured()) return NextResponse.json({ error: "Telegram isn't set up yet — add your chat id under Settings" }, { status: 400 });
  const { data: users } = await supabaseAdmin.from("users").select("telegram_chat_id").not("telegram_chat_id", "is", null);
  if (!users?.length) return NextResponse.json({ error: "No Telegram chat id saved under Settings" }, { status: 400 });
  for (const u of users) await sendTelegramMessage({ chatId: u.telegram_chat_id, text: "🔵 <b>Spends alerts are on</b>\nThis is a test from your Spends page.\n<i>Dhan · Spends</i>" });
  return NextResponse.json({ ok: true });
}
