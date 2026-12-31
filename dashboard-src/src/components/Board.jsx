import React, { useEffect, useMemo, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Empty, Panel } from "./Shell.jsx";
import { useWidth } from "./Charts.jsx";
import { settles } from "../lib.js";
import { bins as makeBins, expected, pathTo, price, rangeLabel } from "../board.js";

// A bean machine for the market's odds. Kalshi prices a ladder of "WTI settles above K"
// contracts; the gaps between them are the odds of each price range. Drop a couple of
// hundred balls in those proportions and the pile is the market's forecast, made of things.

const G = 1900;                                   // px/s^2
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const stillMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const ink = (name, a = 1) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue("--" + name).trim().split(/\s+/).join(",");
  return a === 1 ? `rgb(${v})` : `rgba(${v},${a})`;
};

function layout(W, bs) {
  const nb = bs.length, nR = nb - 1;
  const col = Math.min(W / nb, 84), dy = clamp(col * 0.58, 14, 30), top = 34;
  const binH = W < 520 ? 92 : 124, binTop = top + nR * dy + 12, bottom = binTop + binH;
  const r = clamp(col / 10.5, 2.3, 4), pitch = 2 * r + 1, rowH = 2 * r + 0.6;
  const perRow = Math.max(1, Math.floor((col - 6) / pitch)), rowsCap = Math.floor(binH / rowH);
  const pmax = Math.max(...bs.map((b) => b.p));
  const N = clamp(Math.floor((perRow * rowsCap * 0.9) / pmax), 30, 260);
  const cx = W / 2, x0 = cx - (nb * col) / 2;
  const slot = (b, n) => [x0 + b * col + (col - perRow * pitch) / 2 + pitch / 2 + (n % perRow) * pitch, bottom - r - Math.floor(n / perRow) * rowH];
  return { W, H: bottom + 30, nb, nR, col, dy, top, binTop, bottom, r, pitch, rowH, perRow, N, cx, x0, slot, pegR: 1.8 };
}

export function Board({ S, className }) {
  const sv = S.strip;
  const bs = useMemo(() => makeBins(sv?.rows), [sv]);
  const [ref, W] = useWidth();
  const cv = useRef(null), sim = useRef(null), raf = useRef(0), seen = useRef(false);
  const [busy, setBusy] = useState(false);
  const [hover, setHover] = useState(null);
  const L = useMemo(() => (W > 0 && bs.length >= 3 ? layout(W, bs) : null), [W, bs]);
  const want = useMemo(() => (L ? expected(bs, L.N) : []), [L, bs]);

  const draw = () => {
    const c = cv.current, s = sim.current;
    if (!c || !L || !s) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (c.width !== Math.round(L.W * dpr) || c.height !== Math.round(L.H * dpr)) { c.width = Math.round(L.W * dpr); c.height = Math.round(L.H * dpr); }
    const g = c.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, L.W, L.H);
    // the shape the pile is heading for, so the forecast is readable before a ball has landed
    g.fillStyle = ink("sunk");
    for (let b = 0; b < L.nb; b++) {
      const rows = Math.ceil(want[b] / L.perRow); if (!rows) continue;
      const w = L.perRow * L.pitch + 4, h = rows * L.rowH + 3, x = L.x0 + b * L.col + (L.col - w) / 2;
      g.beginPath(); g.roundRect(x, L.bottom - h, w, h + 0.5, [3, 3, 0, 0]); g.fill();
    }
    // floor, range edges and their prices
    g.strokeStyle = ink("line"); g.lineWidth = 1;
    g.beginPath(); g.moveTo(L.x0, L.bottom + 0.5); g.lineTo(L.x0 + L.nb * L.col, L.bottom + 0.5); g.stroke();
    g.font = '12px "Geist Variable", system-ui, sans-serif'; g.textAlign = "center"; g.textBaseline = "top"; g.fillStyle = ink("faint");
    const whole = (i) => Number.isInteger(Math.round((bs[i].hi + 0.01) * 100) / 100);
    const every = L.col < 46 ? 2 : 1, odd = every === 2 && bs.slice(0, -1).filter((_, i) => i % 2 === 1 && whole(i)).length > bs.slice(0, -1).filter((_, i) => i % 2 === 0 && whole(i)).length ? 1 : 0;
    for (let i = 0; i < L.nb - 1; i++) {
      const x = L.x0 + (i + 1) * L.col;
      g.beginPath(); g.moveTo(x + 0.5, L.bottom); g.lineTo(x + 0.5, L.bottom + 5); g.stroke();
      if (i % every === odd) g.fillText(price(bs[i].hi), x, L.bottom + 9);
    }
    // pegs
    g.fillStyle = ink("faint", 0.55);
    for (let i = 0; i < L.nR; i++) for (let j = 0; j <= i; j++) { g.beginPath(); g.arc(L.cx + (j - i / 2) * L.col, L.top + i * L.dy, L.pegR, 0, 6.2832); g.fill(); }
    // balls
    g.fillStyle = ink("ink");
    for (const p of s.balls) { g.beginPath(); g.arc(p.x, p.y, L.r, 0, 6.2832); g.fill(); }
    if (hover != null) {
      g.fillStyle = ink("data", 0.1);
      g.fillRect(L.x0 + hover * L.col + 1, L.binTop - 4, L.col - 2, L.bottom - L.binTop + 4);
    }
  };

  // put every ball where it ends up, with no animation
  const settle = () => {
    const counts = Array(L.nb).fill(0), balls = [];
    want.forEach((n, b) => { for (let i = 0; i < n; i++) { const [x, y] = L.slot(b, counts[b]++); balls.push({ x, y, rest: true }); } });
    sim.current = { balls, counts, done: true };
    setBusy(false); draw();
  };

  const start = () => {
    cancelAnimationFrame(raf.current);
    if (!L) return;
    if (stillMotion()) { settle(); return; }
    // the order is shuffled but the totals are exact, so the pile always ends as the forecast
    const order = want.flatMap((n, b) => Array(n).fill(b));
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    const s = (sim.current = { balls: [], counts: Array(L.nb).fill(0), order, released: 0, t0: performance.now(), done: false });
    const gap = Math.min(22, 2600 / order.length), reach = L.pegR + L.r;
    const hop = (p, now, tx, ty, T, vy) => { p.x0 = p.x; p.y0 = p.y; p.t0 = now; p.T = T; p.vx = (tx - p.x) / T; p.vy = vy ?? (ty - p.y - 0.5 * G * T * T) / T; };
    setBusy(true);
    const tick = (now) => {
      while (s.released < order.length && now - s.t0 >= s.released * gap) {
        const bin = order[s.released++], p = { bin, path: pathTo(bin, L.nR), step: -1, rights: 0, x: L.cx + (Math.random() - 0.5) * 3, y: L.top - 26 };
        const d = L.top - reach - p.y;
        hop(p, now, L.cx, L.top - reach, Math.sqrt((2 * d) / G), 0);
        s.balls.push(p);
      }
      let moving = s.released < order.length;
      for (const p of s.balls) {
        if (p.rest) continue;
        moving = true;
        let t = (now - p.t0) / 1000;
        while (!p.rest && t >= p.T) {                // reached a peg (or the pile): choose the next hop
          p.x = p.x0 + p.vx * p.T; p.y = p.y0 + p.vy * p.T + 0.5 * G * p.T * p.T;
          const at = p.t0 + p.T * 1000;
          p.step++;
          if (p.step === L.nR + 1) { p.rest = true; break; }
          if (p.step === L.nR) {                     // off the last peg: fall to this ball's place in the pile
            const [tx, ty] = L.slot(p.bin, s.counts[p.bin]++), v0 = -70, d = ty - p.y;
            hop(p, at, tx, ty, (-v0 + Math.sqrt(v0 * v0 + 2 * G * Math.max(1, d))) / G, v0);
          } else {
            p.rights += p.path[p.step];
            const tx = L.cx + (p.rights - (p.step + 1) / 2) * L.col, ty = L.top + (p.step + 1) * L.dy - reach;
            hop(p, at, tx, p.step === L.nR - 1 ? L.binTop - 6 : ty, Math.sqrt((2 * L.dy) / G) * (1.22 + Math.random() * 0.3));
          }
          t = (now - p.t0) / 1000;
        }
        if (!p.rest) { p.x = p.x0 + p.vx * t; p.y = p.y0 + p.vy * t + 0.5 * G * t * t; }
      }
      draw();
      if (moving) raf.current = requestAnimationFrame(tick);
      else { s.done = true; setBusy(false); }
    };
    raf.current = requestAnimationFrame(tick);
  };

  // first pour when it scrolls into view; a resize or new prices settle it without replaying
  useEffect(() => {
    if (!L) return;
    if (seen.current) { cancelAnimationFrame(raf.current); settle(); return; }
    sim.current = { balls: [], counts: [], done: false }; draw();
    if (typeof IntersectionObserver !== "function") { seen.current = true; start(); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { seen.current = true; io.disconnect(); start(); } }, { threshold: 0.4 });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [L, want]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  useEffect(() => { draw(); }, [hover]);
  // the canvas takes its colours from the theme, so repaint when the theme flips
  useEffect(() => {
    const mo = new MutationObserver(() => draw());
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const mq = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
    mq?.addEventListener?.("change", draw);
    return () => { mo.disconnect(); mq?.removeEventListener?.("change", draw); };
  }, [L, want, hover]);

  const title = "Where the market thinks WTI lands";
  if (bs.length < 3) return <Panel className={className} title={title}><div ref={ref}><Empty h={200}>Appears when the next cycle reads a full ladder of WTI markets.</Empty></div></Panel>;
  const top = bs.reduce((a, b) => (b.p > a.p ? b : a), bs[0]);
  const onMove = (e) => {
    if (!L) return;
    const box = e.currentTarget.getBoundingClientRect(), i = Math.floor((e.clientX - box.left - L.x0) / L.col);
    setHover(i >= 0 && i < L.nb && e.clientY - box.top > L.binTop - 10 ? i : null);
  };
  return (
    <Panel className={className} title={title} aside={
      <button type="button" onClick={start} disabled={busy} className="inline-flex items-center gap-1.5 rounded px-1 text-[14px] font-medium text-data transition-opacity disabled:opacity-40">
        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />Drop them again
      </button>}>
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="fig text-[30px] leading-none">{Math.round(top.p * 100)}%</span>
        <span className="text-[16px] text-ink">most likely: {rangeLabel(top)}</span>
      </p>
      <p className="note mt-2 max-w-[70ch]">Each ball is one way the contract that settles in {settles(sv.t_hours)} could end, dropped in the proportions Kalshi's prices imply.</p>
      <div ref={ref} className="relative mt-3" style={{ height: L ? L.H : 300 }}>
        <canvas ref={cv} style={{ width: "100%", height: L ? L.H : 300, display: "block" }} onPointerMove={onMove} onPointerLeave={() => setHover(null)}
          role="img" aria-label={"The market's odds for where WTI settles. Most likely " + rangeLabel(top) + ", " + Math.round(top.p * 100) + " percent."} />
        {L && hover != null && (
          <div className="pointer-events-none absolute z-10 -translate-x-1/2 whitespace-nowrap rounded-md border border-line bg-surface px-3 py-1.5 text-[13px] shadow-lg"
            style={{ left: clamp(L.x0 + (hover + 0.5) * L.col, 80, L.W - 80), top: Math.max(0, L.binTop - 46) }}>
            <span className="font-medium text-ink">{rangeLabel(bs[hover])}</span><span className="ml-2 text-muted">{Math.round(bs[hover].p * 100)}%, {want[hover]} of {L.N} balls</span>
          </div>)}
      </div>
      <div className="sr-only"><table>
        <caption>The market's odds for each range of the WTI settlement price</caption>
        <thead><tr><th scope="col">Range</th><th scope="col">Chance</th></tr></thead>
        <tbody>{bs.map((b, i) => <tr key={i}><td>{rangeLabel(b)}</td><td>{Math.round(b.p * 100)}%</td></tr>)}</tbody>
      </table></div>
    </Panel>
  );
}
