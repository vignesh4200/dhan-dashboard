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

export type ImportRow = { external_id: string; txn_at: string; amount: number; direction: "debit" | "credit"; merchant: string; category: string | null; mode: string; note: string | null };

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
  let skippedAfter = 0, bad = 0;
  for (const r of rows.slice(hi + 1)) {
    const at = parseDate(r[cDate] || "", cTime >= 0 ? r[cTime] : undefined);
    const num = (i: number) => (i >= 0 ? Number(String(r[i] || "").replace(/[^\d.]/g, "")) : NaN);
    let amount = num(cAmt);
    let dir: "debit" | "credit" = "debit";
    if (cDrcr >= 0) dir = /cr|credit|income/i.test(r[cDrcr] || "") ? "credit" : "debit";
    if (!(amount > 0)) {
      const e = num(cExp), i = num(cInc);
      if (e > 0) { amount = e; dir = "debit"; } else if (i > 0) { amount = i; dir = "credit"; }
    } else if (cDrcr < 0 && cInc >= 0 && num(cInc) > 0 && !(num(cExp) > 0)) dir = "credit";
    if (!at || !(amount > 0)) { bad++; continue; }
    if (beforeIso && at >= beforeIso) { skippedAfter++; continue; }
    const merchant = (r[cPlace] || "").trim() || "Axio entry";
    const axCat = (cCat >= 0 ? r[cCat] : "").trim();
    const category = axCat ? (CAT_MAP.find(([re]) => re.test(axCat))?.[1] || null) : null;
    const id = createHash("sha1").update(`${at}|${amount}|${merchant}|${dir}`).digest("hex").slice(0, 20);
    out.push({
      external_id: `axio:${id}`, txn_at: at, amount, direction: dir, merchant, category,
      mode: cAcct >= 0 && r[cAcct] ? `Axio · ${r[cAcct].trim().slice(0, 24)}` : "Axio",
      note: [axCat && !category ? `Axio: ${axCat}` : "", cNote >= 0 ? (r[cNote] || "").trim() : ""].filter(Boolean).join(" · ") || null,
    });
  }
  return { rows: out, skippedAfter, bad };
}
