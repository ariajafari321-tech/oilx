import React, { useEffect, useMemo, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Panel } from "./Shell.jsx";
import { useWidth } from "./Charts.jsx";
import { SIG_HINT, SIG_NAME, leanWords, signed } from "../lib.js";
import { equilibrium, lanes, stepBeam, stepBob, whatIf } from "../scale.js";

// The combined signal as a balance you can push around. Each signal hangs from the beam at
// its reading (bearish left, bullish right) and its size is the weight the bot gives it, so
// the tilt is the lean. Drag a weight to ask "what if this one read differently?".

const C = { ink: "rgb(var(--ink))", ground: "rgb(var(--ground))", data: "rgb(var(--data))", faint: "rgb(var(--faint))", muted: "rgb(var(--muted))", line: "rgb(var(--line))" };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round2 = (v) => Math.round(v * 100) / 100;
const STRING = 30, LANE = 44;
const stillMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Scale({ S, className }) {
  const sig = S.signals, wts = S.weights || {}, score = S.score ?? 0;
  const [ref, W] = useWidth();
  const [moved, setMoved] = useState({});          // id -> where the viewer dragged it
  const [hot, setHot] = useState(null);            // the weight under the pointer or focus
  const [drag, setDrag] = useState(null);
  const [, setFrame] = useState(0);
  const beam = useRef({ theta: 0, omega: 0 });
  const bobs = useRef({});
  const raf = useRef(0), last = useRef(0), seen = useRef(false);

  const items = useMemo(() => Object.keys(sig || {}).map((id, i) => {
    const w = wts[id] ?? 1 / Object.keys(sig).length, s = clamp(sig[id], -1, 1);
    return { id, n: i + 1, name: SIG_NAME[id] || id, w, s, x: moved[id] ?? s, r: 11 + 24 * Math.sqrt(w) };
  }), [sig, wts, moved]);

  const lean = whatIf(score, items);
  const changed = Object.keys(moved).length > 0;
  const R = Math.max(60, Math.min(W / 2 - 30, 360));
  const lane = useMemo(() => lanes(items, R), [items, R]);
  // room above the pivot for an end to rise with its label, and below for the longest string;
  // the drawing may grow as weights are stacked but never shrinks, so the page does not jump
  const PIVOT_Y = Math.round(R * 0.19 + 34);
  const deep = useRef(1);
  if (W > 0) deep.current = Math.max(deep.current, ...Object.values(lane));
  const rMax = Math.max(12, ...items.map((i) => i.r));
  const H = Math.round(PIVOT_Y + R * 0.19 + STRING + deep.current * LANE + 2 * rMax + 26);
  const cx = W / 2;

  // geometry for the current instant
  const th = beam.current.theta, cos = Math.cos(th), sin = Math.sin(th);
  const hook = (x) => [cx + R * x * cos, PIVOT_Y + R * x * sin];
  const len = (it) => STRING + (lane[it.id] || 0) * LANE + it.r;

  // the simulation: runs only while something is still moving
  const live = useRef({});
  live.current = { items, lean, R, cx, lane, drag };
  const tick = (now) => {
    const L = live.current, dt = Math.min(1 / 30, Math.max(1 / 240, (now - last.current) / 1000));
    last.current = now;
    let busy = !!L.drag;
    for (let k = 0; k < 2; k++) beam.current = stepBeam(beam.current, equilibrium(L.lean), dt / 2);
    if (Math.abs(beam.current.omega) > 2e-3 || Math.abs(beam.current.theta - equilibrium(L.lean)) > 5e-4) busy = true;
    const c = Math.cos(beam.current.theta);
    for (const it of L.items) {
      const b = bobs.current[it.id] || (bobs.current[it.id] = { phi: 0, vel: 0, px: null, pv: 0 });
      const hx = L.cx + L.R * it.x * c;
      const v = b.px == null ? 0 : (hx - b.px) / dt, a = clamp((v - b.pv) / dt, -9000, 9000);
      const nb = stepBob(b, a, dt, STRING + (L.lane[it.id] || 0) * LANE + it.r);
      b.phi = nb.phi; b.vel = nb.vel; b.px = hx; b.pv = v;
      if (Math.abs(b.vel) > 4e-3 || Math.abs(b.phi) > 2e-3) busy = true;
    }
    setFrame((n) => n + 1);
    raf.current = busy ? requestAnimationFrame(tick) : 0;
  };
  const wake = () => {
    if (stillMotion()) {                             // reduced motion: draw it at rest, no swing
      beam.current = { theta: equilibrium(live.current.lean), omega: 0 };
      for (const b of Object.values(bobs.current)) { b.phi = 0; b.vel = 0; b.px = null; b.pv = 0; }
      setFrame((n) => n + 1);
      return;
    }
    if (!raf.current) { last.current = performance.now(); raf.current = requestAnimationFrame(tick); }
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  // the first swing waits until the scale is on screen; after that any change wakes it
  useEffect(() => {
    if (!ref.current || !W) return;
    if (seen.current) { wake(); return; }
    if (typeof IntersectionObserver !== "function") { seen.current = true; wake(); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { seen.current = true; io.disconnect(); wake(); } }, { threshold: 0.35 });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [W, lean, R]);

  if (!sig) return <Panel className={className} title="The five signals, on a scale"><p className="note">{S.signal_error ? "The signals couldn't be computed: " + S.signal_error : "Appears after the first data refresh."}</p></Panel>;

  const setX = (id, x) => {
    const it = items.find((i) => i.id === id), v = round2(clamp(x, -1, 1));
    setMoved((m) => { const n = { ...m }; if (Math.abs(v - it.s) < 0.005) delete n[id]; else n[id] = v; return n; });
    seen.current = true; wake();
  };
  const fromPointer = (e) => {
    const box = ref.current.getBoundingClientRect();
    return (e.clientX - box.left - cx) / (R * Math.max(0.5, cos));
  };
  const reset = () => { setMoved({}); seen.current = true; wake(); };
  const nudge = (e) => {                             // push an end of the beam and let go
    const box = ref.current.getBoundingClientRect(), side = e.clientX - box.left > cx ? 1 : -1;
    beam.current.omega += side * 1.5; seen.current = true; wake();
  };
  const onKey = (it) => (e) => {
    const step = e.shiftKey ? 0.2 : 0.05;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") { e.preventDefault(); setX(it.id, it.x + step); }
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") { e.preventDefault(); setX(it.id, it.x - step); }
    else if (e.key === "Home") { e.preventDefault(); setX(it.id, -1); }
    else if (e.key === "End") { e.preventDefault(); setX(it.id, 1); }
    else if (e.key === "Escape") { e.preventDefault(); setX(it.id, it.s); }
  };
  const tone = Math.abs(lean) < 0.1 ? "text-ink" : lean > 0 ? "text-up" : "text-down";

  return (
    <Panel className={className} title="The five signals, on a scale" aside={
      <button type="button" onClick={reset} disabled={!changed} className={"inline-flex items-center gap-1.5 rounded px-1 text-[14px] font-medium transition-opacity " + (changed ? "text-data" : "pointer-events-none opacity-0")}>
        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />Put the weights back
      </button>}>
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1" aria-live="polite">
        <span className={"fig text-[30px] leading-none " + tone}>{signed(lean)}</span>
        <span className="text-[16px] text-ink">{changed ? "What if: " + leanWords(lean).toLowerCase() : leanWords(lean)}</span>
        {changed && <span className="text-[14px] text-muted">The bot's own reading is {signed(score)}.</span>}
      </p>
      <p className="note mt-2 max-w-[70ch]">Each weight is one signal. Further right is more bullish, and a bigger weight counts for more. Drag one to see what would change.</p>

      <div ref={ref} className="relative mt-4 select-none" style={{ height: H }}>
        {W > 0 && (
          <svg width={W} height={H} role="group" aria-label={"A balance scale showing the combined signal, " + signed(lean) + ", " + leanWords(lean).toLowerCase()} className="block overflow-visible">
            {/* the end labels ride with the beam but stay upright */}
            <text x={cx - R * cos} y={PIVOT_Y - R * sin - 18} fontSize="13" fill={C.muted}>Bearish</text>
            <text x={cx + R * cos} y={PIVOT_Y + R * sin - 18} fontSize="13" fill={C.muted} textAnchor="end">Bullish</text>
            {/* the stand */}
            <line x1={cx} x2={cx} y1={PIVOT_Y} y2={H - 14} stroke={C.line} strokeWidth="2" />
            <line x1={cx - 44} x2={cx + 44} y1={H - 14} y2={H - 14} stroke={C.line} strokeWidth="2" strokeLinecap="round" />
            {/* the strings and weights hang from the beam but stay upright, so they are drawn outside its rotation */}
            {items.map((it) => {
              const [hx, hy] = hook(it.x), b = bobs.current[it.id], phi = b ? b.phi : 0, l = len(it);
              return <line key={"s" + it.id} x1={hx} y1={hy} x2={hx + l * Math.sin(phi)} y2={hy + l * Math.cos(phi)} stroke={C.faint} strokeWidth="1.25" />;
            })}
            {/* the beam */}
            <g transform={`rotate(${(th * 180) / Math.PI} ${cx} ${PIVOT_Y})`}>
              {[-1, -0.5, 0, 0.5, 1].map((t) => <line key={t} x1={cx + R * t} x2={cx + R * t} y1={PIVOT_Y - 9} y2={PIVOT_Y} stroke={C.ink} strokeWidth="1.5" strokeLinecap="round" />)}
              <line x1={cx - R} x2={cx + R} y1={PIVOT_Y} y2={PIVOT_Y} stroke={C.ink} strokeWidth="3" strokeLinecap="round" />
              <line x1={cx - R} x2={cx + R} y1={PIVOT_Y} y2={PIVOT_Y} stroke="transparent" strokeWidth="26" onPointerDown={nudge} style={{ cursor: "pointer" }}><title>Push the beam</title></line>
            </g>
            <circle cx={cx} cy={PIVOT_Y} r="5.5" fill={C.ground} stroke={C.ink} strokeWidth="2" />
            {items.map((it) => {
              const [hx, hy] = hook(it.x), b = bobs.current[it.id], phi = b ? b.phi : 0, l = len(it);
              const x = hx + l * Math.sin(phi), y = hy + l * Math.cos(phi);
              const on = drag === it.id || hot === it.id, was = moved[it.id] != null;
              return (
                <g key={it.id} tabIndex={0} role="slider" aria-label={it.name + ", weight " + Math.round(it.w * 100) + " percent"} aria-orientation="horizontal"
                  aria-valuemin={-1} aria-valuemax={1} aria-valuenow={it.x} aria-valuetext={signed(it.x) + (was ? ", moved from " + signed(it.s) : "")}
                  onKeyDown={onKey(it)} onFocus={() => setHot(it.id)} onBlur={() => setHot(null)}
                  onPointerEnter={() => setHot(it.id)} onPointerLeave={() => setHot((h) => (h === it.id ? null : h))}
                  onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setDrag(it.id); setX(it.id, fromPointer(e)); }}
                  onPointerMove={(e) => { if (drag === it.id) setX(it.id, fromPointer(e)); }}
                  onPointerUp={(e) => { try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (err) {} setDrag(null); }}
                  onPointerCancel={() => setDrag(null)}
                  style={{ cursor: drag === it.id ? "grabbing" : "grab", touchAction: "none", outline: "none" }}>
                  <circle cx={x} cy={y} r={it.r + 10} fill="transparent" />
                  <circle cx={x} cy={y} r={it.r} fill={on || was ? C.data : C.ink} stroke={C.ground} strokeWidth="2" />
                  {hot === it.id && <circle cx={x} cy={y} r={it.r + 4} fill="none" stroke={C.data} strokeWidth="1.5" />}
                  <text x={x} y={y + 4.5} textAnchor="middle" fontSize="13" fontWeight="600" fill={C.ground} style={{ pointerEvents: "none" }}>{it.n}</text>
                </g>
              );
            })}
          </svg>)}
      </div>

      <table className="mt-5 w-full border-collapse text-[14.5px]">
        <caption className="sr-only">Each signal's reading and the weight it carries</caption>
        <thead><tr>
          <th scope="col" className="th w-10"><span className="sr-only">Number on the scale</span></th>
          <th scope="col" className="th">Signal</th>
          <th scope="col" className="th pl-3 !text-right">Reading</th>
          <th scope="col" className="th pl-6 !text-right">Weight</th>
        </tr></thead>
        <tbody>
          {items.map((it) => {
            const was = moved[it.id] != null;
            return (
              <tr key={it.id} onPointerEnter={() => setHot(it.id)} onPointerLeave={() => setHot(null)} className={hot === it.id ? "bg-sunk/60" : ""}>
                <td className="td"><span className={"grid h-6 w-6 place-items-center rounded-full text-[12.5px] font-semibold text-ground " + (was ? "bg-data" : "bg-ink")}>{it.n}</span></td>
                <td className="td pr-3"><span className="text-ink">{it.name}</span><span className="ml-3 hidden text-[13.5px] text-faint md:inline">{SIG_HINT[it.id]}</span></td>
                <td className="td whitespace-nowrap pl-3 text-right font-medium">
                  {was && <span className="mr-2 font-normal text-faint line-through">{signed(it.s)}</span>}
                  <span className={Math.abs(it.x) < 0.02 ? "text-muted" : it.x > 0 ? "text-up" : "text-down"}>{signed(it.x)}</span>
                </td>
                <td className="td whitespace-nowrap pl-6 text-right text-muted">{Math.round(it.w * 100)}%</td>
              </tr>);
          })}
        </tbody>
      </table>
    </Panel>
  );
}
