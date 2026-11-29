"use client";
// Spends & Budgets — category-wise spends vs budget, built from bank/card
// alert emails (works after RBI drops SMS for ≤₹500 from 1 Jan 2027).
// Tabs: Overview (mockup B) · Analytics (C) · Transactions · Budgets · Alerts (D).
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

type Tab = "overview" | "analytics" | "transactions" | "budgets" | "alerts";
const TABS: [Tab, string][] = [["overview", "Overview"], ["analytics", "Analytics"], ["transactions", "Transactions"], ["budgets", "Budgets"], ["alerts", "Alerts"]];

const inr = (n: number | null | undefined) => (n == null ? "—" : (n < 0 ? "−" : "") + "₹" + Math.abs(Math.round(n)).toLocaleString("en-IN"));
const inrK = (n: number) => (Math.abs(n) >= 1000 ? "₹" + (n / 1000).toFixed(1) + "k" : inr(n));
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "Asia/Kolkata" });
const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const ago = (iso: string | null) => {
  if (!iso) return "never";
  const m = Math.round((Date.now() - +new Date(iso)) / 60000);
  return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
const UNCAT = "Uncategorised";

const card: React.CSSProperties = { background: "var(--card-grad)", border: "1px solid var(--border)", borderRadius: 16, padding: 22, boxShadow: "var(--card-shadow)", minWidth: 0 };
const raised: React.CSSProperties = { ...card, background: "var(--surface-raised)", borderColor: "var(--border-strong)" };
const h2: React.CSSProperties = { margin: 0, fontFamily: "var(--font-display)", fontWeight: 400, fontSize: 22 };
const muted: React.CSSProperties = { color: "var(--text-muted)", fontSize: 12.5 };
const btn: React.CSSProperties = { minHeight: 44, padding: "0 16px", borderRadius: 10, border: "1px solid var(--border-strong)", background: "var(--surface-raised)", color: "var(--text)", fontSize: 14, cursor: "pointer", fontFamily: "inherit" };
const btnGold: React.CSSProperties = { ...btn, border: 0, background: "var(--accent-grad)", color: "var(--gold-ink)", fontWeight: 600 };
const input: React.CSSProperties = { background: "var(--surface-inset)", border: "1px solid var(--border-strong)", borderRadius: 10, padding: "9px 11px", color: "var(--text)", fontFamily: "inherit", fontSize: 14, minHeight: 44, width: "100%", boxSizing: "border-box" };
const chip = (fg: string, bg: string): React.CSSProperties => ({ fontSize: 12, fontWeight: 600, padding: "3px 9px", borderRadius: 100, color: fg, background: bg, whiteSpace: "nowrap" });
const dot = (c: string, m = 10): React.CSSProperties => ({ display: "inline-block", width: 10, height: 10, borderRadius: "50%", background: c, marginRight: m, flexShrink: 0 });
const bar = (pct: number, c: string): React.CSSProperties => ({ height: "100%", borderRadius: 7, width: `${Math.max(0, Math.min(100, pct))}%`, background: c });
const track: React.CSSProperties = { height: 7, background: "var(--surface-inset)", borderRadius: 7, overflow: "hidden" };
const toneColor = (pct: number | null, base: string) => (pct == null ? base : pct > 100 ? "var(--loss)" : pct >= 90 ? "#e6c47f" : base);
const row: React.CSSProperties = { display: "flex", flexWrap: "wrap", gap: 22, alignItems: "stretch" };

export default function SpendsPage() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("overview");
  const [month, setMonth] = useState<string | null>(null);
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = (m = month) =>
    fetch("/api/spends" + (m ? `?month=${m}` : "")).then(async (r) => {
      if (r.status === 401) { router.push("/login"); return; }
      const j = await r.json();
      if (j.error) setErr(j.error); else { setErr(null); setD(j); }
    }).catch((e) => setErr(String(e)));
  useEffect(() => { load(); }, [month]);
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab") as Tab | null;
    if (t && TABS.some(([k]) => k === t)) setTab(t);
  }, []);

  const post = async (body: any) => {
    setBusy(true);
    const r = await fetch("/api/spends", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setErr(j.error || "Could not save"); return null; }
    await load();
    return j;
  };

  if (err && !d) return (
    <div style={card}>
      <h2 style={h2}>Spends isn't set up yet</h2>
      <p style={{ ...muted, fontSize: 14, lineHeight: 1.5 }}>{err}</p>
      <p style={{ ...muted, fontSize: 14 }}>Run <code>sql/spends.sql</code> once in the Supabase SQL editor, then reload.</p>
    </div>
  );
  if (!d) return <div style={{ padding: "40px 0", color: "var(--text-muted)" }}>Loading…</div>;

  const ov = d.overview;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <header style={{ display: "flex", flexWrap: "wrap", gap: 16, justifyContent: "space-between", alignItems: "flex-end" }}>
        <div>
          <div style={{ fontSize: 12, letterSpacing: ".08em", textTransform: "uppercase", color: "var(--text-muted)" }}>Spends &amp; Budgets · {d.monthLabel}</div>
          <h1 style={{ margin: "4px 0 0", fontFamily: "var(--font-display)", fontWeight: 400, fontSize: 34 }}>
            {inr(ov.spent)} {ov.budget > 0 && <span style={{ fontSize: 20, color: "var(--text-muted)" }}>of {inr(ov.budget)}</span>}
          </h1>
          <div style={{ ...muted, fontSize: 13, marginTop: 6 }}>From HDFC card &amp; account alert emails · synced {ago(d.lastSyncAt)}</div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" style={btn} onClick={() => setMonth(d.prevMonth)} aria-label="Previous month">‹</button>
          <button type="button" style={{ ...btn, opacity: d.nextMonth ? 1 : 0.4 }} disabled={!d.nextMonth} onClick={() => d.nextMonth && setMonth(d.nextMonth)} aria-label="Next month">›</button>
          <button type="button" style={btnGold} onClick={() => setTab("budgets")}>Edit budgets</button>
        </div>
      </header>

      {err && <div style={{ ...chip("var(--loss)", "var(--loss-soft)"), padding: "10px 14px", fontSize: 13, whiteSpace: "normal", borderRadius: 10 }} role="alert">{err} <button type="button" onClick={() => setErr(null)} style={{ background: "none", border: 0, color: "inherit", cursor: "pointer", marginLeft: 6 }} aria-label="Dismiss">✕</button></div>}

      <div role="tablist" aria-label="Spends views" style={{ display: "flex", gap: 6, flexWrap: "wrap", borderBottom: "1px solid var(--border)", paddingBottom: 10 }}>
        {TABS.map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            style={{ minHeight: 44, padding: "0 16px", borderRadius: 10, fontSize: 14, cursor: "pointer", fontFamily: "inherit",
              border: `1px solid ${tab === k ? "var(--gold)" : "transparent"}`, background: tab === k ? "var(--gold-soft)" : "transparent",
              color: tab === k ? "var(--gold-bright)" : "var(--text-muted)", fontWeight: tab === k ? 600 : 400 }}>
            {l}{k === "transactions" && ov.uncategorised > 0 ? ` · ${ov.uncategorised}` : ""}
          </button>
        ))}
      </div>

      {tab === "overview" && <Overview d={d} go={setTab} />}
      {tab === "analytics" && <Analytics d={d} post={post} />}
      {tab === "transactions" && <Transactions d={d} post={post} busy={busy} />}
      {tab === "budgets" && <Budgets d={d} post={post} busy={busy} />}
      {tab === "alerts" && <Alerts d={d} post={post} busy={busy} setErr={setErr} />}
    </div>
  );
}

/* ---------------------------------------------------------------- Overview */
function Overview({ d, go }: { d: any; go: (t: Tab) => void }) {
  const ov = d.overview;
  const maxDay = Math.max(ov.dailyBudget * 1.6, ...ov.daily.map((x: any) => x.amount), 1);
  const empty = ov.spent === 0 && d.txns.length === 0;
  return (
    <>
      {empty && <div style={{ ...card, ...muted, fontSize: 14 }}>No spends found for {d.monthLabel} yet. Bank emails arrive through the Gmail sync script every 15 minutes — for older months, run <b>backfillSpends</b> once in the script, or import Axio history under Budgets.</div>}
      <div style={row}>
        <section aria-label="Safe to spend" style={{ ...raised, flex: "1 1 260px", display: "flex", flexDirection: "column", gap: 10 }}>
          {ov.isCurrent ? (<>
            <div style={muted}>Safe to spend per day</div>
            <div style={{ fontFamily: "var(--font-display)", fontSize: 46, color: ov.safePerDay > 0 ? "var(--gold)" : "var(--loss)", lineHeight: 1 }}>{inr(ov.safePerDay)}</div>
            <div style={{ ...muted, fontSize: 13.5 }}>{ov.left >= 0 ? `${inr(ov.left)} left` : `${inr(-ov.left)} over budget`} · {ov.daysLeft} day{ov.daysLeft === 1 ? "" : "s"} to month end</div>
          </>) : (<>
            <div style={muted}>{d.monthLabel} closed</div>
            <div style={{ fontFamily: "var(--font-display)", fontSize: 40, color: ov.left >= 0 ? "var(--gain)" : "var(--loss)", lineHeight: 1 }}>{ov.left >= 0 ? inr(ov.left) : inr(-ov.left)}</div>
            <div style={{ ...muted, fontSize: 13.5 }}>{ov.left >= 0 ? "under budget" : "over budget"}</div>
          </>)}
          <div style={{ height: 1, background: "var(--border)", margin: "6px 0" }} />
          <Line l="Spent today" v={ov.isCurrent ? inr(ov.spentToday) : "—"} />
          <Line l="Avg daily spend" v={inr(ov.avgDaily)} />
          <Line l={`vs ${ov.isCurrent ? "same point last month" : "previous month"}`} v={ov.vsLastMonthPct == null ? "—" : `${ov.vsLastMonthPct >= 0 ? "+" : "−"}${Math.abs(ov.vsLastMonthPct).toFixed(1)}%`} c={ov.vsLastMonthPct == null ? undefined : ov.vsLastMonthPct > 0 ? "var(--loss)" : "var(--gain)"} />
          <Line l="Small spends ≤ ₹500" v={`${ov.small.n} · ${inr(ov.small.amount)}`} />
        </section>

        <section aria-label="Daily spend" style={{ ...card, flex: "999 1 480px", display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 8 }}>
            <h2 style={h2}>Daily spend</h2>
            {ov.dailyBudget > 0 && <span style={muted}><span style={{ display: "inline-block", width: 14, borderTop: "2px dashed var(--gold)", verticalAlign: "middle", marginRight: 6 }} />Daily budget {inr(ov.dailyBudget)}</span>}
          </div>
          <div style={{ position: "relative", height: 190, display: "flex", alignItems: "flex-end", gap: 3, borderBottom: "1px solid var(--border-strong)" }} role="img" aria-label={`Daily spend for ${d.monthLabel}`}>
            {ov.dailyBudget > 0 && <div style={{ position: "absolute", left: 0, right: 0, bottom: (ov.dailyBudget / maxDay) * 186, borderTop: "2px dashed rgba(217,178,106,0.6)" }} />}
            {ov.daily.map((x: any) => (
              <div key={x.day} title={`${x.day}: ${inr(x.amount)}`} style={{ flex: 1, minWidth: 3, borderRadius: "4px 4px 0 0", height: Math.max(x.amount > 0 ? 2 : 0, (x.amount / maxDay) * 186), background: ov.dailyBudget && x.amount > ov.dailyBudget ? "#f0a36b" : "var(--c-stocks)" }} />
            ))}
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: "var(--text-muted)" }}>
            {[1, 8, 15, 22, ov.daysInMonth].map((n) => <span key={n}>{n}</span>)}
          </div>
        </section>
      </div>

      <section aria-label="Budget by category" style={card}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 10, flexWrap: "wrap", gap: 8 }}>
          <h2 style={h2}>Budget by category</h2>
          {ov.uncategorised > 0 && <button type="button" onClick={() => go("transactions")} style={{ background: "none", border: 0, color: "var(--gold)", cursor: "pointer", fontSize: 13, minHeight: 44 }}>{ov.uncategorised} need a category →</button>}
        </div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", minWidth: 680, borderCollapse: "collapse", fontSize: 14 }}>
            <thead><tr style={{ color: "var(--text-muted)", fontSize: 12.5, textAlign: "left" }}>
              <th style={th}>Category</th><th style={{ ...th, textAlign: "right" }}>Budget</th><th style={{ ...th, textAlign: "right" }}>Spent</th><th style={{ ...th, textAlign: "right" }}>Left</th><th style={{ ...th, width: "32%" }}>Used</th><th style={{ ...th, textAlign: "right" }}>Txns</th>
            </tr></thead>
            <tbody>
              {ov.cats.filter((c: any) => c.budget > 0 || c.spent > 0).map((c: any) => (
                <tr key={c.name} style={{ borderTop: "1px solid var(--border)" }}>
                  <td style={td}><span style={dot(c.color)} /><span style={{ fontWeight: 600 }}>{c.name}</span></td>
                  <td style={{ ...td, textAlign: "right", color: "var(--text-muted)" }}>{c.budget ? inr(c.budget) : "—"}</td>
                  <td style={{ ...td, textAlign: "right", fontWeight: 600 }}>{inr(c.spent)}</td>
                  <td style={{ ...td, textAlign: "right", fontWeight: 600, color: !c.budget ? "var(--text-muted)" : c.left < 0 ? "var(--loss)" : (c.pct ?? 0) >= 90 ? "#e6c47f" : "var(--gain)" }}>{c.budget ? inr(c.left) : "—"}</td>
                  <td style={td}><div style={{ display: "flex", alignItems: "center", gap: 10 }}><div style={{ ...track, flex: 1 }}><div style={bar(c.pct ?? 0, toneColor(c.pct, c.color))} /></div><span style={{ ...muted, width: 42, textAlign: "right" }}>{c.pct == null ? "" : `${c.pct}%`}</span></div></td>
                  <td style={{ ...td, textAlign: "right", color: "var(--text-muted)" }}>{c.n}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
const th: React.CSSProperties = { padding: "10px 8px", fontWeight: 500 };
const td: React.CSSProperties = { padding: "12px 8px" };
function Line({ l, v, c }: { l: string; v: string; c?: string }) {
  return <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13.5, gap: 10 }}><span style={{ color: "var(--text-muted)" }}>{l}</span><span style={{ color: c }}>{v}</span></div>;
}

/* --------------------------------------------------------------- Analytics */
function Analytics({ d, post }: { d: any; post: (b: any) => Promise<any> }) {
  const ov = d.overview;
  const tone: Record<string, [string, string]> = { bad: ["var(--loss)", "var(--loss-soft)"], good: ["var(--gain)", "var(--gain-soft)"], info: ["var(--amber)", "var(--amber-soft)"], accent: ["var(--gold)", "var(--gold-soft)"] };
  const f = d.flow;
  const flowParts = [["Spends", f.spends, "#f0a36b"], ["EMIs & card bills", f.emis, "#7aa2ff"], ["Invested", f.invested, "#4ade80"], ["Transfers out", f.transfers, "#8a94a8"]] as [string, number, string][];
  const outTotal = flowParts.reduce((s, p) => s + p[1], 0);
  const base = Math.max(f.income, outTotal, 1);
  const leftInBank = f.income - outTotal;
  const modeMax = Math.max(1, ...d.modes.map((m: any) => m.amount));
  return (
    <>
      {d.insights.length > 0 && (
        <section aria-label="Insights" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14 }}>
          {d.insights.map((i: any, n: number) => (
            <div key={n} style={{ ...card, padding: "16px 18px" }}>
              <span style={chip(tone[i.tone][0], tone[i.tone][1])}>{i.tag}</span>
              <div style={{ fontSize: 15, fontWeight: 600, marginTop: 10, lineHeight: 1.35 }}>{i.title}</div>
              <div style={{ ...muted, marginTop: 6, lineHeight: 1.4 }}>{i.sub}</div>
            </div>
          ))}
        </section>
      )}

      <div style={row}>
        <section aria-label="Monthly trend" style={{ ...card, flex: "999 1 520px", display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 8 }}>
            <h2 style={h2}>Monthly spend by category</h2>
            {ov.budget > 0 && <span style={muted}><span style={{ display: "inline-block", width: 14, borderTop: "2px dashed var(--gold)", verticalAlign: "middle", marginRight: 6 }} />Budget {inr(ov.budget)}</span>}
          </div>
          <div style={{ position: "relative", height: 240, display: "flex", alignItems: "flex-end", gap: 18, borderBottom: "1px solid var(--border-strong)", padding: "0 6px" }}>
            {ov.budget > 0 && <div style={{ position: "absolute", left: 0, right: 0, bottom: (ov.budget / d.trendMax) * 200, borderTop: "2px dashed rgba(217,178,106,0.6)" }} />}
            {d.trend.map((m: any) => (
              <div key={m.month} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }} title={m.segs.map((s: any) => `${s.name}: ${inr(s.amount)}`).join("\n")}>
                <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{inrK(m.total)}</span>
                <div style={{ width: "100%", maxWidth: 64, display: "flex", flexDirection: "column-reverse", borderRadius: "6px 6px 0 0", overflow: "hidden" }}>
                  {m.segs.map((s: any) => <div key={s.name} style={{ height: (s.amount / d.trendMax) * 200, background: s.color }} />)}
                </div>
              </div>
            ))}
          </div>
          <div style={{ display: "flex", gap: 18, padding: "0 6px" }}>{d.trend.map((m: any) => <span key={m.month} style={{ flex: 1, textAlign: "center", fontSize: 12, color: "var(--text-muted)" }}>{m.label}</span>)}</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 14, ...muted }}>{d.legend.map((l: any) => <span key={l.name}><span style={dot(l.color, 6)} />{l.name}</span>)}</div>
        </section>

        <section aria-label="Month-end forecast" style={{ ...raised, flex: "1 1 300px", display: "flex", flexDirection: "column", gap: 12 }}>
          <h2 style={h2}>{ov.isCurrent ? "Month-end forecast" : `${d.monthLabel} total`}</h2>
          <div style={{ fontFamily: "var(--font-display)", fontSize: 42, color: ov.budget && d.forecast > ov.budget ? "var(--loss)" : "var(--gold)", lineHeight: 1 }}>{inr(d.forecast)}</div>
          <div style={{ ...muted, fontSize: 13.5 }}>{ov.isCurrent ? "At your current pace" : "Final"}{ov.budget ? ` · ${d.forecast > ov.budget ? inr(d.forecast - ov.budget) + " over" : inr(ov.budget - d.forecast) + " under"} budget` : ""}</div>
          {ov.budget > 0 && <>
            <div style={{ height: 10, background: "var(--surface-inset)", borderRadius: 10, overflow: "hidden", display: "flex" }}>
              <div style={{ width: `${Math.min(100, (ov.spent / Math.max(ov.budget, d.forecast)) * 100)}%`, background: "var(--gold)" }} />
              <div style={{ width: `${Math.min(100, ((d.forecast - ov.spent) / Math.max(ov.budget, d.forecast)) * 100)}%`, background: "rgba(217,178,106,0.35)" }} />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--text-muted)" }}><span>Spent {inr(ov.spent)}</span>{ov.isCurrent && <span>Projected +{inr(d.forecast - ov.spent)}</span>}</div>
          </>}
          <div style={{ height: 1, background: "var(--border)", margin: "4px 0" }} />
          <div style={{ fontSize: 13, fontWeight: 600 }}>{d.likelyOver.length ? "Categories likely to cross budget" : "No category on track to cross its budget"}</div>
          {d.likelyOver.map((c: any) => <Line key={c.name} l={c.name} v={c.already ? `already +${inr(c.spent - c.budget)}` : `~${inr(c.projected)} of ${inr(c.budget)}`} c={c.already ? "var(--loss)" : "#e6c47f"} />)}
        </section>
      </div>

      <div style={row}>
        <section aria-label="Money flow" style={{ ...card, flex: "1 1 360px", display: "flex", flexDirection: "column", gap: 12 }}>
          <h2 style={h2}>Where {d.monthLabel.split(" ")[0]}'s money went</h2>
          <div style={muted}>Money in = credits on HDFC account alerts (salary, transfers in). Card bills and EMIs are kept out of spends.</div>
          <div style={{ height: 16, borderRadius: 8, overflow: "hidden", display: "flex", marginTop: 6, background: "var(--surface-inset)" }}>
            {flowParts.map(([n, v, c]) => <div key={n} title={`${n} ${inr(v)}`} style={{ width: `${(v / base) * 100}%`, background: c }} />)}
          </div>
          <Line l="Money in" v={inr(f.income)} />
          {flowParts.map(([n, v, c]) => (
            <div key={n} style={{ display: "flex", justifyContent: "space-between", fontSize: 14 }}><span><span style={dot(c, 8)} />{n}</span><span><b>{inr(v)}</b>{f.income > 0 && <span style={{ ...muted, marginLeft: 6 }}>{Math.round((v / f.income) * 100)}%</span>}</span></div>
          ))}
          {f.income > 0 && <div style={{ background: leftInBank >= 0 ? "var(--gain-soft)" : "var(--loss-soft)", borderRadius: 10, padding: "10px 12px", fontSize: 13.5, color: leftInBank >= 0 ? "var(--gain)" : "var(--loss)", fontWeight: 600 }}>
            Saved + invested: {Math.round(((f.invested + Math.max(0, leftInBank)) / f.income) * 100)}% of money in{leftInBank < 0 ? ` · spent ${inr(-leftInBank)} more than came in` : ""}
          </div>}
        </section>

        <section aria-label="Payment mode" style={{ ...card, flex: "1 1 300px", display: "flex", flexDirection: "column", gap: 12 }}>
          <h2 style={h2}>How you paid</h2>
          {d.modes.length === 0 && <div style={muted}>No spends this month yet.</div>}
          {d.modes.map((m: any) => (
            <div key={m.name}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13.5 }}><span>{m.name}</span><span>{inr(m.amount)} <span style={{ color: "var(--text-muted)" }}>· {m.n} txns</span></span></div>
              <div style={{ ...track, marginTop: 6 }}><div style={bar((m.amount / modeMax) * 100, "var(--c-stocks)")} /></div>
            </div>
          ))}
          <div style={muted}>Card spends count here when you swipe; the bill payment later is not counted again.</div>
        </section>
      </div>

      <div style={row}>
        <section aria-label="Top merchants" style={{ ...card, flex: "999 1 420px" }}>
          <h2 style={{ ...h2, marginBottom: 10 }}>Top merchants</h2>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", minWidth: 460, borderCollapse: "collapse", fontSize: 14 }}>
              <thead><tr style={{ color: "var(--text-muted)", fontSize: 12.5, textAlign: "left" }}><th style={th}>Merchant</th><th style={{ ...th, textAlign: "right" }}>Spent</th><th style={{ ...th, textAlign: "right" }}>Visits</th><th style={{ ...th, textAlign: "right" }}>Avg ticket</th><th style={{ ...th, textAlign: "right" }}>vs 3-mo avg</th></tr></thead>
              <tbody>{d.merchants.map((m: any) => (
                <tr key={m.name} style={{ borderTop: "1px solid var(--border)" }}>
                  <td style={{ padding: "10px 8px" }}><div style={{ fontWeight: 600 }}>{m.name}</div><div style={{ fontSize: 12, color: "var(--text-muted)" }}>{m.category}</div></td>
                  <td style={{ padding: "10px 8px", textAlign: "right", fontWeight: 600 }}>{inr(m.amount)}</td>
                  <td style={{ padding: "10px 8px", textAlign: "right", color: "var(--text-muted)" }}>{m.n}</td>
                  <td style={{ padding: "10px 8px", textAlign: "right", color: "var(--text-muted)" }}>{inr(m.avgTicket)}</td>
                  <td style={{ padding: "10px 8px", textAlign: "right", fontWeight: 600, color: m.vs3m == null ? "var(--text-muted)" : m.vs3m > 0 ? "var(--loss)" : "var(--gain)" }}>{m.vs3m == null ? "new" : `${m.vs3m > 0 ? "+" : "−"}${Math.abs(m.vs3m)}%`}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </section>

        <section aria-label="When you spend" style={{ ...card, flex: "1 1 320px", display: "flex", flexDirection: "column", gap: 8 }}>
          <h2 style={h2}>When you spend</h2>
          <div style={muted}>Last 90 days · {d.heatRows} payments with a time on the email</div>
          <div style={{ display: "grid", gridTemplateColumns: "44px repeat(4, minmax(0, 1fr))", gap: 5, fontSize: 11.5, color: "var(--text-muted)", textAlign: "center", marginTop: 4 }}>
            <span /><span>Morning</span><span>Afternoon</span><span>Evening</span><span>Night</span>
          </div>
          {d.heat.map((h: any) => (
            <div key={h.day} style={{ display: "grid", gridTemplateColumns: "44px repeat(4, minmax(0, 1fr))", gap: 5, alignItems: "center" }}>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{h.day}</span>
              {h.cells.map((v: number, i: number) => <div key={i} style={{ height: 28, borderRadius: 6, background: `rgba(217,178,106,${(0.06 + v * 0.8).toFixed(2)})` }} />)}
            </div>
          ))}
        </section>
      </div>

      <div style={row}>
        <section aria-label="Recurring payments" style={{ ...card, flex: "1 1 380px", display: "flex", flexDirection: "column", gap: 4 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 6, gap: 8 }}>
            <h2 style={h2}>Recurring &amp; subscriptions</h2>
            <span style={muted}>{inr(d.recurring.reduce((s: number, r: any) => s + r.amount, 0))} / month</span>
          </div>
          {d.recurring.length === 0 && <div style={muted}>Nothing yet — a merchant shows up here after charging a similar amount in 3 of the last 4 months.</div>}
          {d.recurring.map((r: any) => (
            <div key={r.name} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "9px 0", borderBottom: "1px solid var(--border)", gap: 10 }}>
              <div style={{ minWidth: 0 }}><div style={{ fontSize: 14, fontWeight: 600 }}>{r.name}</div><div style={{ fontSize: 12, color: "var(--text-muted)" }}>{r.category} · seen {r.months} of 4 months</div></div>
              <div style={{ textAlign: "right" }}><div style={{ fontSize: 14, fontWeight: 600 }}>{inr(r.amount)}</div><div style={{ fontSize: 12, marginTop: 2, color: r.priceUp ? "#e6c47f" : "var(--text-muted)", fontWeight: r.priceUp ? 600 : 400 }}>{r.priceUp ? "Price went up" : `Next ~${fmtDay(r.nextDue + "T06:30:00Z")}`}</div></div>
            </div>
          ))}
        </section>

        <section aria-label="Worth a look" style={{ ...card, flex: "1 1 380px", display: "flex", flexDirection: "column", gap: 10 }}>
          <h2 style={h2}>Worth a look</h2>
          {d.flags.length === 0 && <div style={muted}>Nothing unusual this month.</div>}
          {d.flags.map((f: any) => (
            <div key={f.key} style={{ background: "var(--surface-raised)", border: "1px solid var(--border)", borderRadius: 12, padding: "12px 14px", display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center" }}>
              <div style={{ minWidth: 0 }}><div style={{ fontSize: 14, fontWeight: 600 }}>{f.title}</div><div style={{ ...muted, marginTop: 3 }}>{f.sub}</div></div>
              <button type="button" style={{ ...btn, background: "transparent", fontSize: 13, flexShrink: 0 }} onClick={() => post({ action: "dismissFlag", key: f.key })}>Mark OK</button>
            </div>
          ))}
        </section>
      </div>
    </>
  );
}

/* ------------------------------------------------------------ Transactions */
function Transactions({ d, post, busy }: { d: any; post: (b: any) => Promise<any>; busy: boolean }) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("all");
  const [showAdd, setShowAdd] = useState(false);
  const catNames: string[] = d.categories.map((c: any) => c.name);
  const colorOf = useMemo(() => Object.fromEntries(d.categories.map((c: any) => [c.name, c.color])), [d.categories]);
  const list = d.txns.filter((t: any) =>
    (cat === "all" || (cat === "review" ? t.category === UNCAT && t.dir === "out" && !t.excluded : t.category === cat)) &&
    (!q || t.merchant.toLowerCase().includes(q.toLowerCase())));
  const review = d.txns.filter((t: any) => t.category === UNCAT && t.dir === "out" && !t.excluded).length;

  return (
    <>
      <section style={{ ...card, display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
        <label style={{ flex: "2 1 220px" }}><span style={{ position: "absolute", left: -9999 }}>Search merchant</span>
          <input style={input} placeholder="Search merchant" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <label style={{ flex: "1 1 180px" }}><span style={{ position: "absolute", left: -9999 }}>Filter by category</span>
          <select style={input} value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="all">All categories</option>
            <option value="review">Needs a category ({review})</option>
            {catNames.map((c) => <option key={c} value={c}>{c}</option>)}
          </select></label>
        <button type="button" style={btnGold} onClick={() => setShowAdd(!showAdd)}>+ Add cash spend</button>
      </section>

      {showAdd && <AddManual cats={catNames} post={post} busy={busy} done={() => setShowAdd(false)} />}

      {review > 0 && cat !== "review" && (
        <div style={{ background: "var(--amber-soft)", border: "1px solid rgba(92,200,214,0.35)", borderRadius: 12, padding: "12px 14px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div style={{ fontSize: 13.5 }}><b>{review} need a category</b><div style={{ ...muted, marginTop: 2 }}>Pick one and tick "always" — that merchant is remembered for good.</div></div>
          <button type="button" style={{ ...btn, background: "transparent", borderColor: "var(--amber)", color: "var(--amber)", fontWeight: 600 }} onClick={() => setCat("review")}>Review</button>
        </div>
      )}

      <section style={card} aria-label="Transactions">
        {list.length === 0 && <div style={muted}>No transactions match.</div>}
        {list.map((t: any) => <TxnRow key={t.key} t={t} cats={catNames} color={colorOf[t.category] || "#5cc8d6"} post={post} busy={busy} />)}
      </section>

      <RulesCard d={d} post={post} busy={busy} />
    </>
  );
}

function TxnRow({ t, cats, color, post, busy }: { t: any; cats: string[]; color: string; post: (b: any) => Promise<any>; busy: boolean }) {
  const [remember, setRemember] = useState(true);
  const muteRow = t.excluded || t.isCardBill;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "12px 0", borderBottom: "1px solid var(--border)", opacity: muteRow ? 0.55 : 1 }}>
      <div style={{ minWidth: 0, flex: "1 1 220px" }}>
        <div style={{ fontSize: 14, fontWeight: 600, overflowWrap: "anywhere" }}>{t.merchant}{t.excluded && <span style={{ ...muted, marginLeft: 8 }}>excluded</span>}{t.isCardBill && <span style={{ ...muted, marginLeft: 8 }}>card bill · not a spend</span>}</div>
        <div style={{ ...muted, fontSize: 12, marginTop: 2 }}>{fmtDay(t.at)}{t.timeKnown ? ` · ${fmtTime(t.at)}` : ""} · {t.mode}{t.source !== "email" ? ` · ${t.source}` : ""}{t.note ? ` · ${t.note}` : ""}</div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
        {!t.isCardBill && (<>
          <span style={dot(color, 0)} />
          <label><span style={{ position: "absolute", left: -9999 }}>Category for {t.merchant}</span>
            <select style={{ ...input, width: 170, minHeight: 40, padding: "6px 8px", fontSize: 13, borderColor: t.category === UNCAT ? "var(--amber)" : "var(--border-strong)" }} value={t.category} disabled={busy}
              onChange={(e) => post({ action: "categorise", key: t.key, merchant: t.merchant, category: e.target.value, remember })}>
              {t.category === UNCAT && <option value={UNCAT}>Pick a category…</option>}
              {cats.map((c) => <option key={c} value={c}>{c}</option>)}
            </select></label>
          <label style={{ fontSize: 12, color: "var(--text-muted)", display: "flex", alignItems: "center", gap: 4, minHeight: 44 }}>
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> always
          </label>
        </>)}
        <div style={{ textAlign: "right", minWidth: 84 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: t.dir === "in" ? "var(--gain)" : undefined }}>{t.dir === "in" ? "+" : ""}{inr(t.amount)}</div>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            {!t.isCardBill && <button type="button" onClick={() => post({ action: "exclude", key: t.key, excluded: !t.excluded })} style={linkBtn}>{t.excluded ? "Include" : "Exclude"}</button>}
            {t.source !== "email" && <button type="button" onClick={() => post({ action: "deleteManual", key: t.key })} style={{ ...linkBtn, color: "var(--loss)" }}>Delete</button>}
          </div>
        </div>
      </div>
    </div>
  );
}
const linkBtn: React.CSSProperties = { background: "none", border: 0, color: "var(--gold)", cursor: "pointer", fontSize: 12, padding: "6px 0", minHeight: 30, fontFamily: "inherit" };

function AddManual({ cats, post, busy, done }: { cats: string[]; post: (b: any) => Promise<any>; busy: boolean; done: () => void }) {
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const [f, setF] = useState({ amount: "", merchant: "", category: cats[0] || "Others", date: today, mode: "Cash", note: "" });
  const set = (k: string, v: string) => setF({ ...f, [k]: v });
  return (
    <form style={{ ...raised, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12, alignItems: "end" }}
      onSubmit={async (e) => { e.preventDefault(); if (await post({ action: "addManual", ...f })) done(); }}>
      <Field label="Amount (₹)"><input style={input} inputMode="decimal" required value={f.amount} onChange={(e) => set("amount", e.target.value)} /></Field>
      <Field label="Where / what"><input style={input} value={f.merchant} onChange={(e) => set("merchant", e.target.value)} placeholder="Vegetable vendor" /></Field>
      <Field label="Category"><select style={input} value={f.category} onChange={(e) => set("category", e.target.value)}>{cats.map((c) => <option key={c}>{c}</option>)}</select></Field>
      <Field label="Date"><input style={input} type="date" max={today} value={f.date} onChange={(e) => set("date", e.target.value)} /></Field>
      <Field label="Paid by"><select style={input} value={f.mode} onChange={(e) => set("mode", e.target.value)}>{["Cash", "UPI (other bank)", "Card (other bank)", "Wallet"].map((m) => <option key={m}>{m}</option>)}</select></Field>
      <button type="submit" style={btnGold} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
    </form>
  );
}
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5, color: "var(--text-muted)" }}>{label}{children}</label>;
}

function RulesCard({ d, post, busy }: { d: any; post: (b: any) => Promise<any>; busy: boolean }) {
  const [p, setP] = useState("");
  const [c, setC] = useState(d.categories[0]?.name || "Others");
  return (
    <section style={card} aria-label="Merchant rules">
      <h2 style={h2}>Merchant rules</h2>
      <div style={{ ...muted, margin: "6px 0 12px" }}>Rules are saved when you tick "always". A "contains" rule catches every merchant name with that word (e.g. "hotel" → Food &amp; Dining).</div>
      <form style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 12 }} onSubmit={async (e) => { e.preventDefault(); if (p.trim() && await post({ action: "addRule", pattern: p, category: c, match: "contains" })) setP(""); }}>
        <label style={{ flex: "2 1 200px" }}><span style={{ position: "absolute", left: -9999 }}>Word in merchant name</span><input style={input} value={p} onChange={(e) => setP(e.target.value)} placeholder="Word in merchant name" /></label>
        <label style={{ flex: "1 1 160px" }}><span style={{ position: "absolute", left: -9999 }}>Category</span><select style={input} value={c} onChange={(e) => setC(e.target.value)}>{d.categories.map((x: any) => <option key={x.name}>{x.name}</option>)}</select></label>
        <button type="submit" style={btn} disabled={busy}>Add "contains" rule</button>
      </form>
      {d.rules.length === 0 && <div style={muted}>No rules yet.</div>}
      {d.rules.map((r: any) => (
        <div key={r.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "8px 0", borderTop: "1px solid var(--border)", fontSize: 13.5 }}>
          <span style={{ overflowWrap: "anywhere" }}><span style={{ color: "var(--text-muted)" }}>{r.match === "contains" ? "contains" : "is"}</span> “{r.pattern}” → <b>{r.category}</b></span>
          <button type="button" style={{ ...linkBtn, color: "var(--loss)", minHeight: 44 }} onClick={() => post({ action: "deleteRule", id: r.id })}>Remove</button>
        </div>
      ))}
    </section>
  );
}

/* ------------------------------------------------------------------ Budgets */
function Budgets({ d, post, busy }: { d: any; post: (b: any) => Promise<any>; busy: boolean }) {
  const [cats, setCats] = useState<any[]>(d.categories.map((c: any) => ({ ...c })));
  useEffect(() => setCats(d.categories.map((c: any) => ({ ...c }))), [d.categories]);
  const [newName, setNewName] = useState("");
  const total = cats.filter((c) => c.is_spend).reduce((s, c) => s + (Number(c.budget) || 0), 0);
  const avg3 = useMemo(() => {
    // Average of the last three months' trend bars, per category, as a hint.
    const m = new Map<string, number>();
    for (const t of d.trend.slice(-4, -1)) for (const s of t.segs) m.set(s.name, (m.get(s.name) || 0) + s.amount / 3);
    return m;
  }, [d.trend]);
  const upd = (i: number, k: string, v: any) => setCats(cats.map((c, j) => (j === i ? { ...c, [k]: v } : c)));
  return (
    <>
      <section style={card} aria-label="Budgets">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 8, marginBottom: 6 }}>
          <h2 style={h2}>Monthly budgets</h2>
          <span style={{ fontSize: 14 }}>Total <b>{inr(total)}</b> / month</span>
        </div>
        <div style={{ ...muted, marginBottom: 12 }}>"Counts as spend" off = shown under money flow (investments, transfers, EMIs), never in budgets or alerts.</div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", minWidth: 640, borderCollapse: "collapse", fontSize: 14 }}>
            <thead><tr style={{ color: "var(--text-muted)", fontSize: 12.5, textAlign: "left" }}><th style={th}>Colour</th><th style={th}>Category</th><th style={th}>Budget (₹)</th><th style={th}>Avg last 3 mo</th><th style={th}>Counts as spend</th><th style={th} /></tr></thead>
            <tbody>{cats.map((c, i) => (
              <tr key={c.id || c.name} style={{ borderTop: "1px solid var(--border)" }}>
                <td style={td}><input type="color" aria-label={`Colour for ${c.name}`} value={c.color} onChange={(e) => upd(i, "color", e.target.value)} style={{ width: 44, height: 36, border: 0, background: "none", cursor: "pointer" }} /></td>
                <td style={td}><input style={{ ...input, minWidth: 150 }} aria-label="Category name" value={c.name} onChange={(e) => upd(i, "name", e.target.value)} /></td>
                <td style={td}><input style={{ ...input, width: 120 }} aria-label={`Budget for ${c.name}`} inputMode="numeric" value={c.budget} disabled={!c.is_spend} onChange={(e) => upd(i, "budget", e.target.value.replace(/[^\d]/g, ""))} /></td>
                <td style={{ ...td, color: "var(--text-muted)" }}>{avg3.has(c.name) ? inr(avg3.get(c.name)!) : "—"}</td>
                <td style={td}><input type="checkbox" aria-label={`${c.name} counts as spend`} checked={c.is_spend} onChange={(e) => upd(i, "is_spend", e.target.checked)} style={{ width: 20, height: 20 }} /></td>
                <td style={td}>{c.id && !["Others"].includes(c.name) && <button type="button" style={{ ...linkBtn, color: "var(--loss)", minHeight: 44 }} onClick={() => confirm(`Delete ${c.name}? Its transactions move to Others.`) && post({ action: "deleteCategory", id: c.id })}>Delete</button>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 14 }}>
          <label style={{ flex: "1 1 200px" }}><span style={{ position: "absolute", left: -9999 }}>New category name</span><input style={input} placeholder="New category, e.g. Kids" value={newName} onChange={(e) => setNewName(e.target.value)} /></label>
          <button type="button" style={btn} onClick={() => { if (newName.trim()) { setCats([...cats, { name: newName.trim(), color: "#9bb8ff", budget: 0, is_spend: true, sort: 150 }]); setNewName(""); } }}>Add category</button>
          <button type="button" style={btnGold} disabled={busy} onClick={() => post({ action: "saveCategories", categories: cats.map((c, i) => ({ ...c, sort: (i + 1) * 10 })) })}>{busy ? "Saving…" : "Save budgets"}</button>
        </div>
      </section>
      <AxioImport d={d} post={post} busy={busy} />
    </>
  );
}

function AxioImport({ d, post, busy }: { d: any; post: (b: any) => Promise<any>; busy: boolean }) {
  const [csv, setCsv] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [before, setBefore] = useState<string>(d.firstEmailDate || "");
  const [preview, setPreview] = useState<any>(null);
  const [done, setDone] = useState<any>(null);
  return (
    <section style={card} aria-label="Import from Axio">
      <h2 style={h2}>Import history from Axio</h2>
      <div style={{ ...muted, fontSize: 13.5, margin: "6px 0 14px", lineHeight: 1.5 }}>
        In Axio: Profile → Export / Download transactions → CSV. Only rows before the date below are imported, so they don't double up with what the bank emails already have here. Importing twice is safe.
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "end" }}>
        <Field label="Axio CSV file"><input type="file" accept=".csv,text/csv" style={{ ...input, paddingTop: 10 }} onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; setName(f.name); setCsv(await f.text()); setPreview(null); setDone(null); }} /></Field>
        <Field label="Import rows dated before"><input type="date" style={input} value={before} onChange={(e) => setBefore(e.target.value)} /></Field>
        <button type="button" style={btn} disabled={!csv || busy} onClick={async () => { const j = await post({ action: "importAxio", csv, before, preview: true }); if (j) setPreview(j.preview); }}>Check file</button>
        <button type="button" style={btnGold} disabled={!preview || busy} onClick={async () => { const j = await post({ action: "importAxio", csv, before }); if (j) { setDone(j); setPreview(null); } }}>Import</button>
      </div>
      {preview && <div style={{ marginTop: 14, fontSize: 13.5 }}>
        <b>{name}</b>: {preview.count} rows to import · {preview.skippedAfter} on/after {before || "—"} skipped · {preview.bad} unreadable
        {preview.sample.map((r: any) => <div key={r.external_id} style={{ ...muted, marginTop: 4 }}>{fmtDay(r.txn_at)} · {r.merchant} · {r.direction === "credit" ? "+" : ""}{inr(r.amount)} · {r.category || "auto"}</div>)}
      </div>}
      {done && <div style={{ marginTop: 14, color: "var(--gain)", fontWeight: 600, fontSize: 14 }}>Imported {done.imported} rows from Axio.</div>}
    </section>
  );
}

/* ------------------------------------------------------------------- Alerts */
function Alerts({ d, post, busy, setErr }: { d: any; post: (b: any) => Promise<any>; busy: boolean; setErr: (s: string | null) => void }) {
  const [rules, setRules] = useState<any[]>(d.alerts.rules);
  const [emailOn, setEmailOn] = useState<boolean>(d.alerts.emailAlerts);
  const [saved, setSaved] = useState(false);
  const [testing, setTesting] = useState(false);
  const groups: [string, string, string][] = [
    ["budget", "Budget", "As soon as the bank email lands (8 AM–10 PM)"],
    ["unusual", "Unusual activity", "Catch mistakes and fraud early — these come any time"],
    ["reminders", "Reminders & summaries", "Sent between 8 AM and 10 PM"],
  ];
  const save = async (next = rules, email = emailOn) => {
    const j = await post({ action: "saveAlerts", emailAlerts: email, rules: Object.fromEntries(next.map((r) => [r.id, { on: r.on, value: r.value }])) });
    if (j) { setSaved(true); setTimeout(() => setSaved(false), 1500); }
  };
  const toggle = (id: string) => { const next = rules.map((r) => (r.id === id ? { ...r, on: !r.on } : r)); setRules(next); save(next); };
  const onCount = rules.filter((r) => r.on).length;
  const levelColor: Record<string, string> = { urgent: "var(--loss)", warn: "#e6c47f", info: "var(--c-stocks)" };

  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div style={muted}>Checked every 15 minutes, right after new bank emails sync · {onCount} of {rules.length} on{saved ? " · saved" : ""}</div>
        <button type="button" style={btnGold} disabled={testing} onClick={async () => {
          setTesting(true);
          const r = await fetch("/api/spends/alerts", { method: "POST" });
          const j = await r.json().catch(() => ({}));
          setTesting(false);
          if (!r.ok) setErr(j.error || "Test failed"); else setErr(null);
        }}>{testing ? "Sending…" : "Send test alert"}</button>
      </div>

      <section aria-label="Channels" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 14 }}>
        <div style={{ ...card, padding: "16px 18px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <div><div style={{ fontSize: 15, fontWeight: 600 }}>Telegram</div><div style={{ ...muted, marginTop: 4 }}>Same bot as your other dashboard alerts</div></div>
          {d.alerts.telegram ? <span style={chip("var(--gain)", "var(--gain-soft)")}>Connected</span> : <a href="/settings" style={chip("var(--amber)", "var(--amber-soft)")}>Set up</a>}
        </div>
        <div style={{ ...card, padding: "16px 18px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <div><div style={{ fontSize: 15, fontWeight: 600 }}>Email</div><div style={{ ...muted, marginTop: 4 }}>Sent from your own Gmail by the sync script</div></div>
          <Switch on={emailOn} label="Email alerts" onClick={() => { setEmailOn(!emailOn); save(rules, !emailOn); }} />
        </div>
      </section>

      <div style={row}>
        <div style={{ flex: "999 1 520px", minWidth: 0, display: "flex", flexDirection: "column", gap: 22 }}>
          {groups.map(([g, title, sub]) => (
            <section key={g} style={{ ...card, padding: "8px 22px 10px" }}>
              <h2 style={{ ...h2, margin: "14px 0 4px" }}>{title}</h2>
              <div style={{ ...muted, marginBottom: 6 }}>{sub}</div>
              {rules.filter((r) => r.group === g).map((r) => (
                <div key={r.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 14, padding: "14px 0", borderTop: "1px solid var(--border)" }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 14.5, fontWeight: 600 }}>{r.name}</div>
                    <div style={{ ...muted, marginTop: 3, lineHeight: 1.4 }}>{r.desc}</div>
                    {r.value != null && (
                      <label style={{ display: "inline-flex", alignItems: "center", gap: 6, marginTop: 8, fontSize: 12.5, color: "var(--text-muted)" }}>
                        <input style={{ ...input, width: 90, minHeight: 36, padding: "4px 8px" }} inputMode="decimal" aria-label={`${r.name} value`} value={r.value}
                          onChange={(e) => setRules(rules.map((x) => (x.id === r.id ? { ...x, value: e.target.value.replace(/[^\d.]/g, "") } : x)))}
                          onBlur={() => save()} />
                        {r.unit}
                      </label>
                    )}
                  </div>
                  <Switch on={r.on} label={r.name} onClick={() => toggle(r.id)} disabled={busy} />
                </div>
              ))}
            </section>
          ))}
        </div>

        <section aria-label="Recent alerts" style={{ ...card, flex: "1 1 340px", display: "flex", flexDirection: "column" }}>
          <h2 style={{ ...h2, marginBottom: 6 }}>Recent alerts</h2>
          {d.alerts.log.length === 0 && <div style={muted}>None sent yet.</div>}
          {d.alerts.log.map((l: any) => (
            <div key={l.dedupe_key} style={{ display: "flex", gap: 12, padding: "11px 0", borderBottom: "1px solid var(--border)" }}>
              <span style={{ ...dot(levelColor[l.level] || "var(--c-stocks)", 0), marginTop: 5 }} />
              <div style={{ minWidth: 0 }}><div style={{ fontSize: 13.5, fontWeight: 600 }}>{l.title}</div><div style={{ ...muted, fontSize: 12, marginTop: 2 }}>{fmtDay(l.sent_at)} {fmtTime(l.sent_at)} · {l.body}</div></div>
            </div>
          ))}
        </section>
      </div>
    </>
  );
}
function Switch({ on, label, onClick, disabled }: { on: boolean; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={onClick} disabled={disabled}
      style={{ flexShrink: 0, width: 52, height: 30, borderRadius: 30, border: 0, padding: 3, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: on ? "flex-end" : "flex-start", background: on ? "var(--gold)" : "var(--border-strong)" }}>
      <span style={{ width: 24, height: 24, borderRadius: "50%", background: on ? "var(--gold-ink)" : "var(--text-muted)" }} />
    </button>
  );
}
