import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { answerTelegramCallback, ensureTelegramWebhook, isTelegramConfigured, telegramCall, telegramWebhookSecret } from "@/lib/telegram";
import { handleSpendCallback } from "@/lib/spends/telegram-ask";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// Telegram posts button taps here (callback_query updates).
// The webhook is registered automatically the first time spend alerts send
// buttons; GET on the production URL also (re)registers it and reports status.
export async function POST(req: NextRequest) {
  if (!isTelegramConfigured()) return NextResponse.json({ ok: false }, { status: 503 });
  if (req.headers.get("x-telegram-bot-api-secret-token") !== telegramWebhookSecret()) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  let update: any;
  try { update = await req.json(); } catch { return NextResponse.json({ ok: true }); }

  const cq = update?.callback_query;
  if (!cq?.id) return NextResponse.json({ ok: true });
  const chatId = String(cq.message?.chat?.id ?? "");

  // Only chats saved under Settings on this dashboard may change anything.
  const { data: users } = await supabaseAdmin.from("users").select("telegram_chat_id").not("telegram_chat_id", "is", null);
  const allowed = new Set((users || []).map((u: any) => String(u.telegram_chat_id)));
  if (!chatId || !allowed.has(chatId)) {
    await answerTelegramCallback(cq.id, "This chat isn't linked to your dashboard");
    return NextResponse.json({ ok: true });
  }

  let toast: string | undefined;
  try {
    toast = await handleSpendCallback(String(cq.data || ""), chatId, appOrigin(req));
  } catch (e: any) {
    console.error("telegram callback failed", e);
    toast = "Couldn't save — try again or use the Spends page";
  }
  await answerTelegramCallback(cq.id, toast);
  // Always 200, or Telegram keeps retrying the same tap.
  return NextResponse.json({ ok: true });
}

// The public production address (what the Gmail script and Telegram use).
function appOrigin(req: NextRequest) {
  const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return prod ? `https://${prod}` : req.nextUrl.origin;
}

export async function GET(req: NextRequest) {
  if (!isTelegramConfigured()) return NextResponse.json({ telegram: false });
  // Only register from the production URL, never a preview deployment.
  const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (process.env.VERCEL_ENV !== "production" || !prod || req.nextUrl.host !== prod) {
    return NextResponse.json({ telegram: true, registered: false, reason: "open this on the production URL" });
  }
  try {
    const r = await ensureTelegramWebhook(`https://${prod}`);
    const info = (await telegramCall("getWebhookInfo", {}))?.result || {};
    return NextResponse.json({
      telegram: true, registered: true, changed: r.changed,
      pending: info.pending_update_count ?? 0,
      lastError: info.last_error_message || null,
      lastErrorAt: info.last_error_date ? new Date(info.last_error_date * 1000).toISOString() : null,
    });
  } catch (e: any) {
    return NextResponse.json({ telegram: true, registered: false, error: String(e?.message || e) }, { status: 500 });
  }
}
