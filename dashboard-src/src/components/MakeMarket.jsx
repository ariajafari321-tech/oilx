import React, { useEffect, useRef, useState } from "react";
import { Play, RotateCcw } from "lucide-react";
import { Panel } from "./Shell.jsx";
import { useWidth } from "./Charts.jsx";
import { CAP, ROUND, botQuotes, newGame, profit, seeded, setQuotes, step } from "../mm.js";

// A 45-second round of the bot's hardest job. A price wanders; you rest a bid and an ask by
// dragging two lines. Quote close and you trade often for a small edge. Leave a quote where
// it is while the price runs through it and you are filled at yesterday's price.

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const css = (name, a = 1) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue("--" + name).trim().split(/\s+/).join(",");
  return a === 1 ? `rgb(${v})` : `rgba(${v},${a})`;
};
const cents = (v) => (v > 0.5 ? "+" : v < -0.5 ? "−" : "") + Math.abs(Math.round(v)) + "¢";
const tone = (v) => (v > 0.5 ? "text-up" : v < -0.5 ? "text-down" : "text-ink");
const SPAN = 24, HISTORY = 10;     // cents of price and seconds of time on screen
const readBest = () => { try { const v = Number(localStorage.getItem("oilx-mm-best")); return Number.isFinite(v) && localStorage.getItem("oilx-mm-best") != null ? v : null; } catch (e) { return null; } };

export function MakeMarket({ S, className }) {
  const [ref, W] = useWidth();
  const cv = useRef(null), raf = useRef(0);
  const G = useRef(null);                            // everything the round needs between frames
  if (!G.current) G.current = { g: newGame(), rnd: seeded(1), path: [{ t: 0, mid: 50 }], marks: [], cam: 50, last: 0, drag: null, next: 0, kick: { bid: 0, ask: 0 }, hud: 0 };
  const [phase, setPhase] = useState("idle");        // idle | run | done
  const [mode, setMode] = useState("you");           // you | bot
  const [every, setEvery] = useState(2);
  const [hud, setHud] = useState({ p: 0, inv: 0, edge: 0, moves: 0, left: ROUND, fills: 0, picked: 0 });
  const [best, setBest] = useState(readBest);
  const live = useRef({});
  live.current = { mode, every, phase, W };
  const H = W && W < 520 ? 280 : 340;
  const nowX = W ? W - (W < 520 ? 92 : 132) : 0;

  const yOf = (p, cam) => H / 2 - (p - cam) * (H / SPAN);
  const draw = () => {
    const c = cv.current, s = G.current;
    if (!c || !W) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    const x = c.getContext("2d"), g = s.g, cam = s.cam, pps = (nowX - 8) / HISTORY;
    x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, W, H);
    // price gridlines every 5 cents
    x.font = '12px "Geist Variable", system-ui, sans-serif'; x.textBaseline = "middle"; x.textAlign = "left";
    for (let p = Math.ceil((cam - SPAN / 2) / 5) * 5; p <= cam + SPAN / 2; p += 5) {
      const y = Math.round(yOf(p, cam)) + 0.5;
      x.strokeStyle = css("line", 0.8); x.lineWidth = 1; x.beginPath(); x.moveTo(44, y); x.lineTo(W, y); x.stroke();
      if (y > 14 && y < H - 10) { x.fillStyle = css("faint"); x.fillText(p + "¢", 12, y); }
    }
    // the band you are quoting, to the right of "now"
    const yb = yOf(g.bid, cam), ya = yOf(g.ask, cam);
    x.fillStyle = css("data", 0.07); x.fillRect(nowX, ya, W - nowX, yb - ya);
    for (const [k, y] of [["bid", yb], ["ask", ya]]) {
      const off = s.kick[k];
      x.strokeStyle = css("data", 0.35); x.lineWidth = 1.5; x.beginPath(); x.moveTo(44, y + 0.5); x.lineTo(nowX, y + 0.5); x.stroke();
      x.strokeStyle = css("data"); x.lineWidth = 2; x.beginPath(); x.moveTo(nowX, y + off); x.lineTo(W, y + off); x.stroke();
    }
    // the price so far
    if (s.path.length > 1) {
      x.strokeStyle = css("ink"); x.lineWidth = 2; x.lineJoin = "round"; x.beginPath();
      s.path.forEach((pt, i) => { const px = nowX - (g.t - pt.t) * pps, py = yOf(pt.mid, cam); i ? x.lineTo(px, py) : x.moveTo(px, py); });
      x.stroke();
    }
    // fills: a good one in the quote colour, one the price ran through in the warning colour
    for (const m of s.marks) {
      const px = nowX - (g.t - m.t) * pps; if (px < 40) continue;
      const py = yOf(m.price, cam), age = g.t - m.t;
      if (age < 0.5) { x.strokeStyle = css(m.picked ? "attn" : "data", 1 - age * 2); x.lineWidth = 2; x.beginPath(); x.arc(px, py, 5 + age * 30, 0, 6.2832); x.stroke(); }
      x.fillStyle = css(m.picked ? "attn" : "data"); x.beginPath(); x.arc(px, py, 4.5, 0, 6.2832); x.fill();
      x.strokeStyle = css("surface"); x.lineWidth = 1.5; x.stroke();
    }
    x.fillStyle = css("ink"); x.beginPath(); x.arc(nowX, yOf(g.mid, cam), 5, 0, 6.2832); x.fill();
    x.strokeStyle = css("surface"); x.lineWidth = 2; x.stroke();
    // the two handles
    x.textAlign = "center";
    for (const [k, y, label] of [["ask", ya, "Ask " + g.ask + "¢"], ["bid", yb, "Bid " + g.bid + "¢"]]) {
      const w = W < 520 ? 74 : 88, h = 28, hx = W - w - 8, hy = y + s.kick[k] - h / 2, hot = s.drag === k;
      x.fillStyle = css("data", live.current.mode === "bot" ? 0.75 : 1); x.beginPath(); x.roundRect(hx, hy, w, h, 7); x.fill();
      if (hot) { x.strokeStyle = css("ink"); x.lineWidth = 2; x.stroke(); }
      x.fillStyle = css("ground"); x.font = '600 13px "Geist Variable", system-ui, sans-serif'; x.fillText(label, hx + w / 2, hy + h / 2 + 0.5);
    }
    // time used
    x.fillStyle = css("line"); x.fillRect(0, 0, W, 3);
    x.fillStyle = css("data"); x.fillRect(0, 0, W * clamp(g.t / ROUND, 0, 1), 3);
  };

  const pushHud = () => { const g = G.current.g; setHud({ p: profit(g), inv: g.inv, edge: g.edge, moves: g.moves, left: Math.max(0, ROUND - g.t), fills: g.fills, picked: g.picked }); };
  const finish = () => {
    const p = profit(G.current.g);
    pushHud(); setPhase("done");
    if (live.current.mode === "you") setBest((b) => { const n = b == null ? p : Math.max(b, p); try { localStorage.setItem("oilx-mm-best", String(n)); } catch (e) {} return n; });
  };
  const tick = (now) => {
    const s = G.current, g = s.g, dt = clamp((now - s.last) / 1000, 1 / 240, 1 / 30); s.last = now;
    if (live.current.mode === "bot" && g.t >= s.next) { const [b, a] = botQuotes(g); setQuotes(g, b, a); s.next = g.t + live.current.every; }
    for (let k = 0; k < 2; k++) for (const ev of step(g, dt / 2, s.rnd)) { s.marks.push(ev); s.kick[ev.side === "buy" ? "bid" : "ask"] = ev.side === "buy" ? 7 : -7; }
    s.path.push({ t: g.t, mid: g.mid });
    while (s.path.length > 2 && g.t - s.path[1].t > HISTORY + 0.5) s.path.shift();
    while (s.marks.length && g.t - s.marks[0].t > HISTORY + 0.5) s.marks.shift();
    s.cam += (g.mid - s.cam) * Math.min(1, dt * 2.2);                    // the view glides after the price
    s.kick.bid *= Math.exp(-dt * 12); s.kick.ask *= Math.exp(-dt * 12);
    draw();
    if (now - s.hud > 110) { s.hud = now; pushHud(); }
    if (g.over) { finish(); raf.current = 0; return; }
    raf.current = requestAnimationFrame(tick);
  };
  const start = () => {
    cancelAnimationFrame(raf.current);
    const old = G.current.g, g = newGame();
    if (live.current.mode === "you") setQuotes(g, clamp(old.bid - Math.round(old.mid) + 50, 30, 49), clamp(old.ask - Math.round(old.mid) + 50, 51, 70));
    G.current = { g, rnd: seeded((Date.now() % 2147483647) | 1), path: [{ t: 0, mid: 50 }], marks: [], cam: 50, last: performance.now(), drag: null, next: 0, kick: { bid: 0, ask: 0 }, hud: 0 };
    setPhase("run"); pushHud();
    raf.current = requestAnimationFrame(tick);
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  useEffect(() => { draw(); }, [W, phase, mode]);
  useEffect(() => {                                   // repaint when the theme flips
    const mo = new MutationObserver(() => draw());
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, [W]);

  // dragging a quote: whichever line is nearer the pointer
  const priceAt = (e) => { const b = cv.current.getBoundingClientRect(); return G.current.cam + (H / 2 - (e.clientY - b.top)) / (H / SPAN); };
  const move = (which, p) => {
    const g = G.current.g;
    if (which === "bid") setQuotes(g, Math.min(p, 98), Math.max(g.ask, Math.round(p) + 1));
    else setQuotes(g, Math.min(g.bid, Math.round(p) - 1), p);
    if (!raf.current) draw();
  };
  const down = (e) => {
    if (mode === "bot") return;
    const s = G.current, p = priceAt(e), which = Math.abs(p - s.g.bid) <= Math.abs(p - s.g.ask) ? "bid" : "ask";
    if (Math.abs(p - (which === "bid" ? s.g.bid : s.g.ask)) > 3.2) return;
    e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); s.drag = which; move(which, p);
  };
  const key = (e) => {
    if (mode === "bot") return;
    const g = G.current.g, d = { ArrowUp: [1, 1], ArrowDown: [-1, -1], ArrowRight: [-1, 1], ArrowLeft: [1, -1] }[e.key];
    if (!d) return;
    e.preventDefault(); setQuotes(g, g.bid + d[0], Math.max(g.bid + d[0] + 1, g.ask + d[1])); if (!raf.current) draw();
  };

  const mv2 = S.kalshi_score?.tiers?.maker_v2;
  const life = (S.maker_quotes || []).find((q) => q.life_min)?.life_min || 25;
  const run = phase === "run", done = phase === "done";
  const you = mode === "you";
  const verdict = !done ? null : hud.fills === 0 ? "No fills. Quote closer to the price and traders will hit you."
    : hud.picked / hud.fills > 0.35 ? "The price ran through " + (you ? "your" : "its") + " quotes on " + hud.picked + " of " + hud.fills + " fills. " + (you ? "Move them sooner, or quote wider." : "That is what a slow timer costs.")
    : Math.abs(hud.inv) >= CAP - 1 ? (you ? "You" : "It") + " ended holding " + Math.abs(hud.inv) + " contracts one way. " + (you ? "Lean your quotes to work that off." : "A slower timer leaves it stuck with them.")
    : hud.p > 0 ? "Clean round: " + hud.fills + " fills and only " + hud.picked + " of them at a stale price." : "Close. The edge was there, the price moves took it back.";
  return (
    <Panel className={className} title="Make the market" aside={
      <div className="flex flex-wrap items-center gap-3">
        {mode === "bot" && (
          <label htmlFor="mm-every" className="flex items-center gap-2 text-[13.5px] text-muted">
            Requotes every {every.toFixed(1)}s
            <input id="mm-every" type="range" min="0.5" max="10" step="0.5" value={every} onChange={(e) => setEvery(Number(e.target.value))} className="w-28 accent-[rgb(var(--data))]" />
          </label>)}
        <div className="seg" role="tablist" aria-label="Who is quoting">
          <button type="button" role="tab" aria-selected={mode === "you"} onClick={() => setMode("you")}>You</button>
          <button type="button" role="tab" aria-selected={mode === "bot"} onClick={() => setMode("bot")}>The bot</button>
        </div>
        <button type="button" onClick={start} className="btn-go">
          {phase === "idle" ? <Play className="h-3.5 w-3.5" aria-hidden="true" /> : <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />}
          {phase === "idle" ? "Start" : run ? "Restart" : "Play again"}
        </button>
      </div>}>
      <p className="note max-w-[72ch]">
        {mode === "you" ? "Drag the bid and the ask. Traders hit the nearer quote more often, and you earn the gap to the price. A quote the price runs through fills at the old price." : "The same game, played by a simple bot that only moves its quotes on a timer. Slow the timer and watch what stale quotes cost."}
      </p>
      <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
        <div><dt className="stat-l">Profit</dt><dd className={"stat-v " + tone(hud.p)}>{cents(hud.p)}</dd></div>
        <div><dt className="stat-l">Holding</dt><dd className="stat-v">{hud.inv === 0 ? "flat" : Math.abs(hud.inv) + (hud.inv > 0 ? " long" : " short")}</dd></div>
        <div><dt className="stat-l">Edge when filled</dt><dd className={"stat-v " + tone(hud.edge)}>{cents(hud.edge)}</dd></div>
        <div><dt className="stat-l">Price moves while holding</dt><dd className={"stat-v " + tone(hud.moves)}>{cents(hud.moves)}</dd></div>
      </dl>
      <div ref={ref} className="stage mt-5" style={{ height: H }}>
        <canvas ref={cv} tabIndex={0} onKeyDown={key} onPointerDown={down}
          onPointerMove={(e) => { const s = G.current; if (s.drag) move(s.drag, priceAt(e)); }}
          onPointerUp={() => { G.current.drag = null; if (!raf.current) draw(); }} onPointerCancel={() => { G.current.drag = null; }}
          style={{ width: "100%", height: H, display: "block", touchAction: "none", cursor: mode === "bot" ? "default" : "ns-resize" }}
          role="application" aria-label={"Market making game. Bid " + G.current.g.bid + " cents, ask " + G.current.g.ask + " cents. Up and down arrows move both quotes, left and right narrow and widen them."} />
        {phase === "idle" && (
          <div className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 px-6 text-center">
            <p className="mx-auto inline-block rounded-lg bg-surface/90 px-4 py-2 text-[15px] text-ink shadow-sm">{mode === "you" ? "Set your two quotes, then press Start. You have 45 seconds." : "Pick how often the bot may move its quotes, then press Start."}</p>
          </div>)}
        {done && (
          <div className="absolute inset-0 grid place-items-center bg-surface/80 px-6 text-center backdrop-blur-[2px]">
            <div>
              <p className="text-[15px] text-muted">{mode === "you" ? "You" : "The bot"} finished at</p>
              <p className={"hero-fig mt-2 " + tone(hud.p)}>{cents(hud.p)}</p>
              <p className="mx-auto mt-3 max-w-[44ch] text-[15px] text-ink">{verdict}</p>
              {mode === "you" && best != null && <p className="mt-2 text-[13.5px] text-muted">Your best round: {cents(best)}</p>}
            </div>
          </div>)}
        {run && <p className="pointer-events-none absolute right-3 top-3 rounded bg-surface/80 px-2 py-0.5 text-[13px] font-medium text-muted" aria-hidden="true">0:{String(Math.ceil(hud.left)).padStart(2, "0")}</p>}
      </div>
      <p className="note mt-3 flex flex-wrap items-center gap-x-5 gap-y-1">
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-data" aria-hidden="true" />filled with an edge</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-attn" aria-hidden="true" />the price ran through a stale quote</span>
        {mv2?.n > 0 && <span>The real bot's quotes sit for up to {life} minutes; so far they have {mv2.mean < 0 ? "lost" : "made"} {Math.abs(mv2.mean * 100).toFixed(0)}¢ a contract.</span>}
      </p>
    </Panel>
  );
}
