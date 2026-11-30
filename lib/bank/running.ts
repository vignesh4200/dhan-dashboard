// Running balance of the HDFC savings account.
//
// Start: the latest confirmed balance — an alert email that quotes "Avl Bal",
// or a figure typed in on the Net worth page (bank_anchors).
// Then: + every credit email, − every debit email since that moment,
//       − EMIs / loan interest the Credit page expects to be auto-debited on a
//         due date, when no debit email of about that amount came within 3 days
//         (HDFC doesn't email some NACH/standing-instruction debits).
// HDFC also doesn't email every credit (some NEFTs), so the figure drifts low
// until the next confirmed balance; each re-confirmation records the gap.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { buildBills, loadAll } from "@/lib/cards/summary";

const DAY = 86_400_000;
const IST = 330 * 60 * 1000;
const istDay = (iso: string) => new Date(+new Date(iso) + IST).toISOString().slice(0, 10);
const r2 = (n: number) => Math.round(n * 100) / 100;

export type Anchor = { at: string; balance: number; source: "email" | "manual" | "statement"; note: string | null; id: string };
export type Movement = { key: string; at: string; amount: number; dir: "in" | "out"; label: string; kind: "email" | "scheduled"; skipped?: boolean };

export async function loadBankInputs(cc?: Awaited<ReturnType<typeof loadAll>>) {
  const [data, anchors, settings] = await Promise.all([
    cc ? Promise.resolve(cc) : loadAll(),
    supabaseAdmin.from("bank_anchors").select("*").order("at", { ascending: false }).limit(50),
    supabaseAdmin.from("nw_settings").select("bank_skip").eq("id", 1).maybeSingle(),
  ]);
  return { cc: data, manual: anchors.data || [], skip: new Set<string>((settings.data?.bank_skip as string[]) || []) };
}

export function runningBalance(inp: Awaited<ReturnType<typeof loadBankInputs>>, now = new Date()) {
  const txns = inp.cc.txns as any[];
  // Every confirmed balance we know of, newest first.
  const anchors: Anchor[] = [
    ...txns.filter((t) => t.bank_balance != null).map((t) => ({ at: t.txn_at, balance: Number(t.bank_balance), source: "email" as const, note: t.merchant || null, id: `email:${t.external_id}` })),
    ...inp.manual.map((a: any) => ({ at: a.at, balance: Number(a.balance), source: a.source === "statement" ? "statement" as const : "manual" as const, note: a.note || null, id: `manual:${a.id}` })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const anchor = anchors[0];
  if (!anchor) return null;

  const after = (t: any) => t.txn_at > anchor.at && `email:${t.external_id}` !== anchor.id;
  const moves: Movement[] = txns
    .filter((t) => (t.kind === "bank_debit" || t.kind === "bank_credit") && after(t))
    .map((t) => ({ key: `email:${t.external_id}`, at: t.txn_at, amount: Number(t.amount), dir: t.kind === "bank_credit" ? "in" as const : "out" as const, label: t.merchant || (t.kind === "bank_credit" ? "Credit" : "Debit"), kind: "email" as const }));

  // Auto-debited EMIs / interest due since the anchor day (not on it — the
  // quoted balance may already include that day's debit).
  const anchorDay = istDay(anchor.at);
  const today = istDay(now.toISOString());
  const debits = txns.filter((t) => t.kind === "bank_debit");
  for (const b of buildBills(inp.cc, today)) {
    if (b.kind === "card" || !b.dueDate || b.dueDate <= anchorDay || b.dueDate > today || !(b.totalDue > 0)) continue;
    const amt = b.totalDue;
    const due = +new Date(b.dueDate + "T06:30:00Z");
    const emailed = debits.some((t) => Math.abs(Number(t.amount) - amt) <= Math.max(2, amt * 0.02) && Math.abs(+new Date(t.txn_at) - due) <= 3 * DAY);
    if (emailed) continue;
    const key = `sched:${b.key}`;
    moves.push({ key, at: new Date(due).toISOString(), amount: amt, dir: "out", label: `${b.name} (auto-debit, no email)`, kind: "scheduled", skipped: inp.skip.has(key) || inp.skip.has(`loan:${b.last4}`) });
  }
  moves.sort((a, b) => b.at.localeCompare(a.at));

  const credits = moves.filter((m) => m.dir === "in").reduce((s, m) => s + m.amount, 0);
  const emailDebits = moves.filter((m) => m.dir === "out" && m.kind === "email").reduce((s, m) => s + m.amount, 0);
  const scheduled = moves.filter((m) => m.kind === "scheduled" && !m.skipped).reduce((s, m) => s + m.amount, 0);
  const balance = r2(anchor.balance + credits - emailDebits - scheduled);
  const ageDays = Math.floor((+now - +new Date(anchor.at)) / DAY);

  // How far off past estimates were when you re-confirmed (credits HDFC didn't email, mostly).
  const drift = inp.manual.filter((a: any) => a.estimate_was != null).slice(0, 6).map((a: any) => ({ at: a.at, actual: Number(a.balance), estimate: Number(a.estimate_was), gap: r2(Number(a.balance) - Number(a.estimate_was)) }));

  return {
    balance, anchor, ageDays,
    credits: r2(credits), debits: r2(emailDebits), scheduled: r2(scheduled),
    moves: moves.slice(0, 60), count: moves.length,
    negative: balance < 0,
    needsCheck: balance < 0 || ageDays > 14,
    drift,
  };
}
export type Running = NonNullable<ReturnType<typeof runningBalance>>;
