// Reads a bill (photo or PDF) into line items with a category each, using
// Claude through Vercel AI Gateway. Auth: AI_GATEWAY_API_KEY if set, else the
// deployment's own OIDC token (works on Vercel with no key to manage).

export type BillItem = { name: string; amount: number; category: string };
export type ParsedBill = { merchant: string | null; date: string | null; total: number | null; items: BillItem[]; note: string | null };

const GATEWAY = "https://ai-gateway.vercel.sh/v1/chat/completions";
const MODEL = process.env.BILL_AI_MODEL || "anthropic/claude-haiku-5.5";

export async function readBill(params: { data: string; mime: string; name: string; categories: string[]; oidcToken?: string | null }): Promise<ParsedBill> {
  const token = process.env.AI_GATEWAY_API_KEY || params.oidcToken || process.env.VERCEL_OIDC_TOKEN;
  if (!token) throw new Error("AI Gateway isn't reachable from here — add AI_GATEWAY_API_KEY in Vercel");

  const cats = params.categories.join(", ");
  const prompt =
    `This is a bill or receipt from India (shop, supermarket, restaurant, pharmacy, fuel, online order…).\n` +
    `Read every line item and give each one category from exactly this list: ${cats}.\n` +
    `Rules:\n` +
    `- amount = what was actually paid for that line, in rupees, after its discount.\n` +
    `- Spread bill-level tax, service charge, delivery fee and round-off over the items in proportion, so the item amounts add up to the bill's final total.\n` +
    `- Bill-level discounts: spread the same way (they reduce item amounts).\n` +
    `- Keep item names short (max 40 characters), in English.\n` +
    `- date = the bill date as YYYY-MM-DD, or null.\n` +
    `- If this is not a bill, return items: [] and say why in note.\n` +
    `Reply with JSON only, no other text: {"merchant": string|null, "date": string|null, "total": number|null, "items": [{"name": string, "amount": number, "category": string}], "note": string|null}`;

  const isPdf = /pdf/i.test(params.mime) || /\.pdf$/i.test(params.name);
  const filePart = isPdf
    ? { type: "file", file: { filename: params.name || "bill.pdf", file_data: `data:application/pdf;base64,${params.data}` } }
    : { type: "image_url", image_url: { url: `data:${params.mime || "image/jpeg"};base64,${params.data}` } };

  const res = await fetch(GATEWAY, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 4000,
      temperature: 0,
      messages: [{ role: "user", content: [filePart, { type: "text", text: prompt }] }],
    }),
  });
  const raw = await res.text();
  if (!res.ok) throw new Error(`Bill reader failed (${res.status}): ${raw.slice(0, 300)}`);
  let text = "";
  try { text = JSON.parse(raw).choices?.[0]?.message?.content || ""; } catch { /* fallthrough */ }
  if (Array.isArray(text)) text = (text as any[]).map((p) => p.text || "").join("");
  const m = /\{[\s\S]*\}/.exec(String(text));
  if (!m) throw new Error("The bill reader didn't return line items — try a clearer photo");
  let j: any;
  try { j = JSON.parse(m[0]); } catch { throw new Error("Couldn't read the bill reader's answer — try again"); }

  const valid = new Set(params.categories);
  const fallback = valid.has("Others") ? "Others" : params.categories[0];
  const items: BillItem[] = (Array.isArray(j.items) ? j.items : [])
    .map((it: any) => ({ name: String(it.name || "Item").slice(0, 60), amount: Math.round(Number(it.amount) * 100) / 100, category: valid.has(it.category) ? it.category : fallback }))
    .filter((it: BillItem) => Number.isFinite(it.amount) && it.amount !== 0);
  const total = Number.isFinite(Number(j.total)) && Number(j.total) > 0 ? Math.round(Number(j.total) * 100) / 100 : null;

  // Make the lines add up to the total: put any gap on the biggest line's category.
  if (total && items.length) {
    const sum = items.reduce((a, it) => a + it.amount, 0);
    const gap = Math.round((total - sum) * 100) / 100;
    if (Math.abs(gap) >= 1) {
      const big = [...items].sort((a, b) => b.amount - a.amount)[0];
      items.push({ name: gap > 0 ? "Taxes / charges (not itemised)" : "Discount (not itemised)", amount: gap, category: big.category });
    }
  }
  return {
    merchant: j.merchant ? String(j.merchant).slice(0, 80) : null,
    date: /^\d{4}-\d{2}-\d{2}$/.test(j.date || "") ? j.date : null,
    total,
    items,
    note: j.note ? String(j.note).slice(0, 200) : null,
  };
}
