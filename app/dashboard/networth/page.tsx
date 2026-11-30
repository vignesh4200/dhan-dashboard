"use client";
// Net worth — everything you own minus everything you owe, mostly read live
// from the rest of the dashboard. Tabs: Overview · Analytics · Goals · Assets & loans.
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

type Tab = "overview" | "analytics" | "goals" | "manage";
const TABS: [Tab, string][] = [["overview", "Overview"], ["analytics", "Analytics"], ["goals", "Goals"], ["manage", "Assets & loans"]];

const inr = (n: number | null | undefined) => (n == null ? "—" : (n < 0 ? "−" : "") + "₹" + Math.abs(Math.round(n)).toLocaleString("en-IN"));
const lakh = (n: number) => {
  const a = Math.abs(n), s = n < 0 ? "−" : "";
  return a >= 1e7 ? `${s}₹${(a / 1e7).toFixed(2)} Cr` : a >= 1e5 ? `${s}₹${(a / 1e5).toFixed(1)}L` : inr(n);
};
const pct = (n: number | null | undefined, d = 1) => (n == null || !isFinite(n) ? "—" : `${n.toFixed(d)}%`);
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ym = (s: string | null) => (s ? `${MON[+s.slice(5, 7) - 1]} ${s.slice(0, 4)}` : "—");
const fmtDay = (s: string | null) => (s ? new Date(s.slice(0, 10) + "T06:30:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—");

const card: React.CSSProperties = { background: "var(--card-grad)", border: "1px solid var(--border)", borderRadius: 16, padding: 22, boxShadow: "var(--card-shadow)", minWidth: 0 };
const raised: React.CSSProperties = { ...card, background: "var(--surface-raised)", borderColor: "var(--border-strong)" };
const h2: React.CSSProperties = { margin: 0, fontFamily: "var(--font-display)", fontWeight: 400, fontSize: 22 };
const muted: React.CSSProperties = { color: "var(--text-muted)", fontSize: 12.5 };
const btn: React.CSSProperties = { minHeight: 44, padding: "0 16px", borderRadius: 10, border: "1px solid var(--border-strong)", background: "var(--surface-raised)", color: "var(--text)", fontSize: 14, cursor: "pointer", fontFamily: "inherit" };
const btnGold: React.CSSProperties = { ...btn, border: 0, background: "var(--accent-grad)", color: "var(--gold-ink)", fontWeight: 600 };
const input: React.CSSProperties = { background: "var(--surface-inset)", border: "1px solid var(--border-strong)", borderRadius: 10, padding: "9px 11px", color: "var(--text)", fontFamily: "inherit", fontSize: 14, minHeight: 44, width: "100%", boxSizing: "border-box" };
const chip = (fg: string, bg: string): React.CSSProperties => ({ fontSize: 12, fontWeight: 600, padding: "3px 9px", borderRadius: 100, color: fg, background: bg, whiteSpace: "nowrap" });
const dot = (c: string, m = 8): React.CSSProperties => ({ display: "inline-block", width: 10, height: 10, borderRadius: "50%", background: c, marginRight: m, flexShrink: 0 });
const track: React.CSSProperties = { height: 7, background: "var(--surface-inset)", borderRadius: 7, overflow: "hidden" };
const fill = (p: number, c: string): React.CSSProperties => ({ height: "100%", borderRadius: 7, width: `${Math.max(0, Math.min(100, p))}%`, background: c });
const row: React.CSSProperties = { display: "flex", flexWrap: "wrap", gap: 22, alignItems: "stretch" };
const srOnly: React.CSSProperties = { position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" };
const GOOD = "var(--gain)", BAD = "var(--loss)", WARN = "#e6c47f";
const CLASS: Record<string, { label: string; color: string }> = {
  equity: { label: "Equity", color: "#7aa2ff" }, debt: { label: "Debt & retirement", color: "#4ade80" },
  gold: { label: "Gold", color: "#d9b26a" }, cash: { label: "Cash", color: "#5cc8d6" }, real: { label: "Property & vehicle", color: "#a3adc2" },
};

export default function NetWorthPage() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("overview");
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preset, setPreset] = useState<string | null>(null);

  const load = (q = ""): Promise<void> =>
    fetch("/api/networth" + q).then(async (r) => {
      if (r.status === 401) { router.push("/login"); return; }
      const j = await r.json();
      if (j.error) setErr(j.error); else { setErr(null); setD(j); }
    }).catch((e) => setErr(String(e)));
  useEffect(() => { load(); }, []);

  const post = async (body: any) => {
    setBusy(true);
    const r = await fetch("/api/networth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setErr(j.error || "Could not save"); return null; }
    await load();
    return j;
  };

  if (err && !d) return <div style={card}><h2 style={h2}>Net worth isn't ready</h2><p style={{ ...muted, fontSize: 14 }}>{err}</p></div>;
  if (!d) return <div style={{ padding: "40px 0", color: "var(--text-muted)" }}>Adding it all up…</div>;

  const mc = d.monthChange;
  const autoCount = d.lines.filter((l: any) => l.source !== "manual").length;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <header style={{ display: "flex", flexWrap: "wrap", gap: 16, justifyContent: "space-between", alignItems: "flex-end" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 12, letterSpacing: ".08em", textTransform: "uppercase", color: "var(--text-muted)" }}>Net worth · {fmtDay(d.today)}</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap", marginTop: 4 }}>
            <h1 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 400, fontSize: 42, color: d.totals.net < 0 ? BAD : undefined }}>{inr(d.totals.net)}</h1>
            {mc && <span style={chip(mc.delta >= 0 ? GOOD : BAD, mc.delta >= 0 ? "var(--gain-soft)" : "var(--loss-soft)")}>{mc.delta >= 0 ? "▲" : "▼"} {inr(Math.abs(mc.delta))} since {fmtDay(mc.from)}</span>}
          </div>
          <div style={{ ...muted, fontSize: 13, marginTop: 8 }}>
            {d.yearChange ? `${d.yearChange.delta >= 0 ? "+" : "−"}${lakh(Math.abs(d.yearChange.delta))} since ${fmtDay(d.yearChange.from)} · ` : ""}{autoCount} of {d.lines.length} items update automatically
          </div>
        </div>
        <button type="button" style={btnGold} onClick={() => { setPreset("pick"); setTab("manage"); }}>+ Add asset or loan</button>
      </header>

      {err && <div role="alert" style={{ ...chip(BAD, "var(--loss-soft)"), padding: "10px 14px", fontSize: 13, whiteSpace: "normal", borderRadius: 10 }}>{err} <button type="button" onClick={() => setErr(null)} style={{ background: "none", border: 0, color: "inherit", cursor: "pointer" }} aria-label="Dismiss">✕</button></div>}

      {d.stale.length > 0 && (
        <div style={{ background: "var(--amber-soft)", border: "1px solid rgba(92,200,214,0.35)", borderRadius: 12, padding: "12px 14px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div style={{ fontSize: 13.5, minWidth: 0 }}>
            <b>{d.stale.length} item{d.stale.length === 1 ? " needs" : "s need"} a value</b>
            <div style={{ ...muted, marginTop: 2 }}>{d.stale.map((s: any) => s.needsInput ? `${s.name} (balance unknown)` : `${s.name} (${fmtDay(s.asOf)})`).join(" · ")}</div>
          </div>
          <button type="button" style={{ ...btn, background: "transparent", borderColor: "var(--amber)", color: "var(--amber)", fontWeight: 600 }} onClick={() => setTab("manage")}>Update</button>
        </div>
      )}

      <div role="tablist" aria-label="Net worth views" style={{ display: "flex", gap: 6, flexWrap: "wrap", borderBottom: "1px solid var(--border)", paddingBottom: 10 }}>
        {TABS.map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            style={{ minHeight: 44, padding: "0 16px", borderRadius: 10, fontSize: 14, cursor: "pointer", fontFamily: "inherit", border: `1px solid ${tab === k ? "var(--gold)" : "transparent"}`, background: tab === k ? "var(--gold-soft)" : "transparent", color: tab === k ? "var(--gold-bright)" : "var(--text-muted)", fontWeight: tab === k ? 600 : 400 }}>{l}</button>
        ))}
      </div>

      {tab === "overview" && <Overview d={d} />}
      {tab === "analytics" && <Analytics d={d} />}
      {tab === "goals" && <Goals d={d} post={post} busy={busy} />}
      {tab === "manage" && <Manage d={d} post={post} busy={busy} preset={preset} setPreset={setPreset} rebuild={() => load("?rebuild=1")} />}
    </div>
  );
}

function Line({ l, v, c }: { l: React.ReactNode; v: React.ReactNode; c?: string }) {
  return <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13.5, gap: 10 }}><span style={{ color: "var(--text-muted)" }}>{l}</span><span style={{ color: c, textAlign: "right" }}>{v}</span></div>;
}
function SourceTag({ s }: { s: string }) {
  const m: Record<string, [string, string, string]> = { auto: ["Auto", GOOD, "var(--gain-soft)"], estimate: ["Estimate", "var(--amber)", "var(--amber-soft)"], manual: ["Manual", WARN, "var(--gold-soft)"] };
  const [t, fg, bg] = m[s] || m.manual;
  return <span style={{ ...chip(fg, bg), fontSize: 11, padding: "1px 7px" }}>{t}</span>;
}

/* ----------------------------------------------------------------- Overview */
function Overview({ d }: { d: any }) {
  const t = d.totals, r = d.ratios;
  const kpis = [
    { label: "Total assets", value: inr(t.assets), sub: `${d.lines.filter((l: any) => l.side === "asset").length} items`, c: undefined },
    { label: "Total liabilities", value: inr(t.liabilities), sub: t.assets ? `${pct(r.debtToAssets)} of assets` : "", c: BAD },
    { label: "Liquid net worth", value: inr(d.liquidNet), sub: "What a week of selling would raise, minus all you owe", c: d.liquidNet >= 0 ? "var(--gold)" : BAD },
    { label: "Emergency cover", value: r.emergencyMonths == null ? "—" : `${r.emergencyMonths.toFixed(1)} months`, sub: r.avgSpend ? `${inr(r.cashLike)} cash vs ${inr(r.avgSpend)}/month spends` : "Needs a few months of Spends data", c: r.emergencyMonths == null ? undefined : r.emergencyMonths >= 6 ? GOOD : r.emergencyMonths >= 3 ? WARN : BAD },
  ];
  const s = d.series;
  const maxV = Math.max(1, ...s.map((x: any) => Math.max(x.assets, x.liabilities)));
  const assetGroups = d.groups.filter((g: any) => g.side === "asset");
  const liabLines = d.lines.filter((l: any) => l.side === "liability");
  const inv = d.allocation.reduce((a: number, x: any) => a + x.value, 0) + d.realAssets;
  const allocAll = [...d.allocation, { key: "real", value: d.realAssets }].filter((x: any) => x.value > 0);
  return (
    <>
      <section aria-label="Key figures" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 14 }}>
        {kpis.map((k) => (
          <div key={k.label} style={{ ...card, padding: 18 }}>
            <div style={muted}>{k.label}</div>
            <div style={{ fontSize: 24, fontWeight: 600, marginTop: 6, color: k.c }}>{k.value}</div>
            <div style={{ ...muted, fontSize: 12, marginTop: 8, lineHeight: 1.4 }}>{k.sub}</div>
          </div>
        ))}
      </section>

      <section aria-label="Assets and liabilities by month" style={{ ...card, display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 8 }}>
          <h2 style={h2}>Month by month</h2>
          <div style={{ display: "flex", gap: 14, ...muted }}><span><span style={dot("var(--gold)", 6)} />Assets</span><span><span style={dot("rgba(248,113,113,0.7)", 6)} />Liabilities</span></div>
        </div>
        <div style={{ height: 200, display: "flex", alignItems: "flex-end", gap: 10, borderBottom: "1px solid var(--border-strong)" }}>
          {s.map((m: any) => (
            <div key={m.month} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 4, minWidth: 0 }} title={`Net ${inr(m.net)}`}>
              <span style={{ fontSize: 11, color: m.net < 0 ? BAD : "var(--text-muted)", whiteSpace: "nowrap" }}>{lakh(m.net)}</span>
              <div style={{ width: "100%", maxWidth: 52, display: "flex", gap: 3, alignItems: "flex-end", height: 170 }}>
                <div style={{ flex: 1, height: (m.assets / maxV) * 170, background: "var(--gold)", borderRadius: "4px 4px 0 0", opacity: m.reconstructed ? 0.7 : 1 }} />
                <div style={{ flex: 1, height: (m.liabilities / maxV) * 170, background: "rgba(248,113,113,0.7)", borderRadius: "4px 4px 0 0" }} />
              </div>
            </div>
          ))}
        </div>
        <div style={{ display: "flex", gap: 10 }}>{s.map((m: any) => <span key={m.month} style={{ flex: 1, textAlign: "center", fontSize: 11.5, color: "var(--text-muted)" }}>{MON[+m.month.slice(5, 7) - 1]}</span>)}</div>
        <div style={{ ...muted, fontSize: 12 }}>History starts {fmtDay(d.historyFrom)}. Months before the Net worth page existed are rebuilt from your portfolio history and loan schedules.</div>
      </section>

      <div style={row}>
        <section aria-label="Assets" style={{ ...card, flex: "3 1 440px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}><h2 style={h2}>Assets</h2><b style={{ fontSize: 18 }}>{inr(t.assets)}</b></div>
          {assetGroups.filter((g: any) => g.total > 0).map((g: any) => (
            <div key={g.key} style={{ marginTop: 14 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, letterSpacing: ".06em", textTransform: "uppercase", color: "var(--text-muted)", paddingBottom: 6, borderBottom: "1px solid var(--border-strong)", gap: 8 }}>
                <span>{g.label}</span><span>{inr(g.total)} · {t.assets ? ((g.total / t.assets) * 100).toFixed(1) : 0}%</span>
              </div>
              {d.lines.filter((l: any) => l.group === g.key).map((l: any) => <ItemRow key={l.key} l={l} />)}
            </div>
          ))}
        </section>
        <div style={{ flex: "2 1 320px", minWidth: 0, display: "flex", flexDirection: "column", gap: 22 }}>
          <section aria-label="Liabilities" style={card}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}><h2 style={h2}>Liabilities</h2><b style={{ fontSize: 18, color: BAD }}>{inr(t.liabilities)}</b></div>
            <div style={{ ...muted, margin: "4px 0 4px" }}>From your Credit page{d.debtFree ? ` · debt-free by ${ym(d.debtFree)}` : ""}</div>
            {liabLines.length === 0 && <div style={{ ...muted, padding: "10px 0" }}>Nothing owed.</div>}
            {liabLines.map((l: any) => <ItemRow key={l.key} l={l} />)}
          </section>
          <section aria-label="Asset mix" style={{ ...card, display: "flex", flexDirection: "column", gap: 10 }}>
            <h2 style={h2}>What your assets are in</h2>
            <div style={{ height: 14, borderRadius: 7, overflow: "hidden", display: "flex", background: "var(--surface-inset)" }}>
              {allocAll.map((a: any) => <div key={a.key} style={{ width: `${(a.value / Math.max(1, inv)) * 100}%`, background: CLASS[a.key].color }} />)}
            </div>
            {allocAll.map((a: any) => <Line key={a.key} l={<><span style={dot(CLASS[a.key].color)} />{CLASS[a.key].label}</>} v={<>{inr(a.value)} <span style={{ color: "var(--text-muted)" }}>· {((a.value / Math.max(1, inv)) * 100).toFixed(1)}%</span></>} />)}
          </section>
        </div>
      </div>
    </>
  );
}

function ItemRow({ l }: { l: any }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "11px 0", borderBottom: "1px solid var(--border)" }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 600 }}>{l.name}</div>
        <div style={{ ...muted, fontSize: 12, marginTop: 3, display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <SourceTag s={l.source} /><span>{l.sourceLabel}{l.meta ? ` · ${l.meta}` : ""}{l.rate && l.side === "liability" ? ` · ${l.rate}%` : ""}</span>
        </div>
      </div>
      <div style={{ textAlign: "right", flexShrink: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: l.needsInput ? "var(--amber)" : undefined }}>{l.needsInput ? "Enter balance" : inr(l.value)}</div>
        {l.invested != null && l.invested > 0 && <div style={{ fontSize: 12, marginTop: 2, color: l.value >= l.invested ? GOOD : BAD }}>{l.value >= l.invested ? "+" : "−"}{inr(Math.abs(l.value - l.invested))} ({(((l.value - l.invested) / l.invested) * 100).toFixed(1)}%)</div>}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Analytics */
function Analytics({ d }: { d: any }) {
  const mc = d.monthChange, r = d.ratios;
  // Waterfall
  const steps = mc ? [{ key: "open", label: `Net worth ${fmtDay(mc.from)}`, value: mc.opening, total: true }, ...mc.steps.filter((s: any) => Math.abs(s.value) >= 1), { key: "close", label: "Today", value: mc.closing, total: true }] : [];
  let run = 0;
  const raw = steps.map((s: any) => { if (s.total) { run = s.value; return { ...s, from: s.value, to: s.value }; } const from = run; run += s.value; return { ...s, from, to: run }; });
  // Zoom so the month's moves are visible next to the totals: the axis starts
  // a little below the lowest point, and total bars rise from that floor.
  const lowest = Math.min(...raw.map((p: any) => Math.min(p.from, p.to))), highest = Math.max(...raw.map((p: any) => Math.max(p.from, p.to)));
  const spanW = Math.max(1, highest - lowest);
  const base = lowest - spanW * 0.8;
  const hi = highest;
  const pts = raw.map((p: any) => (p.total ? { ...p, from: base } : p));
  const H = 190, y = (v: number) => Math.max(0, ((v - base) / Math.max(1, hi - base)) * H);

  const ratioCards = [
    { name: "Debt to assets", value: pct(r.debtToAssets), p: r.debtToAssets, tone: r.debtToAssets == null ? null : r.debtToAssets < 30 ? "good" : r.debtToAssets < 50 ? "watch" : "bad", note: "Under 30% is healthy." },
    { name: "EMIs to income", value: pct(r.emiToIncome, 0), p: r.emiToIncome, tone: r.emiToIncome == null ? null : r.emiToIncome < 30 ? "good" : r.emiToIncome < 45 ? "watch" : "bad", note: r.income ? `${inr(r.emiTotal)} EMIs vs ${inr(r.income)} monthly income. Keep under 40%.` : "Set your monthly income under Assets & loans." },
    { name: "Emergency cover", value: r.emergencyMonths == null ? "—" : `${r.emergencyMonths.toFixed(1)} months`, p: r.emergencyMonths == null ? null : (r.emergencyMonths / 6) * 100, tone: r.emergencyMonths == null ? null : r.emergencyMonths >= 6 ? "good" : r.emergencyMonths >= 3 ? "watch" : "bad", note: "Cash & deposits vs average monthly spend. Aim for 6 months." },
    { name: "Left after spends & EMIs", value: pct(r.savingsRate, 0), p: r.savingsRate, tone: r.savingsRate == null ? null : r.savingsRate >= 25 ? "good" : r.savingsRate >= 10 ? "watch" : "bad", note: "Of monthly income, last 3 months. 25%+ builds wealth steadily." },
    { name: "Equity share", value: pct(r.equityPct, 0), p: r.equityPct, tone: Math.abs(r.equityPct - r.equityTarget) <= 5 ? "good" : "watch", note: `Your target is ${r.equityTarget}% of investable assets.` },
    { name: "Expensive debt", value: inr(r.expensiveDebt), p: d.totals.liabilities ? (r.expensiveDebt / d.totals.liabilities) * 100 : 0, tone: r.expensiveDebt > 0 ? "watch" : "good", note: "Loans at 10% interest or more — paying these off is a guaranteed return." },
  ];
  const toneC = (t: string | null) => (t === "good" ? GOOD : t === "watch" ? WARN : t === "bad" ? BAD : "var(--text-muted)");
  const toneT = (t: string | null) => (t === "good" ? "Healthy" : t === "watch" ? "Watch" : t === "bad" ? "Act" : "No data");
  const under = [...d.allocation].sort((a: any, b: any) => (a.pct - a.target) - (b.pct - b.target))[0];
  const over = [...d.allocation].sort((a: any, b: any) => (b.pct - b.target) - (a.pct - a.target))[0];
  const loans = d.loans.filter((l: any) => l.value > 0);
  const lastEnd = loans.map((l: any) => l.endDate).filter(Boolean).sort().slice(-1)[0];
  const span = lastEnd ? Math.max(1, (new Date(lastEnd).getTime() - Date.now()) / 2.63e9) : 12;
  const ladderMax = Math.max(1, ...d.ladder.map((x: any) => x.value));

  return (
    <>
      {mc && (
        <section aria-label="What changed" style={{ ...card, display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 8 }}>
            <h2 style={h2}>What changed since {fmtDay(mc.from)}</h2>
            <b style={{ color: mc.delta >= 0 ? GOOD : BAD }}>{mc.delta >= 0 ? "+" : "−"}{inr(Math.abs(mc.delta))}</b>
          </div>
          <div style={{ height: H + 30, display: "flex", alignItems: "flex-end", gap: 12, borderBottom: "1px solid var(--border-strong)" }}>
            {pts.map((p: any) => {
              const b = y(Math.min(p.from, p.to)), h = Math.max(3, Math.abs(y(p.to) - y(p.from)));
              const c = p.total ? (p.key === "open" ? "rgba(217,178,106,0.5)" : "var(--gold)") : p.value >= 0 ? GOOD : BAD;
              return (
                <div key={p.key} style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: "100%" }}>
                  <span style={{ fontSize: 12, fontWeight: 600, marginBottom: 4, color: p.total ? undefined : c, whiteSpace: "nowrap" }}>{p.total ? lakh(p.value) : `${p.value >= 0 ? "+" : "−"}${lakh(Math.abs(p.value))}`}</span>
                  <div style={{ width: "100%", maxWidth: 80, height: h, marginBottom: b, background: c, borderRadius: 4 }} />
                </div>
              );
            })}
          </div>
          <div style={{ display: "flex", gap: 12 }}>{pts.map((p: any) => <span key={p.key} style={{ flex: 1, minWidth: 0, textAlign: "center", fontSize: 11.5, color: "var(--text-muted)", lineHeight: 1.3 }}>{p.label}</span>)}</div>
          <div style={{ ...muted }}>"Saved & invested" is everything else: money left from salary after spending, new SIPs and deposits.</div>
        </section>
      )}

      <section aria-label="Financial health" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14 }}>
        {ratioCards.map((c) => (
          <div key={c.name} style={{ ...card, padding: 18, display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}><span style={muted}>{c.name}</span><span style={chip(toneC(c.tone), "var(--surface-inset)")}>{toneT(c.tone)}</span></div>
            <div style={{ fontSize: 24, fontWeight: 600 }}>{c.value}</div>
            <div style={track}><div style={fill(c.p ?? 0, toneC(c.tone))} /></div>
            <div style={{ ...muted, fontSize: 12, lineHeight: 1.4 }}>{c.note}</div>
          </div>
        ))}
      </section>

      <div style={row}>
        <section aria-label="Allocation vs target" style={{ ...card, flex: "1 1 360px", display: "flex", flexDirection: "column", gap: 14 }}>
          <h2 style={h2}>Investments vs your target</h2>
          {d.allocation.map((a: any) => {
            const drift = a.pct - a.target;
            return (
              <div key={a.key}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13.5, gap: 8 }}><b>{CLASS[a.key].label}</b><span>{inr(a.value)} ({a.pct.toFixed(0)}%) <span style={{ color: "var(--text-muted)" }}>· target {a.target}%</span></span></div>
                <div style={{ position: "relative", height: 10, background: "var(--surface-inset)", borderRadius: 6, marginTop: 7 }}>
                  <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, borderRadius: 6, width: `${Math.min(100, a.pct)}%`, background: CLASS[a.key].color }} />
                  <div style={{ position: "absolute", top: -4, bottom: -4, width: 2, background: "var(--text)", left: `${Math.min(100, a.target)}%` }} />
                </div>
                <div style={{ fontSize: 12, marginTop: 4, color: Math.abs(drift) < 3 ? "var(--text-muted)" : WARN }}>{Math.abs(drift) < 1 ? "On target" : `${drift > 0 ? "+" : "−"}${Math.abs(drift).toFixed(1)} pts ${drift > 0 ? "over" : "under"}`}</div>
              </div>
            );
          })}
          {under && over && Math.abs(under.pct - under.target) >= 3 && (
            <div style={{ background: "var(--surface-raised)", borderRadius: 10, padding: 12, fontSize: 13, lineHeight: 1.5 }}>
              To rebalance without selling: point new money into <b>{CLASS[under.key].label.toLowerCase()}</b> until it reaches {under.target}%{over.pct - over.target >= 3 ? <>, and pause adding to <b>{CLASS[over.key].label.toLowerCase()}</b></> : null}.
            </div>
          )}
        </section>

        <section aria-label="Debt-free timeline" style={{ ...card, flex: "1 1 360px", display: "flex", flexDirection: "column", gap: 12 }}>
          <h2 style={h2}>Debt-free timeline</h2>
          {loans.length === 0 && <div style={muted}>No loans. 🎉</div>}
          {loans.map((l: any) => {
            const months = l.endDate ? Math.max(0, (new Date(l.endDate).getTime() - Date.now()) / 2.63e9) : span;
            return (
              <div key={l.key}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13.5, gap: 8 }}><b style={{ minWidth: 0 }}>{l.name}</b><span>{l.needsInput ? "balance?" : inr(l.value)}</span></div>
                <div style={{ height: 12, background: "var(--surface-inset)", borderRadius: 6, marginTop: 6, overflow: "hidden" }}><div style={{ height: "100%", width: `${Math.min(100, (months / span) * 100)}%`, background: l.endDate ? ((l.rate || 0) >= 12 ? BAD : WARN) : "rgba(122,162,255,0.45)", borderRadius: 6 }} /></div>
                <div style={{ ...muted, fontSize: 12, marginTop: 3 }}>{l.rate ? `${l.rate}% · ` : ""}{l.emi ? `EMI ${inr(l.emi)} · ` : ""}{l.endDate ? `ends ${ym(l.endDate)}` : "no end date"}</div>
              </div>
            );
          })}
          {d.prepay && (
            <div style={{ fontSize: 13, lineHeight: 1.5, color: "var(--text-muted)" }}>
              {d.debtFree ? <>Debt-free by <b style={{ color: "var(--text)" }}>{ym(d.debtFree)}</b>. </> : null}
              Paying {inr(d.prepay.extra)} a month extra on the <b style={{ color: "var(--text)" }}>{d.prepay.name}</b> ({d.prepay.rate}%, your costliest EMI loan) clears it {d.prepay.monthsSaved} months sooner and saves <b style={{ color: GOOD }}>{inr(d.prepay.interestSaved)}</b> interest.
            </div>
          )}
        </section>
      </div>

      <div style={row}>
        <section aria-label="Liquidity" style={{ ...card, flex: "1 1 360px", display: "flex", flexDirection: "column", gap: 12 }}>
          <h2 style={h2}>How fast can you get to it?</h2>
          {d.ladder.map((x: any) => (
            <div key={x.key} style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <div style={{ width: 104, flexShrink: 0, ...muted, fontSize: 13 }}>{x.label}</div>
              <div style={{ flex: 1, height: 20, background: "var(--surface-inset)", borderRadius: 6, overflow: "hidden" }}><div style={{ height: "100%", width: `${(x.value / ladderMax) * 100}%`, background: x.key === "today" ? "#5cc8d6" : x.key === "week" ? "#7aa2ff" : x.key === "year" ? GOOD : "var(--gold)", borderRadius: 6 }} /></div>
              <div style={{ width: 92, textAlign: "right", fontSize: 13.5, fontWeight: 600 }}>{lakh(x.value)}</div>
            </div>
          ))}
          <div style={{ ...muted, fontSize: 12 }}>Cumulative assets. You owe {inr(d.totals.liabilities)} against these.</div>
        </section>

        <section aria-label="Biggest movers" style={{ ...card, flex: "1 1 360px" }}>
          <h2 style={{ ...h2, marginBottom: 6 }}>Biggest movers since {fmtDay(d.historyFrom)}</h2>
          {d.movers.length === 0 && <div style={muted}>Not enough history yet.</div>}
          {d.movers.map((m: any) => (
            <div key={m.key} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 0", borderBottom: "1px solid var(--border)", gap: 10 }}>
              <div style={{ minWidth: 0 }}><div style={{ fontSize: 14, fontWeight: 600 }}>{m.name}</div><div style={{ ...muted, fontSize: 12 }}>{lakh(m.was)} → {lakh(m.now)}{m.side === "liability" ? " owed" : ""}</div></div>
              <b style={{ color: m.delta >= 0 ? GOOD : BAD, whiteSpace: "nowrap" }}>{m.delta >= 0 ? "+" : "−"}{inr(Math.abs(m.delta))}</b>
            </div>
          ))}
        </section>
      </div>
    </>
  );
}

/* -------------------------------------------------------------------- Goals */
function Goals({ d, post, busy }: { d: any; post: (b: any) => Promise<any>; busy: boolean }) {
  const p = d.projection;
  const max = Math.max(p.milestone * 1.15, ...p.years.map((y: any) => y.strong), 1);
  const H = 220, h = (v: number) => (Math.max(0, v) / max) * H;
  const infl = Math.pow(1 + (d.settings.inflation || 5) / 100, 10);
  const [edit, setEdit] = useState<any>(null);
  const tone = (s: string) => (s === "done" || s === "on track" ? [GOOD, "var(--gain-soft)"] : s === "behind" ? [WARN, "var(--gold-soft)"] : ["var(--text-muted)", "var(--surface-inset)"]);
  return (
    <>
      <section aria-label="Projection" style={{ ...card, display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 10 }}>
          <h2 style={h2}>Net worth in the next 10 years</h2>
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap", ...muted }}>
            <span><span style={dot("rgba(217,178,106,0.35)", 6)} />Cautious {p.scenarios.cautious}%</span>
            <span><span style={dot("var(--gold)", 6)} />Expected {p.scenarios.expected}%</span>
            <span><span style={dot("#f3e6c8", 6)} />Strong {p.scenarios.strong}%</span>
          </div>
        </div>
        <div style={{ ...muted }}>From {inr(d.totals.net)} today, saving {inr(d.monthlySaving)} a month{d.monthlySavingIsEstimate ? " (estimated from Spends — change it below)" : ""}. Each finished loan's EMI is saved too.</div>
        <div style={{ position: "relative", height: H + 20, display: "flex", alignItems: "flex-end", gap: 10, borderBottom: "1px solid var(--border-strong)" }}>
          <div style={{ position: "absolute", left: 0, right: 0, bottom: h(p.milestone), borderTop: "2px dashed rgba(74,222,128,0.6)" }} />
          <span style={{ position: "absolute", right: 0, bottom: h(p.milestone) + 4, fontSize: 11.5, color: GOOD }}>{lakh(p.milestone)}</span>
          {p.years.map((y: any) => (
            <div key={y.year} style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "flex-end", justifyContent: "center", gap: 2, height: "100%" }} title={`${y.year}: ${lakh(y.cautious)} / ${lakh(y.expected)} / ${lakh(y.strong)}`}>
              <div style={{ width: "30%", maxWidth: 14, height: h(y.cautious), background: "rgba(217,178,106,0.35)", borderRadius: "3px 3px 0 0" }} />
              <div style={{ width: "30%", maxWidth: 14, height: h(y.expected), background: "var(--gold)", borderRadius: "3px 3px 0 0" }} />
              <div style={{ width: "30%", maxWidth: 14, height: h(y.strong), background: "#f3e6c8", borderRadius: "3px 3px 0 0" }} />
            </div>
          ))}
        </div>
        <div style={{ display: "flex", gap: 10 }}>{p.years.map((y: any) => <span key={y.year} style={{ flex: 1, textAlign: "center", fontSize: 11.5, color: "var(--text-muted)" }}>{String(y.year).slice(2)}</span>)}</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12 }}>
          <div style={{ ...raised, padding: 14 }}><div style={muted}>{lakh(p.milestone)} net worth</div><div style={{ fontSize: 20, fontWeight: 600, marginTop: 4 }}>{p.milestoneAt.expected ? ym(p.milestoneAt.expected) : "Beyond 10 years"}</div><div style={{ ...muted, fontSize: 12, marginTop: 4 }}>Cautious {p.milestoneAt.cautious ? ym(p.milestoneAt.cautious) : "10y+"} · Strong {p.milestoneAt.strong ? ym(p.milestoneAt.strong) : "10y+"}</div></div>
          <div style={{ ...raised, padding: 14 }}><div style={muted}>Debt-free</div><div style={{ fontSize: 20, fontWeight: 600, marginTop: 4 }}>{d.debtFree ? ym(d.debtFree) : d.loans.length ? "Open-ended loan" : "Already"}</div><div style={{ ...muted, fontSize: 12, marginTop: 4 }}>{d.ratios.emiTotal ? `Then ${inr(d.ratios.emiTotal)}/month frees up` : ""}</div></div>
          <div style={{ ...raised, padding: 14 }}><div style={muted}>In {p.in10y.year}</div><div style={{ fontSize: 20, fontWeight: 600, marginTop: 4 }}>{lakh(p.in10y.expected)}</div><div style={{ ...muted, fontSize: 12, marginTop: 4 }}>In today's money {lakh(p.in10y.expected / infl)} ({d.settings.inflation}% inflation)</div></div>
        </div>
      </section>

      <section aria-label="Financial independence" style={{ ...raised, display: "flex", flexWrap: "wrap", gap: 22, alignItems: "center" }}>
        <div style={{ flex: "1 1 260px" }}>
          <div style={muted}>Financial independence number</div>
          <div style={{ fontFamily: "var(--font-display)", fontSize: 38, color: "var(--gold)", lineHeight: 1.1, marginTop: 4 }}>{d.fi.number ? lakh(d.fi.number) : "—"}</div>
          <div style={{ ...muted, fontSize: 13, marginTop: 6, lineHeight: 1.5 }}>25 × your yearly spending ({inr(d.ratios.avgSpend * 12)} from the Spends page). At this amount, taking out 4% a year covers today's lifestyle.</div>
        </div>
        <div style={{ flex: "1 1 260px", display: "flex", flexDirection: "column", gap: 8 }}>
          <Line l={`Investments minus debts: ${inr(d.fi.investableNet)}`} v={<b>{pct(d.fi.progress, 0)}</b>} />
          <div style={{ ...track, height: 12 }}><div style={fill(d.fi.progress ?? 0, "var(--gold)")} /></div>
          <div style={{ ...muted, fontSize: 12.5 }}>{d.fi.year ? <>At expected returns: <b style={{ color: "var(--text)" }}>{ym(d.fi.year)}</b>.</> : "More than 40 years away at the current pace."} Property, car and jewellery aren't counted — you don't live off them.</div>
        </div>
      </section>

      <section aria-label="Goals" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <h2 style={h2}>Goals</h2>
          <button type="button" style={btnGold} onClick={() => setEdit({ name: "", target: "", target_date: "", linked_keys: ["networth"], monthly: "" })}>+ New goal</button>
        </div>
        {edit && <GoalForm d={d} g={edit} post={post} busy={busy} done={() => setEdit(null)} />}
        {d.goals.length === 0 && !edit && <div style={{ ...card, ...muted, fontSize: 14 }}>No goals yet — try "₹1 crore net worth", "Emergency fund" or "Home down payment".</div>}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))", gap: 14 }}>
          {d.goals.map((g: any) => {
            const [fg, bg] = tone(g.status);
            return (
              <div key={g.id} style={{ ...card, padding: 18, display: "flex", flexDirection: "column", gap: 9 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}><b style={{ fontSize: 16 }}>{g.name}</b><span style={chip(fg, bg)}>{g.status}</span></div>
                <div style={{ ...muted, fontSize: 12 }}>{g.linkedKeys.includes("networth") ? "Whole net worth" : `Linked: ${g.linkedKeys.map((k: string) => d.lines.find((l: any) => l.key === k)?.name || k).join(", ") || "nothing yet"}`}{g.targetDate ? ` · by ${ym(g.targetDate)}` : ""}</div>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14 }}><span><b>{lakh(g.have)}</b> of {lakh(g.target)}</span><span style={{ color: "var(--text-muted)" }}>{g.pct.toFixed(0)}%</span></div>
                <div style={{ ...track, height: 10 }}><div style={fill(g.pct, fg)} /></div>
                <div style={{ fontSize: 12.5, lineHeight: 1.45 }}>
                  {g.status === "done" ? "Reached." : g.needed != null ? `Needs ${inr(g.needed)}/month to hit the date${g.monthly ? `; you put in ${inr(g.monthly)}` : ""}.` : ""}
                  {g.status !== "done" && g.eta ? ` At ${inr(g.monthly)}/month: ${ym(g.eta)}.` : ""}
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" style={{ ...btn, minHeight: 38 }} onClick={() => setEdit({ ...g, target_date: g.targetDate || "", linked_keys: g.linkedKeys })}>Edit</button>
                  <button type="button" style={{ ...btn, minHeight: 38, color: BAD }} onClick={() => confirm(`Delete goal "${g.name}"?`) && post({ action: "deleteGoal", id: g.id })}>Delete</button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
      <Assumptions d={d} post={post} busy={busy} />
    </>
  );
}

function GoalForm({ d, g, post, busy, done }: { d: any; g: any; post: (b: any) => Promise<any>; busy: boolean; done: () => void }) {
  const [f, setF] = useState<any>({ ...g, target: String(g.target ?? ""), monthly: String(g.monthly ?? "") });
  const whole = f.linked_keys.includes("networth");
  const toggle = (k: string) => setF({ ...f, linked_keys: f.linked_keys.includes(k) ? f.linked_keys.filter((x: string) => x !== k) : [...f.linked_keys.filter((x: string) => x !== "networth"), k] });
  return (
    <form style={{ ...raised, display: "flex", flexDirection: "column", gap: 12 }} onSubmit={async (e) => { e.preventDefault(); if (await post({ action: "saveGoal", goal: f })) done(); }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12 }}>
        <Field label="Goal"><input style={input} required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Home down payment" /></Field>
        <Field label="Target (₹)"><input style={input} inputMode="numeric" required value={f.target} onChange={(e) => setF({ ...f, target: e.target.value.replace(/[^\d]/g, "") })} /></Field>
        <Field label="By (optional)"><input style={input} type="date" value={f.target_date || ""} onChange={(e) => setF({ ...f, target_date: e.target.value })} /></Field>
        <Field label="You put in each month (₹)"><input style={input} inputMode="numeric" value={f.monthly} onChange={(e) => setF({ ...f, monthly: e.target.value.replace(/[^\d]/g, "") })} /></Field>
      </div>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend style={{ ...muted, marginBottom: 8 }}>What counts towards it</legend>
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13.5, minHeight: 36 }}><input type="checkbox" checked={whole} onChange={() => setF({ ...f, linked_keys: whole ? [] : ["networth"] })} style={{ width: 18, height: 18 }} /> Whole net worth</label>
        {!whole && <div style={{ display: "flex", flexWrap: "wrap", gap: "0 18px" }}>
          {d.lines.filter((l: any) => l.side === "asset").map((l: any) => (
            <label key={l.key} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13.5, minHeight: 36 }}><input type="checkbox" checked={f.linked_keys.includes(l.key)} onChange={() => toggle(l.key)} style={{ width: 18, height: 18 }} /> {l.name}</label>
          ))}
        </div>}
      </fieldset>
      <div style={{ display: "flex", gap: 8 }}><button type="submit" style={btnGold} disabled={busy}>{busy ? "Saving…" : "Save goal"}</button><button type="button" style={btn} onClick={done}>Cancel</button></div>
    </form>
  );
}

function Assumptions({ d, post, busy }: { d: any; post: (b: any) => Promise<any>; busy: boolean }) {
  const s = d.settings;
  const [f, setF] = useState<any>({
    target: { ...s.target }, returns: { ...s.returns },
    monthlySaving: s.monthlySaving == null ? "" : String(s.monthlySaving), monthlyIncome: s.monthlyIncome == null ? "" : String(s.monthlyIncome),
    milestone: String(s.milestone), inflation: String(s.inflation),
  });
  const sum = ["equity", "debt", "gold", "cash"].reduce((a, k) => a + (Number(f.target[k]) || 0), 0);
  const n = (v: string) => v.replace(/[^\d.]/g, "");
  return (
    <section aria-label="Assumptions" style={{ ...card, display: "flex", flexDirection: "column", gap: 14 }}>
      <h2 style={h2}>Assumptions</h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12 }}>
        <Field label={`Monthly saving (₹) — blank = estimate (${inr(d.monthlySaving)})`}><input style={input} inputMode="numeric" value={f.monthlySaving} onChange={(e) => setF({ ...f, monthlySaving: n(e.target.value) })} /></Field>
        <Field label={`Monthly income (₹) — blank = bank credits (${inr(d.ratios.income)})`}><input style={input} inputMode="numeric" value={f.monthlyIncome} onChange={(e) => setF({ ...f, monthlyIncome: n(e.target.value) })} /></Field>
        <Field label="Milestone (₹)"><input style={input} inputMode="numeric" value={f.milestone} onChange={(e) => setF({ ...f, milestone: n(e.target.value) })} /></Field>
        <Field label="Inflation (%)"><input style={input} inputMode="decimal" value={f.inflation} onChange={(e) => setF({ ...f, inflation: n(e.target.value) })} /></Field>
        {(["cautious", "expected", "strong"] as const).map((k) => (
          <Field key={k} label={`${k[0].toUpperCase() + k.slice(1)} return (%/yr)`}><input style={input} inputMode="decimal" value={f.returns[k]} onChange={(e) => setF({ ...f, returns: { ...f.returns, [k]: n(e.target.value) } })} /></Field>
        ))}
      </div>
      <div>
        <div style={{ ...muted, marginBottom: 8 }}>Target mix of investable assets (must add up to 100% — now {sum}%)</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 12 }}>
          {(["equity", "debt", "gold", "cash"] as const).map((k) => (
            <Field key={k} label={`${CLASS[k].label} %`}><input style={input} inputMode="numeric" value={f.target[k]} onChange={(e) => setF({ ...f, target: { ...f.target, [k]: n(e.target.value) } })} /></Field>
          ))}
        </div>
      </div>
      <button type="button" style={{ ...btnGold, alignSelf: "flex-start" }} disabled={busy || Math.abs(sum - 100) > 0.5} onClick={() => post({ action: "saveSettings", settings: f })}>{busy ? "Saving…" : "Save assumptions"}</button>
    </section>
  );
}

/* ----------------------------------------------------------- Assets & loans */
const PRESETS: Record<string, any> = {
  EPF: { side: "asset", grp: "retirement", name: "EPF", rate: 8.25, monthly_add: "", asset_class: "debt", liquidity: "long", hint: "Balance from the EPFO passbook; monthly = your + employer's share." },
  PPF: { side: "asset", grp: "retirement", name: "PPF", rate: 7.1, monthly_add: "", asset_class: "debt", liquidity: "long", hint: "Balance from your bank's PPF statement." },
  NPS: { side: "asset", grp: "retirement", name: "NPS Tier I", rate: 10, monthly_add: "", asset_class: "equity", liquidity: "long", hint: "Balance from the NPS app; pick the class closest to your fund mix." },
  Property: { side: "asset", grp: "physical", name: "House / flat", rate: 5, monthly_add: 0, asset_class: "real", liquidity: "long", hint: "Today's realistic sale value; ~5%/yr growth is typical in Bengaluru." },
  Land: { side: "asset", grp: "physical", name: "Land / site", rate: 6, monthly_add: 0, asset_class: "real", liquidity: "long", hint: "Today's guidance or market value." },
  Vehicle: { side: "asset", grp: "physical", name: "Car", rate: -15, monthly_add: 0, asset_class: "real", liquidity: "year", hint: "Resale value today; cars lose about 15% a year." },
  FD: { side: "asset", grp: "cash", name: "Fixed deposit", rate: 7, monthly_add: 0, asset_class: "debt", liquidity: "year", hint: "Principal plus interest so far." },
  Other: { side: "asset", grp: "physical", name: "", rate: 0, monthly_add: 0, asset_class: "debt", liquidity: "long", hint: "" },
  Loan: { side: "liability", grp: "loans", name: "", rate: 0, monthly_add: 0, asset_class: "debt", liquidity: "long", hint: "Outstanding balance today (not the original loan)." },
};

function Manage({ d, post, busy, preset, setPreset, rebuild }: { d: any; post: (b: any) => Promise<any>; busy: boolean; preset: string | null; setPreset: (s: string | null) => void; rebuild: () => Promise<void> }) {
  const [form, setForm] = useState<any>(null);
  const today = d.today;
  useEffect(() => { if (preset && preset !== "pick" && PRESETS[preset]) { setForm({ ...PRESETS[preset], value: "", value_date: today }); setPreset(null); } }, [preset]);
  const manual = d.lines.filter((l: any) => l.itemId && !l.linkedKey);
  const autoLines = d.lines.filter((l: any) => !l.itemId || l.linkedKey);
  const itemById = useMemo(() => Object.fromEntries(d.items.map((i: any) => [i.id, i])), [d.items]);
  return (
    <>
      <BankCard d={d} post={post} busy={busy} />
      <section aria-label="Add" style={{ ...card, display: "flex", flexDirection: "column", gap: 12 }}>
        <h2 style={h2}>Add what the dashboard can't see</h2>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {Object.keys(PRESETS).map((k) => <button key={k} type="button" style={btn} onClick={() => setForm({ ...PRESETS[k], value: "", value_date: today })}>{k === "Other" ? "Other asset" : k === "Loan" ? "Other loan" : k}</button>)}
        </div>
        {form && <ItemForm f={form} setF={setForm} post={post} busy={busy} done={() => setForm(null)} />}
      </section>

      <section aria-label="Your entries" style={card}>
        <h2 style={h2}>Your entries</h2>
        <div style={{ ...muted, margin: "6px 0 6px" }}>Values roll forward from their date by the yearly rate and monthly amount, so update them every few months.</div>
        {manual.length === 0 && <div style={{ ...muted, padding: "10px 0" }}>Nothing yet.</div>}
        {manual.map((l: any) => (
          <div key={l.key} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "11px 0", borderBottom: "1px solid var(--border)", flexWrap: "wrap" }}>
            <div style={{ minWidth: 0, flex: "1 1 200px" }}><div style={{ fontSize: 14, fontWeight: 600 }}>{l.name}{l.side === "liability" ? " (owed)" : ""}</div><div style={{ ...muted, fontSize: 12, marginTop: 2 }}>{l.meta}</div></div>
            <b style={{ fontSize: 14 }}>{inr(l.value)}</b>
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" style={{ ...btn, minHeight: 38 }} onClick={() => { const it = itemById[l.itemId]; setForm({ ...it, value: String(Math.round(l.value)), value_date: today, hint: "Enter today's value — the date moves to today." }); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Update</button>
              <button type="button" style={{ ...btn, minHeight: 38, color: BAD }} onClick={() => confirm(`Delete ${l.name}?`) && post({ action: "deleteItem", id: l.itemId })}>Delete</button>
            </div>
          </div>
        ))}
      </section>

      <section aria-label="Automatic" style={card}>
        <h2 style={h2}>Updated automatically</h2>
        <div style={{ ...muted, margin: "6px 0 6px" }}>From Holdings, Mutual Funds, Gold, bank alert emails and the Credit page. Loan balances are worked out from their EMI schedule — enter the real balance if you know it.</div>
        {autoLines.map((l: any) => (
          <div key={l.key} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "11px 0", borderBottom: "1px solid var(--border)", flexWrap: "wrap" }}>
            <div style={{ minWidth: 0, flex: "1 1 200px" }}>
              <div style={{ fontSize: 14, fontWeight: 600 }}>{l.name}{l.side === "liability" ? " (owed)" : ""}</div>
              <div style={{ ...muted, fontSize: 12, marginTop: 2, display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}><SourceTag s={l.source} /><span>{l.sourceLabel}{l.meta ? ` · ${l.meta}` : ""}</span></div>
            </div>
            <b style={{ fontSize: 14, color: l.needsInput ? "var(--amber)" : undefined }}>{l.needsInput ? "unknown" : inr(l.value)}</b>
            {l.group === "loans" && (
              <button type="button" style={{ ...btn, minHeight: 38 }} onClick={() => { const it = l.itemId ? itemById[l.itemId] : null; setForm({ side: "liability", grp: "loans", name: l.name, linked_key: l.key, value: it ? String(Math.round(l.value)) : "", value_date: today, rate: 0, monthly_add: 0, asset_class: "debt", liquidity: "long", id: it?.id, hint: "Outstanding balance from the lender's app or statement. It stays fixed until you update it." }); window.scrollTo({ top: 0, behavior: "smooth" }); }}>
                {l.needsInput ? "Enter balance" : l.itemId ? "Update balance" : "Correct balance"}
              </button>
            )}
            {l.linkedKey && l.itemId && <button type="button" style={{ ...btn, minHeight: 38 }} onClick={() => post({ action: "deleteItem", id: l.itemId })}>Use schedule</button>}
          </div>
        ))}
        <button type="button" style={{ ...btn, marginTop: 14 }} onClick={rebuild}>Rebuild history</button>
      </section>
    </>
  );
}

// HDFC savings: running balance from the last confirmed figure.
function BankCard({ d, post, busy }: { d: any; post: (b: any) => Promise<any>; busy: boolean }) {
  const b = d.bank;
  const [val, setVal] = useState("");
  const [showAll, setShowAll] = useState(false);
  if (!b) return (
    <section style={{ ...card, display: "flex", flexDirection: "column", gap: 10 }} aria-label="HDFC balance">
      <h2 style={h2}>HDFC savings balance</h2>
      <div style={muted}>No confirmed balance yet. Enter today's balance from the HDFC app to start the running balance.</div>
      <BalanceForm val={val} setVal={setVal} busy={busy} onSave={() => post({ action: "setBankBalance", balance: val }).then((j) => j && setVal(""))} />
    </section>
  );
  const fmtAt = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
  const moves = showAll ? b.moves : b.moves.slice(0, 8);
  return (
    <section aria-label="HDFC balance" style={{ ...raised, display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
        <h2 style={h2}>HDFC savings ••9820</h2>
        <span style={chip(b.needsCheck ? "var(--amber)" : GOOD, b.needsCheck ? "var(--amber-soft)" : "var(--gain-soft)")}>{b.count ? "Running balance" : "Confirmed"}</span>
      </div>
      <div style={{ fontFamily: "var(--font-display)", fontSize: 38, lineHeight: 1, color: b.negative ? BAD : "var(--gold)" }}>{inr(b.balance)}</div>
      <div style={{ ...muted, fontSize: 13, lineHeight: 1.6 }}>
        {inr(b.anchor.balance)} confirmed {fmtAt(b.anchor.at)} ({b.anchor.source === "email" ? "quoted in a bank email" : "entered by you"})
        {b.count ? <><br />+ {inr(b.credits)} credits · − {inr(b.debits)} debits from alert emails{b.scheduled ? <> · − {inr(b.scheduled)} EMIs auto-debited without an email</> : null}</> : null}
      </div>
      {b.needsCheck && <div style={{ background: "var(--amber-soft)", borderRadius: 10, padding: "10px 12px", fontSize: 13, lineHeight: 1.5 }}>
        {b.negative ? "Below zero — some credits weren't emailed by HDFC (NEFTs often aren't). " : `Last confirmed ${b.ageDays} days ago. `}Enter today's balance from the HDFC app to reset it.
      </div>}
      <BalanceForm val={val} setVal={setVal} busy={busy} onSave={() => post({ action: "setBankBalance", balance: val }).then((j) => j && setVal(""))} />
      {b.drift.length > 0 && <div style={{ ...muted, fontSize: 12.5, lineHeight: 1.6 }}>
        {b.drift.slice(0, 3).map((x: any) => <div key={x.at}>{fmtDay(x.at)}: estimate {inr(x.estimate)}, actual {inr(x.actual)} → {x.gap >= 0 ? "+" : "−"}{inr(Math.abs(x.gap))} not seen in emails</div>)}
      </div>}
      {b.count > 0 && <div>
        <div style={{ ...muted, marginBottom: 4 }}>Since the last confirmed balance</div>
        {moves.map((m: any) => (
          <div key={m.key} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "8px 0", borderTop: "1px solid var(--border)", opacity: m.skipped ? 0.5 : 1 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{m.label}</div>
              <div style={{ ...muted, fontSize: 12 }}>{fmtAt(m.at)}{m.kind === "scheduled" ? " · expected" : ""}
                {m.kind === "scheduled" && <button type="button" onClick={() => post({ action: "toggleBankSkip", key: m.key })} style={{ background: "none", border: 0, color: "var(--gold)", cursor: "pointer", fontSize: 12, marginLeft: 6, padding: "4px 0" }}>{m.skipped ? "Count it" : "Not from this account"}</button>}
              </div>
            </div>
            <b style={{ fontSize: 13.5, color: m.dir === "in" ? GOOD : undefined, flexShrink: 0 }}>{m.dir === "in" ? "+" : "−"}{inr(m.amount)}</b>
          </div>
        ))}
        {b.moves.length > 8 && <button type="button" style={{ ...btn, minHeight: 38, marginTop: 8 }} onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : `Show all ${b.moves.length}`}</button>}
      </div>}
    </section>
  );
}

function BalanceForm({ val, setVal, busy, onSave }: { val: string; setVal: (v: string) => void; busy: boolean; onSave: () => void }) {
  return (
    <form style={{ display: "flex", gap: 8, flexWrap: "wrap" }} onSubmit={(e) => { e.preventDefault(); if (val) onSave(); }}>
      <label style={{ flex: "1 1 180px" }}><span style={srOnly}>Today's balance in the HDFC app</span>
        <input style={input} inputMode="decimal" placeholder="Today's balance in the HDFC app (₹)" value={val} onChange={(e) => setVal(e.target.value.replace(/[^\d.]/g, ""))} /></label>
      <button type="submit" style={btnGold} disabled={busy || !val}>{busy ? "Saving…" : "Confirm balance"}</button>
    </form>
  );
}

function ItemForm({ f, setF, post, busy, done }: { f: any; setF: (f: any) => void; post: (b: any) => Promise<any>; busy: boolean; done: () => void }) {
  const set = (k: string, v: any) => setF({ ...f, [k]: v });
  const n = (v: string) => v.replace(/[^\d.-]/g, "");
  const isLinked = !!f.linked_key;
  return (
    <form style={{ ...raised, display: "flex", flexDirection: "column", gap: 12 }} onSubmit={async (e) => { e.preventDefault(); const { hint, ...item } = f; if (await post({ action: "saveItem", item })) done(); }}>
      {f.hint && <div style={{ ...muted, fontSize: 13 }}>{f.hint}</div>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12 }}>
        <Field label="Name"><input style={input} required value={f.name} disabled={isLinked} onChange={(e) => set("name", e.target.value)} /></Field>
        <Field label={f.side === "liability" ? "Balance owed (₹)" : "Value (₹)"}><input style={input} inputMode="numeric" required value={f.value} onChange={(e) => set("value", n(e.target.value))} /></Field>
        <Field label="As of"><input style={input} type="date" value={f.value_date} onChange={(e) => set("value_date", e.target.value)} /></Field>
        {!isLinked && <>
          <Field label={f.side === "liability" ? "Interest (%/yr, for info)" : "Grows by (%/yr, − for loss)"}><input style={input} inputMode="decimal" value={f.rate} onChange={(e) => set("rate", n(e.target.value))} /></Field>
          {f.side === "asset" && <Field label="Added each month (₹)"><input style={input} inputMode="numeric" value={f.monthly_add} onChange={(e) => set("monthly_add", n(e.target.value))} /></Field>}
          {f.side === "asset" && <Field label="Group"><select style={input} value={f.grp} onChange={(e) => set("grp", e.target.value)}>
            <option value="cash">Cash & deposits</option><option value="market">Market investments</option><option value="retirement">Retirement</option><option value="physical">Property, vehicle & jewellery</option>
          </select></Field>}
          {f.side === "asset" && <Field label="Counts as"><select style={input} value={f.asset_class} onChange={(e) => set("asset_class", e.target.value)}>
            {Object.entries(CLASS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select></Field>}
          {f.side === "asset" && <Field label="Can turn into cash"><select style={input} value={f.liquidity} onChange={(e) => set("liquidity", e.target.value)}>
            <option value="today">Today</option><option value="week">Within a week</option><option value="year">Within a year</option><option value="long">Long term / locked</option>
          </select></Field>}
        </>}
      </div>
      {f.side === "liability" && f.rate && Number(f.rate) > 0 && !isLinked ? <div style={{ ...muted }}>A loan's balance stays as entered until you update it.</div> : null}
      <div style={{ display: "flex", gap: 8 }}><button type="submit" style={btnGold} disabled={busy}>{busy ? "Saving…" : "Save"}</button><button type="button" style={btn} onClick={done}>Cancel</button></div>
    </form>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5, color: "var(--text-muted)", minWidth: 0 }}>{label}{children}</label>;
}
