// "Which category?" asks on Telegram, with the categories as buttons (design A):
// each new spend gets its own message — the guessed category as a big button,
// six common ones under it, then "More categories…" and a "Split / edit" link.
// A tap saves the category as a rule for the merchant (same as confirming on
// the Spends page) and the message turns into "✓ Saved" with Undo / Change.
//
// Taps arrive at /api/telegram/webhook → handleSpendCallback().
// Rows live in telegram_spend_asks (sql/telegram_spend_asks.sql).
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { editTelegramMessage, sendTelegramMessage, type InlineKeyboard } from "@/lib/telegram";
import { loadSpendData, merchantKey, UNCAT, type Txn } from "./data";
import { buildOverview, todayIst } from "./summary";

const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// One message per spend, up to this many per run; any more go out as one list.
export const MAX_BUTTON_ASKS = 8;

type Ask = {
  id: number; txn_key: string; merchant: string; amount: number; txn_at: string | null; mode: string | null;
  suggested: string | null; time_known: boolean; chat_id: string; message_id: number | null; status: string; category: string | null; prev_rule: string | null;
};
type Cat = { id: number; name: string; is_spend: boolean; sort: number };

async function categories(): Promise<Cat[]> {
  const { data } = await supabaseAdmin.from("spend_categories").select("id, name, is_spend, sort").order("sort").order("id");
  return ((data || []) as Cat[]).filter((c) => c.name !== UNCAT);
}

function when(iso: string | null, timeKnown = true) {
  if (!iso) return "";
  const d = new Date(iso);
  const date = d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
  if (!timeKnown) return date;
  const time = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).toUpperCase();
  return `${date}, ${time}`;
}

function reviewUrl(appUrl: string) {
  return `${appUrl.replace(/\/$/, "")}/dashboard/spends?tab=transactions&review=1`;
}

// ---- Message text and buttons ----

function askText(a: Ask) {
  const meta = [when(a.txn_at, a.time_known !== false), a.mode].filter(Boolean).join(" · ");
  return `🔵 <b>New spend · which category?</b>\n` +
    `<b>${esc(a.merchant)} · ${inr(a.amount)}</b>\n` +
    (meta ? `<i>${esc(meta)}</i>\n` : "") +
    (a.suggested ? `Looks like <b>${esc(a.suggested)}</b>` : `No guess for this one — please pick`);
}

function mainKeyboard(a: Ask, cats: Cat[], appUrl: string): InlineKeyboard {
  const rows: InlineKeyboard = [];
  const sug = a.suggested ? cats.find((c) => c.name === a.suggested) : undefined;
  if (sug) rows.push([{ text: `✓ ${sug.name}`, callback_data: `c:${a.id}:${sug.id}` }]);
  const common = cats.filter((c) => c.is_spend && c.id !== sug?.id).slice(0, sug ? 6 : 8);
  for (let i = 0; i < common.length; i += 2) {
    rows.push(common.slice(i, i + 2).map((c) => ({ text: c.name, callback_data: `c:${a.id}:${c.id}` })));
  }
  rows.push([
    { text: "More categories…", callback_data: `m:${a.id}` },
    { text: "Split / edit ↗", url: reviewUrl(appUrl) },
  ]);
  return rows;
}

function allKeyboard(a: Ask, cats: Cat[]): InlineKeyboard {
  const rows: InlineKeyboard = [];
  for (let i = 0; i < cats.length; i += 3) {
    rows.push(cats.slice(i, i + 3).map((c) => ({ text: c.name, callback_data: `c:${a.id}:${c.id}` })));
  }
  rows.push([{ text: "‹ Back", callback_data: `b:${a.id}` }]);
  return rows;
}

function savedKeyboard(a: Ask): InlineKeyboard {
  return [[{ text: "Undo", callback_data: `u:${a.id}` }, { text: "Change", callback_data: `m:${a.id}` }]];
}

async function savedText(a: Ask, category: string) {
  let budgetLine = "";
  try {
    const d = await loadSpendData(1);
    const c = buildOverview(d, todayIst().slice(0, 7)).cats.find((x: any) => x.name === category);
    if (c) budgetLine = c.budget > 0 ? ` ${esc(category)}: ${inr(c.spent)} of ${inr(c.budget)} this month.` : ` ${esc(category)}: ${inr(c.spent)} this month.`;
  } catch { /* the line is a nice-to-have */ }
  return `✅ <b>Saved</b>\n<b>${esc(a.merchant)} ${inr(a.amount)} → ${esc(category)}</b>\n` +
    `<i>Next ${esc(a.merchant)} payment is filed here on its own.${budgetLine}</i>`;
}

// ---- Sending ----

// Sends one button message per spend to every chat. Returns the spends that
// didn't get one (over the cap), for the caller to list in a single message.
export async function sendSpendAsks(txns: Txn[], chatIds: string[], appUrl: string): Promise<Txn[]> {
  if (!txns.length || !chatIds.length) return txns;
  const cats = await categories();
  const now = txns.slice(0, MAX_BUTTON_ASKS);
  for (const t of now) for (const chatId of chatIds) {
    const { data: row, error } = await supabaseAdmin.from("telegram_spend_asks").insert({
      txn_key: t.key, merchant: t.merchant, amount: t.amount, txn_at: t.at, mode: t.mode,
      suggested: t.suggested, time_known: t.timeKnown, chat_id: chatId,
    }).select("*").single();
    if (error || !row) throw new Error(error?.message || "couldn't save the ask");
    const a = row as Ask;
    const sent = await sendTelegramMessage({ chatId, text: askText(a), keyboard: mainKeyboard(a, cats, appUrl) });
    const messageId = sent?.result?.message_id;
    if (messageId) await supabaseAdmin.from("telegram_spend_asks").update({ message_id: messageId }).eq("id", a.id);
  }
  return txns.slice(MAX_BUTTON_ASKS);
}

// ---- Taps ----

async function saveCategory(a: Ask, category: string) {
  const pattern = merchantKey(a.merchant);
  if (pattern && pattern !== "unknown") {
    // Remember for the merchant, like "confirm" on the Spends page.
    const { data: prev } = await supabaseAdmin.from("spend_rules").select("category").eq("pattern", pattern).maybeSingle();
    const { error } = await supabaseAdmin.from("spend_rules").upsert({ pattern, match: "exact", category }, { onConflict: "pattern" });
    if (error) throw new Error(error.message);
    // A rule should win over an earlier one-off fix on this payment.
    await supabaseAdmin.from("spend_overrides").update({ category: null }).eq("txn_key", a.txn_key);
    // Keep the rule that was there before the first tap, so Undo can put it back.
    return a.status === "saved" ? a.prev_rule : (prev?.category ?? null);
  }
  const { error } = await supabaseAdmin.from("spend_overrides").upsert({ txn_key: a.txn_key, category, updated_at: new Date().toISOString() }, { onConflict: "txn_key" });
  if (error) throw new Error(error.message);
  return null;
}

async function undoCategory(a: Ask) {
  const pattern = merchantKey(a.merchant);
  if (pattern && pattern !== "unknown") {
    if (a.prev_rule) await supabaseAdmin.from("spend_rules").upsert({ pattern, match: "exact", category: a.prev_rule }, { onConflict: "pattern" });
    else await supabaseAdmin.from("spend_rules").delete().eq("pattern", pattern);
  } else {
    await supabaseAdmin.from("spend_overrides").update({ category: null }).eq("txn_key", a.txn_key);
  }
}

// Returns the toast text for the tap.
export async function handleSpendCallback(data: string, chatId: string, appUrl: string): Promise<string | undefined> {
  const m = /^([cmbu]):(\d+)(?::(\d+))?$/.exec(data);
  if (!m) return undefined;
  const [, op, idStr, catStr] = m;
  const { data: row } = await supabaseAdmin.from("telegram_spend_asks").select("*").eq("id", +idStr).maybeSingle();
  const a = row as Ask | null;
  if (!a || a.chat_id !== chatId || !a.message_id) return "This message has expired — use the Spends page";
  const cats = await categories();
  const msg = { chatId, messageId: a.message_id };

  if (op === "m") {
    await editTelegramMessage({ ...msg, text: askText(a), keyboard: allKeyboard(a, cats) });
    return undefined;
  }
  if (op === "b") {
    if (a.status === "saved" && a.category) await editTelegramMessage({ ...msg, text: await savedText(a, a.category), keyboard: savedKeyboard(a) });
    else await editTelegramMessage({ ...msg, text: askText(a), keyboard: mainKeyboard(a, cats, appUrl) });
    return undefined;
  }
  if (op === "u") {
    if (a.status !== "saved") return undefined;
    await undoCategory(a);
    const reopened = { ...a, status: "open", category: null, prev_rule: null };
    await supabaseAdmin.from("telegram_spend_asks").update({ status: "open", category: null, prev_rule: null, updated_at: new Date().toISOString() }).eq("id", a.id);
    await editTelegramMessage({ ...msg, text: askText(reopened), keyboard: mainKeyboard(reopened, cats, appUrl) });
    return "Undone";
  }

  // op === "c": pick a category.
  const cat = cats.find((c) => c.id === +(catStr || 0));
  if (!cat) return "That category no longer exists";
  const prevRule = await saveCategory(a, cat.name);
  const saved = { ...a, status: "saved", category: cat.name, prev_rule: prevRule };
  await supabaseAdmin.from("telegram_spend_asks").update({ status: "saved", category: cat.name, prev_rule: prevRule, updated_at: new Date().toISOString() }).eq("id", a.id);
  await editTelegramMessage({ ...msg, text: await savedText(saved, cat.name), keyboard: savedKeyboard(saved) });

  // Other open asks for the same merchant are settled by the same rule.
  const pattern = merchantKey(a.merchant);
  if (pattern && pattern !== "unknown") {
    const { data: others } = await supabaseAdmin.from("telegram_spend_asks").select("*").eq("status", "open").neq("id", a.id).limit(50);
    for (const o of (others || []) as Ask[]) {
      if (merchantKey(o.merchant) !== pattern || !o.message_id) continue;
      await supabaseAdmin.from("telegram_spend_asks").update({ status: "saved", category: cat.name, prev_rule: prevRule, updated_at: new Date().toISOString() }).eq("id", o.id);
      await editTelegramMessage({ chatId: o.chat_id, messageId: o.message_id, text: `✅ <b>${esc(o.merchant)} ${inr(o.amount)} → ${esc(cat.name)}</b>\n<i>Filed by the same choice.</i>` }).catch(() => null);
    }
  }
  return `Saved as ${cat.name}`;
}
