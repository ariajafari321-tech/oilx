import React, { useEffect, useMemo, useRef, useState } from "react";
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Empty, Panel } from "./Shell.jsx";
import { ago, cents, cents1, isoSec, market, money, settles, signed } from "../lib.js";

// chart colours are the same roles as the rest of the page, read from the theme
const C = { data: "rgb(var(--data))", up: "rgb(var(--up))", down: "rgb(var(--down))", line: "rgb(var(--line))",
  faint: "rgb(var(--faint))", muted: "rgb(var(--muted))", ink: "rgb(var(--ink))", ground: "rgb(var(--ground))", attn: "rgb(var(--attn))" };
const AXIS = { fill: C.faint, fontSize: 12, fontFamily: '"Archivo Variable", system-ui, sans-serif' };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso) => { const [, m, d] = String(iso).split("-"); return MONTHS[+m - 1] + " " + +d; };
const monthYear = (iso) => { const [y, m] = String(iso).split("-"); return MONTHS[+m - 1] + " " + y; };

function Tip({ active, payload, fmt, title }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-md border border-line bg-surface px-3 py-1.5 shadow-lg">
      <div className="text-[12px] text-muted">{title(p)}</div>
      <div className="text-[14px] font-medium text-ink">{fmt(p.value)}</div>
    </div>
  );
}

function Series({ data, color = C.data, id, fmt, title, height = 240, yWidth = 52, refY, refLabel, xFmt, baseline }) {
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 0, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.16} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={C.line} strokeOpacity={0.55} vertical={false} />
          {/* the x labels sit clear of the plot and stop short of the price column, so the
              last date can never run into the lowest price */}
          <XAxis dataKey="t" tick={AXIS} tickLine={false} axisLine={false} minTickGap={56} tickFormatter={xFmt}
            tickMargin={10} height={34} padding={{ left: 4, right: 12 }} />
          <YAxis orientation="right" width={yWidth} tick={AXIS} tickLine={false} axisLine={false} domain={["auto", "auto"]} tickFormatter={fmt}
            tickMargin={6} padding={{ top: 6, bottom: 6 }} />
          <Tooltip content={<Tip fmt={fmt} title={title} />} cursor={{ stroke: C.faint, strokeDasharray: "3 4" }} />
          {baseline != null && <ReferenceLine y={baseline} stroke={C.faint} strokeDasharray="2 4" />}
          {refY != null && <ReferenceLine y={refY} stroke={C.attn} strokeDasharray="3 4"
            label={{ value: refLabel, position: "insideTopLeft", fill: C.muted, fontSize: 12 }} ifOverflow="extendDomain" />}
          <Area type="monotone" dataKey="value" stroke={color} strokeWidth={1.75} fill={`url(#${id})`} dot={false}
            activeDot={{ r: 3.5, fill: color, stroke: C.ground, strokeWidth: 2 }} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

const Headline = ({ value, children }) => (
  <div className="mb-3 flex flex-wrap items-baseline gap-x-4 gap-y-1">
    <span className="fig text-[30px] leading-none">{value}</span>
    {children}
  </div>
);

/* ---------- WTI front-month ---------- */
const RANGES = [["3M", 63], ["6M", 126], ["1Y", 9999]];
export function PriceChart({ S, className }) {
  const [range, setRange] = useState("6M");
  const all = S.price_series || [];
  const n = RANGES.find((r) => r[0] === range)[1];
  const data = useMemo(() => all.slice(-n).map((p) => ({ t: p.time, value: p.value })), [all, n]);
  const close = all.length ? all[all.length - 1].value : null, first = data.length ? data[0].value : null;
  const stale = S.raw_asof && (Date.now() - Date.parse(S.raw_asof)) / 864e5 > 5;
  const last = S.cl_live ?? close;   // the freshest price the bot has seen
  const chg = last != null && first ? (last / first - 1) * 100 : null;
  return (
    <Panel className={className} title="WTI crude, front-month futures"
      aside={<div className="seg" role="tablist" aria-label="Chart range">{RANGES.map(([r]) => (
        <button key={r} type="button" role="tab" aria-selected={range === r} onClick={() => setRange(r)}>{r}</button>))}</div>}>
      <Headline value={last == null ? "–" : "$" + last.toFixed(2)}>
        {chg != null && <span className={"text-[14px] font-medium " + (chg >= 0 ? "text-up" : "text-down")}>{signed(chg, 1)}% over {range}</span>}
        <span className="text-[13.5px] text-muted">{S.cl_live ? "price at the last cycle" : "last daily close"}</span>
      </Headline>
      {data.length > 1
        ? <Series data={data} id="g-wti" height={400} fmt={(v) => "$" + Number(v).toFixed(0)} title={(p) => day(p.t)} xFmt={day}
            refY={stale && S.cl_live ? S.cl_live : null} refLabel={S.cl_live ? "last cycle $" + S.cl_live.toFixed(2) : ""} />
        : <Empty h={400}>The price history appears after the first data refresh.</Empty>}
      {stale && <p className="mt-2 text-[13.5px] text-attn">The daily history stops at {day(S.raw_asof)} (close ${close.toFixed(2)}). The dashed line is the price the last cycle saw.</p>}
    </Panel>
  );
}

/* ---------- 3-2-1 crack spread ---------- */
export function CrackPanel({ S, className }) {
  const all = S.crack_series || [];
  const data = useMemo(() => all.map((p) => ({ t: p.time, value: p.value })), [all]);
  if (data.length < 2) return <Panel className={className} title="Refining margin"><Empty h={200}>Appears after the first data refresh.</Empty></Panel>;
  const vals = data.map((d) => d.value), last = vals[vals.length - 1], lo = Math.min(...vals), hi = Math.max(...vals);
  const rank = Math.round((vals.filter((v) => v <= last).length / vals.length) * 100);
  return (
    <Panel className={className} title="Refining margin">
      <Headline value={"$" + last.toFixed(2)}>
        <span className="text-[13.5px] text-muted">a barrel, higher than {rank}% of the past year (range ${lo.toFixed(0)} to ${hi.toFixed(0)})</span>
      </Headline>
      <Series data={data} id="g-crack" height={170} yWidth={44} fmt={(v) => "$" + Number(v).toFixed(0)} title={(p) => day(p.t)} xFmt={day} />
      <p className="note mt-3 max-w-[62ch]">What a refinery earns turning three barrels of crude into two of gasoline and one of diesel (the 3-2-1 crack spread). Fat margins pull more crude through the system.</p>
    </Panel>
  );
}

/* ---------- practice account ---------- */
export function EquityCurve({ S, className }) {
  const data = useMemo(() => {
    const seen = new Set(), out = [];
    for (const r of S.balance_history || []) {
      const t = Date.parse(r.ts);
      if (!t || seen.has(t) || r.balance == null) continue;
      seen.add(t); out.push({ t, value: Number(r.balance) });
    }
    return out.sort((a, b) => a.t - b.t);
  }, [S.balance_history]);
  const stamp = (t) => { const d = new Date(t); return MONTHS[d.getMonth()] + " " + d.getDate(); };
  if (data.length < 2) return <Panel className={className} title="Practice account"><Empty h={200}>The curve builds as the bot records its balance each cycle.</Empty></Panel>;
  const last = data[data.length - 1].value, first = data[0].value, d = last - first;
  return (
    <Panel className={className} title="Practice account">
      <Headline value={"$" + last.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}>
        <span className={"text-[14px] font-medium " + (d > 0 ? "text-up" : d < 0 ? "text-down" : "text-muted")}>{signed(d)} since {stamp(data[0].t)}</span>
      </Headline>
      <Series data={data} id="g-eq" height={170} yWidth={58} baseline={first} fmt={(v) => "$" + Math.round(v).toLocaleString("en-US")}
        title={(p) => new Date(p.t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric" })} xFmt={stamp} />
      <p className="note mt-3 max-w-[62ch]">Cash on the Kalshi practice exchange, recorded every cycle. The dashed line is where it started. It is play money: the fills prove the plumbing, and the paper record in Market making is the real test.</p>
    </Panel>
  );
}

/* ---------- the long-run backtest ---------- */
export function BacktestCurve({ S, className }) {
  const bt = S.backtest;
  const data = useMemo(() => (bt?.nav || []).map((p) => ({ t: p.time, value: p.value })), [bt]);
  if (!bt || data.length < 2) return <Panel className={className} title="The five signals, tested back to 2007"><Empty h={260}>The record appears after the first daily run of the backtest.</Empty></Panel>;
  const full = bt.summary.find((s) => s.period === "full") || bt.summary[0], h = bt.honesty || {};
  const rest = bt.summary.filter((s) => s.period !== "full");
  return (
    <Panel className={className} title={"The five signals, tested back to " + String(bt.start).slice(0, 4)}
      aside={<span className="text-[13px] text-faint">data to {bt.asof}</span>}>
      <dl className="mb-4 grid grid-cols-2 gap-x-8 gap-y-3 sm:grid-cols-4">
        {[["Sharpe ratio", full.sharpe.toFixed(2), "plus or minus " + full.sharpe_se.toFixed(2)],
          ["Return a year", (full.ann_return * 100).toFixed(1) + "%", "at " + (full.ann_vol * 100).toFixed(1) + "% volatility"],
          ["Worst drawdown", (full.max_drawdown * 100).toFixed(1) + "%", "peak to trough"],
          ["Against luck", Math.round((h.pct_of_null_below || 0) * 100) + "%", "of scrambled histories beaten"]].map(([l, v, s]) => (
          <div key={l}><dt className="text-[13px] text-muted">{l}</dt><dd className="fig text-[24px] leading-tight">{v}</dd><dd className="text-[12.5px] text-faint">{s}</dd></div>))}
      </dl>
      <Series data={data} id="g-bt" height={250} yWidth={46} baseline={1} fmt={(v) => "$" + Number(v).toFixed(2)} title={(p) => monthYear(p.t)} xFmt={(t) => String(t).slice(0, 4)} />
      <p className="note mt-3 max-w-[78ch]">
        Growth of $1 after trading costs, with positions sized to 10% volatility and cut by the kill switch.
        Returns are those of a fund that holds and rolls the futures, so the cost of rolling is in the number.
        Simply holding crude over the same years earned a Sharpe of {Number(h.buy_hold_sharpe).toFixed(2)}; the mirror-image book, {Number(h.inverted_book_sharpe).toFixed(2)}.
        {rest.length > 0 && <> By period: {rest.map((s, i) => <span key={s.period}>{i ? ", " : ""}{s.period} {s.sharpe.toFixed(2)}</span>)}.</>}
      </p>
    </Panel>
  );
}

/* ---------- the market's curve and the bot's quotes on it ---------- */
function useWidth() {
  const ref = useRef(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export function StripChart({ S, className }) {
  const sv = S.strip;
  const [ref, W] = useWidth();
  const [hover, setHover] = useState(null);
  const rows = useMemo(() => (sv?.rows || []).filter((r) => r.ask < 1 || r.bid > 0), [sv]);
  const H = 300, m = { l: 40, r: 30, t: 14, b: 28 };
  const ok = rows.length >= 3;
  const k0 = ok ? rows[0].k : 0, k1 = ok ? rows[rows.length - 1].k : 1;
  const x = (k) => m.l + ((k - k0) / (k1 - k0 || 1)) * (W - m.l - m.r), y = (p) => m.t + (1 - p) * (H - m.t - m.b);
  const hasFit = ok && rows.some((r) => r.fit != null);
  const curve = (key) => rows.filter((r) => r[key] != null).map((r, i) => (i ? "L" : "M") + x(r.k).toFixed(1) + " " + y(r[key]).toFixed(1)).join("");
  // the bot's own quotes on this strip: YES bids sit under the curve, NO bids above it
  const mine = useMemo(() => {
    const out = [];
    for (const q of S.maker_quotes || []) {
      const mt = /^KXWTI-.*-T([\d.]+)$/.exec(q.ticker || "");
      if (mt && sv && q.close_time === sv.close_time) out.push({ k: Number(mt[1]), p: q.side === "yes" ? q.price : 1 - q.price, side: q.side, price: q.price });
    }
    return out;
  }, [S.maker_quotes, sv]);
  const step = Math.max(1, Math.ceil(rows.length / Math.max(1, W / 72)));
  const onMove = (e) => {
    const bx = e.currentTarget.getBoundingClientRect(), px = e.clientX - bx.left;
    let best = rows[0];
    for (const r of rows) if (Math.abs(x(r.k) - px) < Math.abs(x(best.k) - px)) best = r;
    setHover({ r: best, y: e.clientY - bx.top });
  };
  const hr = hover?.r;
  return (
    <Panel className={className} title="The nearest WTI strip, strike by strike"
      aside={ok && <span className="text-[13px] text-faint">settles in {settles(sv.t_hours)}</span>}>
      <ul className="mb-2 flex flex-wrap gap-x-5 gap-y-1 text-[13.5px] text-muted">
        <li className="inline-flex items-center gap-2"><i className="h-3 w-[3px] rounded bg-faint" />Market, bid to ask</li>
        {hasFit && <li className="inline-flex items-center gap-2"><i className="h-0.5 w-4 rounded bg-data" />The market's own curve, smoothed</li>}
        <li className="inline-flex items-center gap-2"><i className="h-0 w-4 border-t border-dashed border-faint" />Flat-volatility model</li>
        {mine.length > 0 && <li className="inline-flex items-center gap-2"><i className="h-2.5 w-2.5 rotate-45 bg-ink" />The bot's quotes</li>}
      </ul>
      <div ref={ref} className="relative" style={{ height: H }}>
        {!ok ? <Empty h={H}>Fills in after the next cycle reads a full strip of WTI markets.</Empty> : W > 0 && (
          <svg width={W} height={H} role="img" aria-label="Chance WTI settles above each strike: market prices, the smoothed market curve and the model" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
            {[0, 0.25, 0.5, 0.75, 1].map((p) => (
              <g key={p}><line x1={m.l} x2={W - m.r} y1={y(p)} y2={y(p)} stroke={C.line} strokeOpacity=".55" />
                <text x={m.l - 8} y={y(p) + 4} textAnchor="end" style={AXIS}>{p * 100}%</text></g>))}
            {rows.map((r, i) => i % step === 0 && <text key={r.k} x={x(r.k)} y={H - 6} textAnchor="middle" style={AXIS}>${r.k.toFixed(r.k % 1 ? 2 : 0)}</text>)}
            {sv.fwd >= k0 && sv.fwd <= k1 && (<g>
              <line x1={x(sv.fwd)} x2={x(sv.fwd)} y1={m.t} y2={H - m.b} stroke={C.faint} strokeDasharray="3 4" />
              <text x={x(sv.fwd) + 6} y={m.t + 11} style={{ ...AXIS, fill: C.muted }}>WTI ${sv.fwd.toFixed(2)}</text></g>)}
            <path d={curve("fair")} fill="none" stroke={C.faint} strokeWidth="1.25" strokeDasharray="4 4" />
            {rows.map((r) => <line key={"b" + r.k} x1={x(r.k)} x2={x(r.k)} y1={y(r.bid)} y2={y(r.ask)} stroke={C.faint} strokeWidth="3" strokeLinecap="round" />)}
            {hasFit && <path d={curve("fit")} fill="none" stroke={C.data} strokeWidth="2" strokeLinejoin="round" />}
            {mine.map((q) => <rect key={q.k + q.side} x={x(q.k) - 4.5} y={y(q.p) - 4.5} width="9" height="9" transform={`rotate(45 ${x(q.k)} ${y(q.p)})`} fill={C.ink} stroke={C.ground} strokeWidth="1.5" />)}
            {hr && <line x1={x(hr.k)} x2={x(hr.k)} y1={m.t} y2={H - m.b} stroke={C.muted} strokeOpacity=".6" />}
          </svg>)}
        {ok && hr && (
          <div className="pointer-events-none absolute z-10 whitespace-nowrap rounded-md border border-line bg-surface px-3 py-2 text-[13px] leading-relaxed shadow-lg"
            style={{ left: x(hr.k) + 14 + 210 > W ? undefined : x(hr.k) + 14, right: x(hr.k) + 14 + 210 > W ? W - x(hr.k) + 14 : undefined, top: Math.max(4, Math.min(H - 120, hover.y - 30)) }}>
            <div className="font-medium text-ink">WTI above ${hr.k.toFixed(2)}</div>
            <div className="text-muted">market {cents(hr.bid)} bid, {cents(hr.ask)} ask</div>
            {hr.fit != null && <div className="text-data">smoothed curve {(hr.fit * 100).toFixed(1)}¢</div>}
            <div className="text-muted">flat-vol model {(hr.fair * 100).toFixed(1)}¢</div>
          </div>)}
      </div>
      {ok && <p className="note mt-3 max-w-[78ch]">
        Each strike is a contract paying $1 if WTI settles above it, so its price is the market's chance of that.
        {hasFit ? <> The bot quotes around the smoothed curve drawn through those prices{sv.fit_sigma ? <>, which implies {Math.round(sv.fit_sigma * 100)}% volatility for this expiry against the {Math.round(sv.sigma * 100)}% index the old model borrowed</> : null}. A bid under the curve buys yes; one above it buys no.</>
          : <> This strip has too few quoted strikes to smooth, so the flat-volatility model stands in.</>}
      </p>}
    </Panel>
  );
}

/* ---------- micro sparkline ---------- */
export function Spark({ values, w = 72, h = 22 }) {
  if (!values || values.length < 2) return <svg width={w} height={h} aria-hidden="true"><line x1="2" x2={w - 2} y1={h / 2} y2={h / 2} stroke={C.line} strokeDasharray="2 3" /></svg>;
  const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1;
  const pts = values.map((v, i) => [2 + (i / (values.length - 1)) * (w - 4), 2 + (1 - (v - lo) / span) * (h - 4)]);
  return (
    <svg width={w} height={h} aria-hidden="true">
      <path d={pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join("")} fill="none" stroke={C.data} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r="2" fill={C.data} />
    </svg>
  );
}

/* ---------- the simulated book: paper trades on real prices ---------- */
const DIRW = { 1: "gains if oil rises", "-1": "gains if oil falls", 0: "neutral" };
export function PaperBook({ S, className }) {
  const P = S.paper, b = P?.book;
  if (!b) return <Panel className={className} title="The simulated book"><p className="note">Starts at the first cycle after the paper book is switched on: $1,000 of pretend cash, trading against the real exchange's prices.</p></Panel>;
  const data = (P.equity || []).map((r) => ({ t: Date.parse(r.ts), value: Number(r.equity) })).filter((d) => d.t);
  const clock = (t) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const pos = b.positions || [], rest = b.resting || [], trades = (P.trades || []).slice().reverse();
  const unreal = pos.reduce((a, p) => a + p.count * ((p.mark ?? p.cost) - p.cost), 0);
  const th = "th", tdr = "td whitespace-nowrap pl-3 text-right";
  return (
    <Panel className={className} title="The simulated book" aside={<span className="text-[13px] text-faint">real exchange prices, no order sent anywhere</span>}>
      <div className="grid gap-x-10 gap-y-6 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <Headline value={money(b.equity)}>
            <span className={"text-[14px] font-medium " + (b.pnl > 0 ? "text-up" : b.pnl < 0 ? "text-down" : "text-muted")}>{signed(b.pnl || 0)} on ${Math.round(b.start).toLocaleString()}</span>
          </Headline>
          {data.length > 1
            ? <Series data={data} id="g-paper" height={200} yWidth={64} baseline={b.start} fmt={(v) => "$" + Number(v).toLocaleString("en-US", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })} title={(p) => clock(p.t)} xFmt={clock} />
            : <Empty h={190}>The equity line starts with the second cycle.</Empty>}
          <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2 text-[14px]">
            {[["Cash", money(b.cash)], ["Open positions, unrealized", signed(unreal)], ["Settled so far", signed(b.realized || 0)], ["Fills", String(b.fills || 0)], ["Cycles run", String(b.cycles || 0)], ["Started", b.since ? ago(isoSec(b.since)) : "–"]].map(([l, v]) => (
              <div key={l} className="flex items-baseline justify-between gap-3 border-b border-line/60 pb-1.5"><dt className="text-muted">{l}</dt><dd className="font-medium text-ink">{v}</dd></div>))}
          </dl>
        </div>
        <div className="min-w-0 lg:col-span-7">
          <h3 className="mb-2 text-[14.5px] font-semibold">Bids resting now{b.blackout ? " (pulled for the inventory report)" : ""}</h3>
          {rest.length ? (
            <div className="overflow-x-auto"><table className="w-full border-collapse text-[14px]">
              <caption className="sr-only">Paper bids currently resting</caption>
              <thead><tr><th scope="col" className={th}>Market</th><th scope="col" className={th}>Side</th><th scope="col" className={th + " pl-3 !text-right"}>Bid</th><th scope="col" className={th + " pl-3 !text-right"}>Fair</th><th scope="col" className={th + " hidden pl-3 !text-right sm:table-cell"}>Market now</th><th scope="col" className={th + " hidden pl-5 md:table-cell"}>If filled</th></tr></thead>
              <tbody>{rest.map((q) => { const mk = market(q.ticker); return (
                <tr key={q.ticker + q.side}>
                  <td className="td pr-3 text-ink">{mk.u} {mk.text}<span className="ml-2 whitespace-nowrap text-[12.5px] text-faint">{mk.date}</span></td>
                  <td className="td whitespace-nowrap pr-3 text-muted">{q.count} {q.side}</td>
                  <td className={tdr + " font-medium text-data"}>{cents(q.price)}</td>
                  <td className={tdr + " text-muted"}>{cents1(q.fair)}</td>
                  <td className={tdr + " hidden text-muted sm:table-cell"}>{cents(q.book_bid)} / {cents(q.book_ask)}</td>
                  <td className="td hidden pl-5 text-muted md:table-cell">{DIRW[q.dir] ?? "–"}</td>
                </tr>); })}</tbody>
            </table></div>
          ) : <p className="note">{b.blackout ? "No bids rest through a scheduled report." : "No bids chosen this cycle."}</p>}

          <h3 className="mb-2 mt-6 text-[14.5px] font-semibold">Positions held</h3>
          {pos.length ? (
            <div className="overflow-x-auto"><table className="w-full border-collapse text-[14px]">
              <caption className="sr-only">Paper positions with what was paid and the current value</caption>
              <thead><tr><th scope="col" className={th}>Market</th><th scope="col" className={th}>Side</th><th scope="col" className={th + " pl-3 !text-right"}>Paid</th><th scope="col" className={th + " pl-3 !text-right"}>Worth now</th><th scope="col" className={th + " pl-3 !text-right"}>Gain</th></tr></thead>
              <tbody>{pos.map((p) => { const mk = market(p.ticker), g = p.count * ((p.mark ?? p.cost) - p.cost); return (
                <tr key={p.ticker + p.side}>
                  <td className="td pr-3 text-ink">{mk.u} {mk.text}<span className="ml-2 whitespace-nowrap text-[12.5px] text-faint">{mk.date}</span></td>
                  <td className="td whitespace-nowrap pr-3 text-muted">{p.count} {p.side}</td>
                  <td className={tdr + " text-muted"}>{cents1(p.cost)}</td>
                  <td className={tdr + " text-ink"}>{cents1(p.mark ?? p.cost)}</td>
                  <td className={tdr + " font-medium " + (g > 0.005 ? "text-up" : g < -0.005 ? "text-down" : "text-muted")}>{signed(g)}</td>
                </tr>); })}</tbody>
            </table></div>
          ) : <p className="note">Nothing held yet. A bid fills when the real market's ask comes down to it.</p>}

          {trades.length > 0 && (<>
            <h3 className="mb-2 mt-6 text-[14.5px] font-semibold">Paper trades, newest first</h3>
            <ul className="max-h-[220px] space-y-1.5 overflow-auto text-[14px]">
              {trades.slice(0, 30).map((t, i) => { const mk = market(t.ticker); return (
                <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-line/60 pb-1.5">
                  <span><span className="font-medium text-ink">{t.kind === "settled" ? "Settled" : t.kind === "maker fill" ? "Bid filled" : "Bought"}</span>{" "}
                    <span className="text-muted">{t.count} {t.side}, {mk.u} {mk.text} {mk.date}, {t.kind === "settled" ? "paid $" + t.price.toFixed(0) + " each" : "at " + cents(t.price)}</span>
                    {t.pnl != null && <span className={"ml-2 font-medium " + (t.pnl > 0 ? "text-up" : "text-down")}>{signed(t.pnl)}</span>}</span>
                  <span className="text-[12.5px] text-faint">{ago(isoSec(t.ts))}</span>
                </li>); })}
            </ul></>)}
        </div>
      </div>
      <p className="note mt-4 max-w-[86ch]">
        $1,000 of pretend cash trading the bot's own quotes and signals against the real Kalshi book. A bid only counts as filled when the real market's ask has come down to it while the quote was still alive, and makers pay no fee.
        Fills are checked once a cycle, so anything that happens and reverses inside a cycle is missed.
      </p>
    </Panel>
  );
}
