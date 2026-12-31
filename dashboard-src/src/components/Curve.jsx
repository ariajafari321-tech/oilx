import React, { useEffect, useMemo, useRef, useState } from "react";
import { Empty, Panel } from "./Shell.jsx";
import { useWidth } from "./Charts.jsx";
import { settles } from "../lib.js";
import { price } from "../board.js";
import { gaps, oneSdStrike, probAbove, sigmaFor, spring } from "../pricing.js";

// The whole ladder of "WTI settles above K" contracts comes from two numbers: where the
// price is headed and how far it could move. Drag either and the curve bends like a wire;
// wherever it leaves the market's own bid and ask, that is a trade.

const C = { ink: "rgb(var(--ink))", ground: "rgb(var(--ground))", surface: "rgb(var(--surface))", data: "rgb(var(--data))", faint: "rgb(var(--faint))", muted: "rgb(var(--muted))", line: "rgb(var(--line))", attn: "rgb(var(--attn))" };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const stillMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const pc = (p) => Math.round(p * 100) + "¢";

export function Curve({ S, className }) {
  const sv = S.strip, hours = sv?.t_hours ?? 24;
  const rows = useMemo(() => (sv?.rows || []).filter((r) => Number.isFinite(r.bid) && Number.isFinite(r.ask)).map((r) => ({ ...r, mid: (r.bid + r.ask) / 2 })).filter((r) => r.mid > 0.012 && r.mid < 0.988), [sv]);
  const bot = { F: sv?.fwd ?? 80, s: sv?.sigma ?? 0.35 }, mkt = { F: sv?.implied_fwd ?? bot.F, s: sv?.fit_sigma ?? bot.s };
  const [ref, W] = useWidth();
  const [target, setTarget] = useState(bot);          // where the handles are
  const shown = useRef({ F: bot.F, s: bot.s, vF: 0, vs: 0 });   // where the wire has got to
  const [, setFrame] = useState(0);
  const [drag, setDrag] = useState(null);
  const [hover, setHover] = useState(null);
  const raf = useRef(0), last = useRef(0), live = useRef(target);
  live.current = target;

  const wake = () => {
    if (stillMotion()) { shown.current = { F: live.current.F, s: live.current.s, vF: 0, vs: 0 }; setFrame((n) => n + 1); return; }
    if (raf.current) return;
    last.current = performance.now();
    const tick = (now) => {
      const dt = clamp((now - last.current) / 1000, 1 / 240, 1 / 30); last.current = now;
      const d = shown.current, t = live.current;
      for (let k = 0; k < 2; k++) { [d.F, d.vF] = spring(d.F, d.vF, t.F, dt / 2); [d.s, d.vs] = spring(d.s, d.vs, t.s, dt / 2); }
      setFrame((n) => n + 1);
      const busy = Math.abs(d.F - t.F) > 0.002 || Math.abs(d.vF) > 0.01 || Math.abs(d.s - t.s) > 0.0005 || Math.abs(d.vs) > 0.003;
      raf.current = busy ? requestAnimationFrame(tick) : 0;
    };
    raf.current = requestAnimationFrame(tick);
  };
  useEffect(() => { wake(); }, [target]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const title = "Price it yourself";
  if (rows.length < 4) return <Panel className={className} title={title}><Empty h={220}>Appears when the next cycle reads a full ladder of WTI markets.</Empty></Panel>;

  const k0 = rows[0].k - 0.75, k1 = rows[rows.length - 1].k + 0.75;
  const H = W && W < 520 ? 280 : 340, m = { l: 46, r: 18, t: 18, b: 34 };
  const X = (k) => m.l + ((k - k0) / (k1 - k0)) * (W - m.l - m.r), Y = (p) => m.t + (1 - p) * (H - m.t - m.b);
  const kAt = (e) => { const b = ref.current.getBoundingClientRect(); return k0 + ((e.clientX - b.left - m.l) / (W - m.l - m.r)) * (k1 - k0); };
  const d = shown.current, sShown = clamp(d.s, 0.03, 2.5);
  const path = Array.from({ length: 81 }, (_, i) => { const k = k0 + ((k1 - k0) * i) / 80; return (i ? "L" : "M") + X(k).toFixed(1) + " " + Y(probAbove(d.F, k, sShown, hours)).toFixed(1); }).join(" ");
  const hF = X(target.F), hS = X(clamp(oneSdStrike(target.F, target.s, hours), k0, k1));
  const gs = gaps(rows, target.F, target.s, hours), top = gs[0], n = gs.filter((g) => g.gap > 0.005).length;
  const set = (F, s) => setTarget({ F: clamp(F, k0 + 0.4, k1 - 0.4), s: clamp(s, 0.05, 2) });
  const onMove = (e) => {
    if (drag === "F") set(kAt(e), target.s);
    else if (drag === "s") set(target.F, sigmaFor(target.F, kAt(e), hours));
    else { const k = kAt(e); let best = null; for (const r of rows) if (!best || Math.abs(r.k - k) < Math.abs(best.k - k)) best = r; setHover(best && Math.abs(X(best.k) - X(k)) < 26 ? best : null); }
  };
  const grab = (which) => (e) => { e.preventDefault(); e.stopPropagation(); ref.current.setPointerCapture?.(e.pointerId); setDrag(which); setHover(null); };
  const key = (which) => (e) => {
    const step = (e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0) * (e.shiftKey ? 5 : 1);
    if (!step) return;
    e.preventDefault();
    if (which === "F") set(target.F + step * 0.1, target.s); else set(target.F, target.s + step * 0.01);
  };
  const same = (a) => Math.abs(a.F - target.F) < 0.005 && Math.abs(a.s - target.s) < 0.0005;
  const hv = hover && gs.find((g) => g.k === hover.k);
  return (
    <Panel className={className} title={title} aside={
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn" disabled={same(mkt)} onClick={() => setTarget(mkt)}>Match the market</button>
        <button type="button" className="btn" disabled={same(bot)} onClick={() => setTarget(bot)}>The bot's inputs</button>
      </div>}>
      <p className="note max-w-[72ch]">Each contract pays $1 if WTI settles above its strike in {settles(hours)}. Drag the solid handle to say where the price is headed and the hollow one to say how far it could move.</p>
      <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-[auto_auto_1fr] sm:gap-x-12">
        <div><dt className="stat-l">Headed for</dt><dd className="stat-v">${target.F.toFixed(2)}</dd></div>
        <div><dt className="stat-l">Volatility</dt><dd className="stat-v">{Math.round(target.s * 100)}%</dd></div>
        <div className="col-span-2 sm:col-span-1" aria-live="polite"><dt className="stat-l">{n ? n + " of " + gs.length + " strikes disagree with the market" : "Against the market"}</dt>
          <dd className="mt-1.5 text-[15.5px] leading-snug text-ink">{top && top.gap > 0.005
            ? <>Biggest gap: above {price(top.k)}. You say {pc(top.yours)}, the market {top.side === "yes" ? "asks " + pc(top.ask) + ", so you would buy." : "bids " + pc(top.bid) + ", so you would sell."}</>
            : "You agree everywhere, to within its bid and ask. No trade."}</dd></div>
      </dl>
      <div ref={ref} className="stage mt-5 select-none" style={{ height: H, touchAction: "none" }}
        onPointerMove={onMove} onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)} onPointerLeave={() => { if (!drag) setHover(null); }}>
        {W > 0 && (
          <svg width={W} height={H} role="group" aria-label="The chance of settling above each strike: your curve against the market's prices" className="block">
            {[0, 0.25, 0.5, 0.75, 1].map((p) => (
              <g key={p}>
                <line x1={m.l} x2={W - m.r} y1={Y(p)} y2={Y(p)} stroke={C.line} strokeWidth="1" />
                <text x={m.l - 8} y={Y(p) + 4} textAnchor="end" fontSize="12" fill={C.faint}>{p * 100}%</text>
              </g>))}
            {rows.filter((r) => Number.isInteger(Math.round((r.k + 0.01) * 100) / 100) && (W > 520 || Math.round(r.k + 0.01) % 2 === 0)).map((r) => (
              <text key={r.k} x={X(r.k)} y={H - 12} textAnchor="middle" fontSize="12" fill={C.faint}>{price(r.k)}</text>))}
            {/* where you and the market part ways, strike by strike */}
            {gs.filter((g) => g.gap > 0.005).map((g) => (
              <line key={"g" + g.k} x1={X(g.k)} x2={X(g.k)} y1={Y(g.yours)} y2={Y(g.side === "yes" ? g.ask : g.bid)} stroke={C.attn} strokeWidth="2" strokeLinecap="round" />))}
            {/* the market: a whisker from bid to ask, a dot at the middle */}
            {rows.map((r) => (
              <g key={r.k}>
                <line x1={X(r.k)} x2={X(r.k)} y1={Y(r.bid)} y2={Y(r.ask)} stroke={C.faint} strokeWidth="2" strokeLinecap="round" />
                <circle cx={X(r.k)} cy={Y(r.mid)} r="3" fill={C.ink} stroke={C.surface} strokeWidth="1.5" />
              </g>))}
            <path d={path} fill="none" stroke={C.data} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            <line x1={hS} x2={hF} y1={Y(0.8413)} y2={Y(0.8413)} stroke={C.data} strokeWidth="1.25" strokeDasharray="3 4" />
            <g tabIndex={0} role="slider" aria-label="Where the price is headed" aria-valuemin={k0} aria-valuemax={k1} aria-valuenow={target.F} aria-valuetext={"$" + target.F.toFixed(2)}
              onPointerDown={grab("F")} onKeyDown={key("F")} style={{ cursor: drag === "F" ? "grabbing" : "grab", outline: "none" }}>
              <circle cx={hF} cy={Y(0.5)} r="22" fill="transparent" />
              <circle cx={hF} cy={Y(0.5)} r="10" fill={C.data} stroke={C.surface} strokeWidth="2.5" />
            </g>
            <g tabIndex={0} role="slider" aria-label="Volatility" aria-valuemin={5} aria-valuemax={200} aria-valuenow={Math.round(target.s * 100)} aria-valuetext={Math.round(target.s * 100) + " percent"}
              onPointerDown={grab("s")} onKeyDown={key("s")} style={{ cursor: drag === "s" ? "grabbing" : "ew-resize", outline: "none" }}>
              <circle cx={hS} cy={Y(0.8413)} r="22" fill="transparent" />
              <circle cx={hS} cy={Y(0.8413)} r="8.5" fill={C.surface} stroke={C.data} strokeWidth="3" />
            </g>
          </svg>)}
        {hv && !drag && (
          <div className="pointer-events-none absolute z-10 -translate-x-1/2 whitespace-nowrap rounded-md border border-line bg-surface px-3 py-1.5 text-[13px] shadow-lg"
            style={{ left: clamp(X(hv.k), 96, W - 96), top: clamp(Y(Math.max(hv.ask, hv.yours)) - 44, 4, H - 40) }}>
            <span className="font-medium text-ink">Above {price(hv.k)}</span>
            <span className="ml-2 text-muted">you {pc(hv.yours)}, market {pc(hv.bid)} to {pc(hv.ask)}</span>
          </div>)}
      </div>
      <p className="note mt-3 flex flex-wrap items-center gap-x-5 gap-y-1">
        <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-data" aria-hidden="true" />your curve</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-ink" aria-hidden="true" />the market's price, with its bid and ask</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-3 w-0.5 rounded bg-attn" aria-hidden="true" />a gap you could trade</span>
      </p>
    </Panel>
  );
}
