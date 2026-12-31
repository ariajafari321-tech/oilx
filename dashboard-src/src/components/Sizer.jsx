import React, { useEffect, useRef, useState } from "react";
import { Panel } from "./Shell.jsx";
import { useWidth } from "./Charts.jsx";
import { signed } from "../lib.js";
import { spring } from "../pricing.js";
import { RULES, size } from "../sizing.js";

// The bot's risk rules as an instrument. Three inputs, one needle: how strong the signal is,
// how wild oil has been, and how far the book is below its peak. The needle is on a spring,
// so it swings to each new answer; past a 15% loss the kill switch drops it to zero.

const C = { ink: "rgb(var(--ink))", surface: "rgb(var(--surface))", data: "rgb(var(--data))", faint: "rgb(var(--faint))", muted: "rgb(var(--muted))", line: "rgb(var(--line))", attn: "rgb(var(--attn))" };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const stillMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const SWEEP = (78 * Math.PI) / 180;                  // the dial runs 78 degrees either side of straight up
const pct = (v, d = 0) => (Math.abs(v) * 100).toFixed(d) + "%";

export function Sizer({ S, className }) {
  const today = { signal: clamp(S.score ?? 0, -1, 1), vol: clamp(S.inst_vol ?? 0.35, 0.1, 1.5), drawdown: clamp(-(S.book_drawdown ?? 0), 0, 0.25) };
  const [inp, setInp] = useState(today);
  const [ref, W] = useWidth();
  const out = size(inp);
  const needle = useRef({ x: 0, v: 0 }), raf = useRef(0), last = useRef(0), target = useRef(out.position);
  const [, setFrame] = useState(0);
  target.current = out.position;
  useEffect(() => {
    if (stillMotion()) { needle.current = { x: target.current, v: 0 }; setFrame((n) => n + 1); return; }
    if (raf.current) return;
    last.current = performance.now();
    const tick = (now) => {
      const dt = clamp((now - last.current) / 1000, 1 / 240, 1 / 30); last.current = now;
      const n = needle.current;
      for (let k = 0; k < 2; k++) [n.x, n.v] = spring(n.x, n.v, target.current, dt / 2, 95, 7.5);
      setFrame((f) => f + 1);
      raf.current = Math.abs(n.x - target.current) > 0.0015 || Math.abs(n.v) > 0.01 ? requestAnimationFrame(tick) : 0;
    };
    raf.current = requestAnimationFrame(tick);
  }, [out.position]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const R = clamp(W / 2 - 34, 90, 210), H = Math.round(R + 78), cx = W / 2, cy = R + 40;
  const at = (p, r = R) => { const a = (clamp(p, -RULES.cap, RULES.cap) / RULES.cap) * SWEEP; return [cx + r * Math.sin(a), cy - r * Math.cos(a)]; };
  const arc = (p0, p1) => { const [x0, y0] = at(p0), [x1, y1] = at(p1); return `M${x0.toFixed(1)} ${y0.toFixed(1)} A${R} ${R} 0 0 ${p1 > p0 ? 1 : 0} ${x1.toFixed(1)} ${y1.toFixed(1)}`; };
  const shown = clamp(needle.current.x, -RULES.cap, RULES.cap), [nx, ny] = at(shown, R - 20);
  const pos = out.position, side = Math.abs(pos) < 0.0005 ? "flat" : pos > 0 ? "long" : "short";
  const set = (k) => (e) => setInp((v) => ({ ...v, [k]: Number(e.target.value) / (k === "signal" ? 1 : 100) }));
  const presets = [["Today", today], ["A calm market", { ...inp, vol: 0.15 }], ["March 2020", { ...inp, vol: 1.5 }], ["After a 15% loss", { ...inp, drawdown: 0.16 }]];
  const is = (p) => Math.abs(p.signal - inp.signal) < 0.005 && Math.abs(p.vol - inp.vol) < 0.005 && Math.abs(p.drawdown - inp.drawdown) < 0.0025;
  const row = (id, label, value, props) => (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-[14.5px] text-ink">{label}</label>
        <output htmlFor={id} className="fig text-[18px]">{value}</output>
      </div>
      <input id={id} type="range" {...props} className="mt-2 w-full accent-[rgb(var(--data))]" />
    </div>);
  return (
    <Panel className={className} title="Size the trade" aside={
      <div className="flex flex-wrap items-center gap-2">
        {presets.map(([name, p]) => <button key={name} type="button" className="btn" aria-pressed={is(p)} disabled={is(p)} onClick={() => setInp(p)}>{name}</button>)}
      </div>}>
      <p className="note max-w-[72ch]">A strong signal is not enough to bet big. The bot holds less when oil is wild, and nothing at all once the book is {pct(RULES.kill)} below its peak.</p>
      <div className="mt-5 grid items-start gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div ref={ref} className="stage" style={{ height: H + 96 }}>
          {W > 0 && (
            <svg width={W} height={H} role="img" aria-label={"A dial showing the position: " + (side === "flat" ? "flat" : pct(pos, 1) + " " + side)} className="block">
              <path d={arc(-RULES.cap, RULES.cap)} fill="none" stroke={C.line} strokeWidth="10" strokeLinecap="round" />
              {Math.abs(shown) > 0.004 && <path d={arc(0, shown)} fill="none" stroke={out.killed ? C.attn : C.data} strokeWidth="10" strokeLinecap="round" />}
              {[-1.5, -1, -0.5, 0, 0.5, 1, 1.5].map((t) => { const [x0, y0] = at(t, R + 10), [x1, y1] = at(t, R + 17), [lx, ly] = at(t, R + 31); return (
                <g key={t}>
                  <line x1={x0} y1={y0} x2={x1} y2={y1} stroke={C.faint} strokeWidth="1.5" strokeLinecap="round" />
                  {Math.abs(t) < 1.5 && (W > 380 || t % 1 === 0) && <text x={lx} y={ly + 4} textAnchor="middle" fontSize="12" fill={C.faint}>{t === 0 ? "0" : (t > 0 ? "+" : "−") + Math.abs(t) * 100 + "%"}</text>}
                </g>); })}
              <line x1={cx} y1={cy} x2={nx} y2={ny} stroke={C.ink} strokeWidth="3.5" strokeLinecap="round" />
              <circle cx={cx} cy={cy} r="8" fill={C.surface} stroke={C.ink} strokeWidth="2.5" />
              <text x={Math.max(10, cx - R - 12)} y={cy + 26} fontSize="13" fill={C.muted}>150% short</text>
              <text x={Math.min(W - 10, cx + R + 12)} y={cy + 26} textAnchor="end" fontSize="13" fill={C.muted}>150% long</text>
            </svg>)}
          <div className="absolute inset-x-0 bottom-5 px-5 text-center" aria-live="polite">
            <p className={"hero-fig " + (out.killed ? "text-attn" : "")}>{side === "flat" ? "Flat" : pct(pos, Math.abs(pos) < 0.1 ? 1 : 0) + " " + side}</p>
            <p className="mt-2 text-[14.5px] text-muted">{out.killed ? "Kill switch tripped. Flat for " + RULES.flatDays + " trading days, then back at half size."
              : "On a $10,000 account, $" + Math.round(Math.abs(pos) * 10000).toLocaleString("en-US") + " of crude" + (side === "short" ? " sold short." : ".")}</p>
          </div>
        </div>
        <div className="grid gap-y-7">
          {row("sz-signal", "How strong the signal is", signed(inp.signal), { min: -1, max: 1, step: 0.01, value: inp.signal, onChange: set("signal") })}
          {row("sz-vol", "How wild oil has been (volatility)", pct(inp.vol), { min: 10, max: 150, step: 1, value: Math.round(inp.vol * 100), onChange: set("vol") })}
          {row("sz-dd", "How far the book is below its peak", pct(inp.drawdown, 1), { min: 0, max: 25, step: 0.5, value: inp.drawdown * 100, onChange: set("drawdown") })}
          <p className="border-t border-line pt-4 text-[14.5px] leading-relaxed text-muted">
            <span className="text-ink">{signed(inp.signal)} × {out.scalar.toFixed(2)} = {signed(out.raw * 100, 1)}%.</span>{" "}
            The {out.scalar.toFixed(2)} is the {pct(RULES.target)} risk target divided by {pct(inp.vol)} volatility{out.scalar >= RULES.cap ? ", held at the " + RULES.cap + " cap" : ""}.
            {out.killed && <span className="text-attn"> The kill switch overrides it.</span>}
          </p>
        </div>
      </div>
    </Panel>
  );
}
