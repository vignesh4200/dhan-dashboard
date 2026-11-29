// Axio (ex-Walnut) CSV export → spend_manual rows. Axio's columns vary a bit by
// version, so columns are found by header name; typical headers are
// DATE, TIME, PLACE, AMOUNT, DR/CR, ACCOUNT, EXPENSE, INCOME, CATEGORY, TAGS, NOTE.
// Only rows dated BEFORE `before` are kept, so history Axio has doesn't double
// up with transactions the email feed already has.
import { createHash } from "node:crypto";
import { parseCsv } from "@/lib/csv";

const IST = 330 * 60 * 1000;
const MON: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

// Axio category names → this page's categories.
const CAT_MAP: [RegExp, string][] = [
  [/grocer/i, "Groceries"],
  [/food|dining|restaurant|eat/i, "Food & Dining"],
  [/fuel|petrol/i, "Fuel"],
  [/bill|utilit|recharge|rent|emi(?!.*card)/i, "Bills & Utilities"],
  [/shop|apparel|electronic/i, "Shopping"],
  [/travel/i, "Travel"],
  [/transport|cab|taxi|commute/i, "Transport"],
  [/entertain|movie|subscription/i, "Entertainment"],
  [/medic|health|pharm/i, "Health"],
  [/invest/i, "Investments"],
  [/transfer|self/i, "Transfers"],
  [/cash|atm/i, "Cash"],
  [/^other|personal|shifting|charity|donation|learning|education|gift/i, "Others"],
];

function parseDate(s: string, time?: string): string | null {
  s = (s || "").trim();
  let y: number, m: number, d: number;
  let r = /^(\d{1,2})[-\/ ]([A-Za-z]{3})[a-z]*[-\/ ,]+(\d{2,4})/.exec(s);
  if (r) { d = +r[1]; m = MON[r[2].toLowerCase()]; y = +r[3]; }
  else if ((r = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s))) { y = +r[1]; m = +r[2]; d = +r[3]; }
  else if ((r = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})/.exec(s))) { d = +r[1]; m = +r[2]; y = +r[3]; }
  else return null;
  if (!m) return null;
  if (y < 100) y += 2000;
  let hh = 12, mm = 0;
  const t = /(\d{1,2}):(\d{2})\s*([AP]M)?/i.exec(time || "");
  if (t) { hh = +t[1] % 12 + (/pm/i.test(t[3] || "") ? 12 : 0); if (!t[3]) hh = +t[1]; mm = +t[2]; }
  return new Date(Date.UTC(y, m - 1, d, hh, mm) - IST).toISOString();
}

export type ImportRow = { external_id: string; txn_at: string; amount: number; direction: "debit" | "credit"; merchant: string; category: string | null; mode: string; note: string | null; is_expense: boolean; source_category: string | null };

export function parseAxioCsv(text: string, beforeIso: string | null) {
  const rows = parseCsv(text.replace(/^﻿/, ""));
  // Axio puts a few title lines above the header; find the header row.
  const hi = rows.findIndex((r) => r.some((c) => /^date$/i.test(c.trim())) && r.some((c) => /amount|expense/i.test(c)));
  if (hi < 0) throw new Error("Couldn't find a header row with DATE and AMOUNT columns");
  const h = rows[hi].map((c) => c.trim().toLowerCase());
  const col = (...names: RegExp[]) => h.findIndex((c) => names.some((n) => n.test(c)));
  const cDate = col(/^date$/), cTime = col(/^time$/), cPlace = col(/^place$|merchant|payee|description|narration/);
  const cAmt = col(/^amount$/), cDrcr = col(/dr\/cr|^type$|debit\/credit/), cExp = col(/^expense$/), cInc = col(/^income$/);
  const cCat = col(/^category$/), cNote = col(/^note|remark/), cAcct = col(/^account$/);

  const out: ImportRow[] = [];
  const seen = new Map<string, number>();
  let skippedAfter = 0, bad = 0;
  const yesNo = (v: string | undefined) => (/^(yes|y|true|1)$/i.test((v || "").trim()) ? true : /^(no|n|false|0)$/i.test((v || "").trim()) ? false : null);
  for (const r of rows.slice(hi + 1)) {
    const at = parseDate(r[cDate] || "", cTime >= 0 ? r[cTime] : undefined);
    const num = (i: number) => (i >= 0 ? Number(String(r[i] || "").replace(/[^\d.]/g, "")) : NaN);
    let amount = num(cAmt);
    let dir: "debit" | "credit" = "debit";
    if (cDrcr >= 0) dir = /cr|credit|income/i.test(r[cDrcr] || "") ? "credit" : "debit";
    // Axio marks each row EXPENSE Yes/No (transfers, card-bill payments, EMIs,
    // investments are "No"). Its own totals count only "Yes" — so do we.
    const expFlag = cExp >= 0 ? yesNo(r[cExp]) : null;
    const incFlag = cInc >= 0 ? yesNo(r[cInc]) : null;
    if (!(amount > 0) && expFlag === null && incFlag === null) {
      const e = num(cExp), i = num(cInc);
      if (e > 0) { amount = e; dir = "debit"; } else if (i > 0) { amount = i; dir = "credit"; }
    } else if (cDrcr < 0 && incFlag === true && expFlag !== true) dir = "credit";
    else if (cDrcr < 0 && cInc >= 0 && expFlag === null && num(cInc) > 0 && !(num(cExp) > 0)) dir = "credit";
    if (!at || !(amount > 0)) { bad++; continue; }
    if (beforeIso && at >= beforeIso) { skippedAfter++; continue; }
    const merchant = (r[cPlace] || "").trim() || "Axio entry";
    const axCat = (cCat >= 0 ? r[cCat] : "").trim();
    const category = axCat ? (CAT_MAP.find(([re]) => re.test(axCat))?.[1] || null) : null;
    // Same time, amount and place twice is two payments: number repeats (stable across re-imports of the file).
    const base = `${at}|${amount}|${merchant}|${dir}`;
    const nth = (seen.get(base) || 0) + 1;
    seen.set(base, nth);
    const id = createHash("sha1").update(nth > 1 ? `${base}|${nth}` : base).digest("hex").slice(0, 20);
    out.push({
      external_id: `axio:${id}`, txn_at: at, amount, direction: dir, merchant, category,
      mode: cAcct >= 0 && r[cAcct] ? `Axio · ${r[cAcct].trim().slice(0, 24)}` : "Axio",
      note: [axCat && !category ? `Axio: ${axCat}` : "", cNote >= 0 ? (r[cNote] || "").trim() : ""].filter(Boolean).join(" · ") || null,
      is_expense: dir === "debit" ? expFlag !== false : false,
      source_category: axCat || null,
    });
  }
  // Per-month totals, to check against the Axio app before importing.
  const months = new Map<string, { expense: number; nonExpense: number; n: number }>();
  for (const r of out) {
    if (r.direction !== "debit") continue;
    const m = new Date(+new Date(r.txn_at) + IST).toISOString().slice(0, 7);
    const e = months.get(m) || { expense: 0, nonExpense: 0, n: 0 };
    if (r.is_expense) { e.expense += r.amount; e.n++; } else e.nonExpense += r.amount;
    months.set(m, e);
  }
  const monthly = [...months].sort((a, b) => b[0].localeCompare(a[0])).map(([month, e]) => ({ month, expense: Math.round(e.expense), nonExpense: Math.round(e.nonExpense), n: e.n }));
  return { rows: out, skippedAfter, bad, monthly, hasExpenseFlag: cExp >= 0 };
}
