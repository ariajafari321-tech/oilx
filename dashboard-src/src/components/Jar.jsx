import React, { useEffect, useMemo, useRef, useState } from "react";
import { Empty, Panel } from "./Shell.jsx";
import { useWidth } from "./Charts.jsx";
import { market, signedMoney } from "../lib.js";
import { radius, stepJar } from "../jar.js";

// Every settled paper trade as a disc: its area is the money, its colour is whether it won.
// They fall into a tray and behave like things. Pick one up, throw it, shake the lot, or
// pull the wins and the losses apart and compare the two piles.

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const stillMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const css = (name, a = 1) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue("--" + name).trim().split(/\s+/).join(",");
  return a === 1 ? `rgb(${v})` : `rgba(${v},${a})`;
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const when = (ts) => { const d = new Date(ts); return isNaN(d) ? "" : MONTHS[d.getUTCMonth()] + " " + d.getUTCDate(); };

export function Jar({ S, className }) {
  const trades = useMemo(() => (S.paper?.trades || []).filter((t) => t.kind === "settled" && Number.isFinite(t.pnl) && Math.abs(t.pnl) > 0.004), [S.paper]);
  const [ref, W] = useWidth();
  const cv = useRef(null), raf = useRef(0), discs = useRef([]), held = useRef(null), quiet = useRef(0), seen = useRef(false), key = useRef(""), track = useRef([]);
  const [sort, setSort] = useState(false);
  const [hover, setHover] = useState(null);
  const opt = useRef({ sort: false, hover: null });
  opt.current = { sort, hover };
  const H = W && W < 520 ? 300 : 340;

  const draw = () => {
    const c = cv.current; if (!c || !W) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    const g = c.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    if (opt.current.sort) { g.strokeStyle = css("line"); g.lineWidth = 1; g.setLineDash([3, 5]); g.beginPath(); g.moveTo(W / 2 + 0.5, 14); g.lineTo(W / 2 + 0.5, H); g.stroke(); g.setLineDash([]); }
    g.textAlign = "center"; g.textBaseline = "middle";
    for (const d of discs.current) {
      g.fillStyle = css(d.win ? "up" : "down"); g.beginPath(); g.arc(d.x, d.y, d.r - 1, 0, 6.2832); g.fill();
      if (d === held.current || d === opt.current.hover) { g.strokeStyle = css("ink"); g.lineWidth = 2; g.stroke(); }
      if (d.r >= 17) { g.fillStyle = css("surface"); g.font = `600 ${d.r >= 24 ? 13 : 11.5}px "Geist Variable", system-ui, sans-serif`; g.fillText((d.win ? "+" : "−") + Math.abs(d.pnl).toFixed(2), d.x, d.y + 0.5); }
    }
  };
  const loop = () => {
    if (raf.current) return;
    let last = performance.now();
    const tick = (now) => {
      const dt = clamp((now - last) / 1000, 1 / 240, 1 / 30); last = now;
      let fastest = 0;
      for (let k = 0; k < 2; k++) fastest = stepJar(discs.current, dt / 2, { w: W, h: H }, { sort: opt.current.sort });
      draw();
      quiet.current = fastest < 14 && !held.current ? quiet.current + 1 : 0;
      raf.current = quiet.current > 40 ? 0 : requestAnimationFrame(tick);
    };
    quiet.current = 0;
    raf.current = requestAnimationFrame(tick);
  };
  const wake = () => {
    if (stillMotion() && !held.current) { for (let i = 0; i < 900; i++) stepJar(discs.current, 1 / 120, { w: W, h: H }, { sort: opt.current.sort }); draw(); return; }
    loop();
  };

  // make the discs once per set of trades; drop them the first time the tray is on screen
  useEffect(() => {
    if (!W || !trades.length) return;
    const k = trades.length + ":" + (trades[trades.length - 1]?.ts || "");
    if (key.current !== k) {
      key.current = k;
      const biggest = Math.max(...trades.map((t) => Math.abs(t.pnl))), cap = W < 520 ? 26 : 34;
      discs.current = trades.map((t, i) => ({ t, pnl: t.pnl, win: t.pnl > 0, r: radius(t.pnl, biggest, cap), x: 30 + ((i * 97) % Math.max(60, W - 60)), y: -40 - i * 26, vx: 0, vy: 0 }));
      seen.current = false;
    } else for (const d of discs.current) d.x = clamp(d.x, d.r, W - d.r);
    cancelAnimationFrame(raf.current); raf.current = 0;
    if (seen.current) { wake(); return; }
    draw();
    if (typeof IntersectionObserver !== "function") { seen.current = true; wake(); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { seen.current = true; io.disconnect(); wake(); } }, { threshold: 0.3 });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [W, trades]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  useEffect(() => {                                   // un-sorting gives them a toss so they mix again
    if (!seen.current) return;
    if (!sort) for (const d of discs.current) { d.settled = false; d.vy -= 500 + Math.random() * 500; d.vx += (Math.random() - 0.5) * 1400; }
    wake();
  }, [sort]);
  useEffect(() => { if (!raf.current) draw(); }, [hover]);
  useEffect(() => {
    const mo = new MutationObserver(() => draw());
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, [W]);

  const title = "Every settled trade";
  if (!trades.length) return <Panel className={className} title={title}><Empty h={200}>Nothing has settled in the paper book yet. Trades land here as discs when they do.</Empty></Panel>;

  const at = (e) => { const b = cv.current.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  const under = (x, y) => { for (let i = discs.current.length - 1; i >= 0; i--) { const d = discs.current[i]; if (Math.hypot(d.x - x, d.y - y) <= d.r + 3) return d; } return null; };
  const down = (e) => {
    const [x, y] = at(e), d = under(x, y); if (!d) return;
    e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId);
    d.held = true; d.vx = d.vy = 0; held.current = d; track.current = [[x, y, performance.now()]]; setHover(null); seen.current = true; loop();
  };
  const moveP = (e) => {
    const [x, y] = at(e), d = held.current;
    if (!d) { const u = under(x, y); if (u !== hover) setHover(u); return; }
    d.x = clamp(x, d.r, W - d.r); d.y = clamp(y, d.r - H, H - d.r);
    track.current.push([x, y, performance.now()]); if (track.current.length > 5) track.current.shift();
  };
  const up = () => {
    const d = held.current; if (!d) return;
    const t = track.current, a = t[0], b = t[t.length - 1], dt = Math.max(0.016, (b[2] - a[2]) / 1000);
    d.held = false; d.vx = clamp((b[0] - a[0]) / dt, -2600, 2600); d.vy = clamp((b[1] - a[1]) / dt, -2600, 2600);
    held.current = null; loop();
  };
  const shake = () => { for (const d of discs.current) { d.vy = -(700 + Math.random() * 700); d.vx += (Math.random() - 0.5) * 900; } seen.current = true; loop(); };

  const won = trades.filter((t) => t.pnl > 0), lost = trades.filter((t) => t.pnl < 0);
  const sum = (a) => a.reduce((s, t) => s + t.pnl, 0), net = sum(trades);
  const hm = hover && market(hover.t.ticker);
  return (
    <Panel className={className} title={title} aside={
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn" aria-pressed={sort} onClick={() => setSort((v) => !v)}>{sort ? "Mix them again" : "Sort wins from losses"}</button>
        <button type="button" className="btn" onClick={shake}>Shake</button>
      </div>}>
      <p className="note max-w-[72ch]">The last {trades.length} trades the paper book has settled. A disc's size is the money won or lost. Pick one up and throw it.</p>
      <dl className="mt-5 grid grid-cols-3 gap-x-6 sm:grid-cols-[auto_auto_auto_1fr] sm:gap-x-12">
        <div><dt className="stat-l">Net</dt><dd className={"stat-v " + (net > 0.005 ? "text-up" : net < -0.005 ? "text-down" : "")}>{signedMoney(net)}</dd></div>
        <div><dt className="stat-l">{won.length} won</dt><dd className="stat-v text-up">{signedMoney(sum(won))}</dd></div>
        <div><dt className="stat-l">{lost.length} lost</dt><dd className="stat-v text-down">{signedMoney(sum(lost))}</dd></div>
      </dl>
      <div ref={ref} className="stage mt-5" style={{ height: H }}>
        <canvas ref={cv} onPointerDown={down} onPointerMove={moveP} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => { if (!held.current) setHover(null); }}
          style={{ width: "100%", height: H, display: "block", touchAction: "none", cursor: hover ? "grab" : "default" }}
          role="img" aria-label={trades.length + " settled paper trades as discs: " + won.length + " won " + signedMoney(sum(won)) + ", " + lost.length + " lost " + signedMoney(sum(lost)) + ", net " + signedMoney(net)} />
        {sort && <>
          <p className="pointer-events-none absolute left-4 top-3 text-[13.5px] text-muted">Lost</p>
          <p className="pointer-events-none absolute right-4 top-3 text-[13.5px] text-muted">Won</p>
        </>}
        {hover && hm && !held.current && (
          <div className="pointer-events-none absolute z-10 -translate-x-1/2 whitespace-nowrap rounded-md border border-line bg-surface px-3 py-1.5 text-[13px] shadow-lg"
            style={{ left: clamp(hover.x, 110, W - 110), top: clamp(hover.y - hover.r - 40, 4, H - 40) }}>
            <span className="font-medium text-ink">{hm.u} {hm.text}</span>
            <span className="ml-2 text-muted">{hover.t.count} {hover.t.side}, {when(hover.t.ts)}, {hover.win ? "won" : "lost"} ${Math.abs(hover.pnl).toFixed(2)}</span>
          </div>)}
      </div>
      <div className="sr-only"><table>
        <caption>Settled paper trades</caption>
        <thead><tr><th scope="col">Market</th><th scope="col">Side</th><th scope="col">Result</th></tr></thead>
        <tbody>{trades.map((t, i) => { const mk = market(t.ticker); return <tr key={i}><td>{mk.u} {mk.text} {mk.date}</td><td>{t.count} {t.side}</td><td>{signedMoney(t.pnl)}</td></tr>; })}</tbody>
      </table></div>
    </Panel>
  );
}
