// Sends alerts via the Telegram Bot API — free, no business verification,
// no message-template approval (unlike WhatsApp Cloud API). Setup:
//   1. Message @BotFather on Telegram, send /newbot, follow the prompts.
//      BotFather gives you a token like "123456789:AAE...".
//   2. Message your new bot anything (e.g. "hi") so it can see your chat.
//   3. Visit https://api.telegram.org/bot<TOKEN>/getUpdates in a browser —
//      the JSON reply has your numeric chat id at result[0].message.chat.id.
//      (Once the button webhook below is registered, getUpdates stops working;
//      the chat id is already saved by then.)
//   4. Put the token in Vercel as TELEGRAM_BOT_TOKEN, and the chat id in
//      Settings on the dashboard (stored per-user in the users table).
//
// Buttons on messages (inline keyboards) send their taps to
// /api/telegram/webhook. That webhook registers itself: see ensureTelegramWebhook.
import { createHash } from "node:crypto";

const API_BASE = "https://api.telegram.org";

export type InlineButton = { text: string; callback_data?: string; url?: string };
export type InlineKeyboard = InlineButton[][];

export function isTelegramConfigured(): boolean {
  return !!process.env.TELEGRAM_BOT_TOKEN;
}

function token() {
  const t = process.env.TELEGRAM_BOT_TOKEN;
  if (!t) throw new Error("TELEGRAM_BOT_TOKEN env var missing.");
  return t;
}

// One Bot API call. Throws with Telegram's own error text when it fails.
export async function telegramCall(method: string, body: Record<string, unknown>) {
  const res = await fetch(`${API_BASE}/bot${token()}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`Telegram ${method} failed: ${res.status} ${errBody}`);
  }
  return res.json();
}

export async function sendTelegramMessage(params: { chatId: string; text: string; keyboard?: InlineKeyboard }) {
  return telegramCall("sendMessage", {
    chat_id: params.chatId,
    text: params.text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    ...(params.keyboard ? { reply_markup: { inline_keyboard: params.keyboard } } : {}),
  });
}

// Replaces a message's text and buttons (an empty keyboard removes them).
export async function editTelegramMessage(params: { chatId: string; messageId: number; text: string; keyboard?: InlineKeyboard }) {
  try {
    return await telegramCall("editMessageText", {
      chat_id: params.chatId,
      message_id: params.messageId,
      text: params.text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: { inline_keyboard: params.keyboard || [] },
    });
  } catch (e: any) {
    // Tapping the same button twice: nothing to change, not an error.
    if (/message is not modified/i.test(String(e?.message))) return null;
    throw e;
  }
}

// Stops the button's loading spinner; text shows as a small toast.
export async function answerTelegramCallback(id: string, text?: string) {
  return telegramCall("answerCallbackQuery", { callback_query_id: id, ...(text ? { text } : {}) }).catch(() => null);
}

// Telegram echoes this in the X-Telegram-Bot-Api-Secret-Token header on every
// webhook call, so only Telegram (which knows it) can post taps. Derived from
// the bot token, so there is no extra env var to set.
export function telegramWebhookSecret() {
  return createHash("sha256").update(`dhan-webhook:${token()}`).digest("hex").slice(0, 48);
}

// Points the bot's webhook at <origin>/api/telegram/webhook if it isn't already.
export async function ensureTelegramWebhook(origin: string) {
  // If Vercel's "Protection Bypass for Automation" is on, carry its secret so
  // Telegram gets past deployment protection; harmless when the URL is public.
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  const url = `${origin.replace(/\/$/, "")}/api/telegram/webhook` + (bypass ? `?x-vercel-protection-bypass=${encodeURIComponent(bypass)}` : "");
  const info = await telegramCall("getWebhookInfo", {});
  if (info?.result?.url === url) return { url, changed: false, info: info.result };
  await telegramCall("setWebhook", {
    url,
    secret_token: telegramWebhookSecret(),
    allowed_updates: ["callback_query"],
    drop_pending_updates: false,
  });
  return { url, changed: true };
}

// Convenience wrapper matching the shape alert-sending call sites already use.
export async function sendTelegramAlert(params: {
  chatId: string;
  symbol: string;
  pnlPct: number;
  message: string;
}) {
  const emoji = params.pnlPct >= 8 ? "🎯" : "👀";
  return sendTelegramMessage({
    chatId: params.chatId,
    text: `${emoji} <b>${params.symbol}</b> ${params.message}`,
  });
}

// Uploads an image directly (multipart) rather than handing Telegram a URL
// to fetch — our own domain sits behind Vercel SSO/deployment protection,
// so Telegram's servers couldn't reach it. Uploading bytes we already
// generated server-side sidesteps that entirely.
export async function sendTelegramPhoto(params: { chatId: string; buffer: Buffer; caption?: string }) {
  const form = new FormData();
  form.append("chat_id", params.chatId);
  if (params.caption) {
    form.append("caption", params.caption);
    form.append("parse_mode", "HTML");
  }
  form.append("photo", new Blob([params.buffer], { type: "image/png" }), "alert.png");

  const res = await fetch(`${API_BASE}/bot${token()}/sendPhoto`, { method: "POST", body: form });

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`Telegram sendPhoto failed: ${res.status} ${errBody}`);
  }
  return res.json();
}
