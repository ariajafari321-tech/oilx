import React, { useEffect, useRef, useState } from "react";
import { Play, RotateCcw, Star } from "lucide-react";
import { Panel } from "./Shell.jsx";
import { useWidth } from "./Charts.jsx";
import { CAP, LEVELS, ROUND, botTick, newBook, newMarket, profit, reportIn, seeded, setQuotes, stars, tickMarket, trade } from "../mm.js";

// A 45-second round of the bot's hardest job, played against the bot. A price wanders; you
// rest a bid and an ask. Quote close and you trade often for a small edge. Leave a quote
// where it is while the price runs through it and you are filled at the old price. A rival
// bot that requotes every two seconds trades the very same market, and that is the score to beat.

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const css = (name, a = 1) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue("--" + name).trim().split(/\s+/).join(",");
  return a === 1 ? `rgb(${v})` : `rgba(${v},${a})`;
};
const cents = (v) => (v > 0.5 ? "+" : v < -0.5 ? "−" : "") + Math.abs(Math.round(v)) + "¢";
const tone = (v) => (v > 0.5 ? "text-up" : v < -0.5 ? "text-down" : "text-ink");
const SPAN = 24, HISTORY = 10, RIVAL_EVERY = 2;      // cents of price and seconds of time on screen
const FONT = '"Geist Variable", system-ui, sans-serif';
const readBest = () => { try { const v = JSON.parse(localStorage.getItem("oilx-mm-best2") || "{}"); return v && typeof v === "object" ? v : {}; } catch (e) { return {}; } };
const fresh = (level, seed) => ({
  seed, m: newMarket(level), you: newBook(), rival: newBook(), rSt: { next: 0, near: false }, bSt: { next: 0, near: false },
  price: seeded(seed), fYou: seeded(seed * 7 + 1), fRival: seeded(seed * 13 + 5),
  path: [{ t: 0, mid: 50 }], marks: [], pops: [], cam: 50, last: 0, drag: null, off: 0, kick: { bid: 0, ask: 0 }, hud: 0, news: null, invAt: -9,
});

export function LiveQuotes({ S, className }) {
  const [ref, W] = useWidth();
  const cv = useRef(null), raf = useRef(0), timers = useRef([]);
  const G = useRef(null);
  if (!G.current) G.current = fresh("normal", 1);
  const [phase, setPhase] = useState("idle");        // idle | count | run | done
  const [count, setCount] = useState(3);
  const [mode, setMode] = useState("you");           // you | bot
  const [level, setLevel] = useState("normal");
  const [every, setEvery] = useState(2);
  const [hud, setHud] = useState({ p: 0, rival: 0, inv: 0, edge: 0, moves: 0, left: ROUND, fills: 0, picked: 0, report: null, news: null });
  const [best, setBest] = useState(readBest);
  const live = useRef({});
  live.current = { mode, every, level, phase };
  const H = W && W < 520 ? 300 : 360;
  const nowX = W ? W - (W < 520 ? 92 : 132) : 0;
  const you = mode === "you";

  const yOf = (p, cam) => H / 2 - 12 - (p - cam) * ((H - 24) / SPAN);
  const draw = () => {
    const c = cv.current, s = G.current;
    if (!c || !W) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    const x = c.getContext("2d"), m = s.m, b = s.you, cam = s.cam, pps = (nowX - 8) / HISTORY;
    x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, W, H);
    // price gridlines every 5 cents
    x.font = "12px " + FONT; x.textBaseline = "middle"; x.textAlign = "left";
    for (let p = Math.ceil((cam - SPAN / 2) / 5) * 5; p <= cam + SPAN / 2; p += 5) {
      const y = Math.round(yOf(p, cam)) + 0.5;
      if (y > H - 40) continue;
      x.strokeStyle = css("line", 0.8); x.lineWidth = 1; x.beginPath(); x.moveTo(44, y); x.lineTo(W, y); x.stroke();
      if (y > 14) { x.fillStyle = css("faint"); x.fillText(p + "¢", 12, y); }
    }
    // the band you are quoting, to the right of "now"
    const yb = yOf(b.bid, cam), ya = yOf(b.ask, cam);
    x.fillStyle = css("data", s.drag === "both" ? 0.14 : 0.07); x.fillRect(nowX, ya, W - nowX, yb - ya);
    for (const [k, y] of [["bid", yb], ["ask", ya]]) {
      x.strokeStyle = css("data", 0.35); x.lineWidth = 1.5; x.beginPath(); x.moveTo(44, y + 0.5); x.lineTo(nowX, y + 0.5); x.stroke();
      x.strokeStyle = css("data"); x.lineWidth = 2; x.beginPath(); x.moveTo(nowX, y + s.kick[k]); x.lineTo(W, y + s.kick[k]); x.stroke();
    }
    // the price so far
    if (s.path.length > 1) {
      x.strokeStyle = css("ink"); x.lineWidth = 2; x.lineJoin = "round"; x.beginPath();
      s.path.forEach((pt, i) => { const px = nowX - (m.t - pt.t) * pps, py = yOf(pt.mid, cam); i ? x.lineTo(px, py) : x.moveTo(px, py); });
      x.stroke();
    }
    // fills: a good one in the quote colour, one the price ran through in the warning colour
    for (const f of s.marks) {
      const px = nowX - (m.t - f.t) * pps; if (px < 40) continue;
      const py = yOf(f.price, cam), age = m.t - f.t;
      if (age < 0.5) { x.strokeStyle = css(f.picked ? "attn" : "data", 1 - age * 2); x.lineWidth = 2; x.beginPath(); x.arc(px, py, 5 + age * 30, 0, 6.2832); x.stroke(); }
      x.fillStyle = css(f.picked ? "attn" : "data"); x.beginPath(); x.arc(px, py, 4.5, 0, 6.2832); x.fill();
      x.strokeStyle = css("surface"); x.lineWidth = 1.5; x.stroke();
    }
    // what each fill was worth, drifting up and fading
    x.textAlign = "right"; x.font = "600 13px " + FONT;
    for (const p of s.pops) {
      const age = m.t - p.t; if (age > 1.1) continue;
      x.fillStyle = css(p.good ? "data" : "attn", 1 - age / 1.1);
      x.fillText(p.text, nowX - 12 - age * pps, yOf(p.price, cam) - 14 - age * 22);
    }
    // the price now; news makes it ring
    const py = yOf(m.mid, cam);
    if (s.news && m.t - s.news.t < 0.7) { const a = (m.t - s.news.t) / 0.7; x.strokeStyle = css("attn", 1 - a); x.lineWidth = 2.5; x.beginPath(); x.arc(nowX, py, 6 + a * 34, 0, 6.2832); x.stroke(); }
    x.fillStyle = css("ink"); x.beginPath(); x.arc(nowX, py, 5, 0, 6.2832); x.fill();
    x.strokeStyle = css("surface"); x.lineWidth = 2; x.stroke();
    // the two handles; one goes hollow when the book cannot take any more on that side
    x.textAlign = "center"; x.font = "600 13px " + FONT;
    for (const [k, y, label, off] of [["ask", ya, "Ask " + b.ask + "¢", b.inv <= -CAP], ["bid", yb, "Bid " + b.bid + "¢", b.inv >= CAP]]) {
      const w = W < 520 ? 74 : 88, h = 28, hx = W - w - 8, hy = y + s.kick[k] - h / 2, hot = s.drag === k || s.drag === "both";
      x.beginPath(); x.roundRect(hx, hy, w, h, 7);
      if (off) { x.fillStyle = css("surface"); x.fill(); x.strokeStyle = css("attn"); x.lineWidth = 2; x.stroke(); x.fillStyle = css("attn"); x.fillText(k === "bid" ? "Bid full" : "Ask full", hx + w / 2, hy + h / 2 + 0.5); continue; }
      x.fillStyle = css("data", live.current.mode === "bot" ? 0.75 : 1); x.fill();
      if (hot) { x.strokeStyle = css("ink"); x.lineWidth = 2; x.stroke(); }
      x.fillStyle = css("ground"); x.fillText(label, hx + w / 2, hy + h / 2 + 0.5);
    }
    // what you hold: one disc per contract, shorts to the left of the mark, longs to the right
    const gap = W < 520 ? 10 : 13, ix = (44 + nowX) / 2, iy = H - 18, hot = Math.abs(b.inv) >= CAP - 1;
    x.fillStyle = css("surface", 0.85); x.fillRect(ix - gap * (CAP + 1) - 40, iy - 12, gap * (2 * CAP + 2) + 80, 26);
    x.strokeStyle = css("faint"); x.lineWidth = 1.5; x.beginPath(); x.moveTo(ix, iy - 7); x.lineTo(ix, iy + 7); x.stroke();
    for (let i = 1; i <= CAP; i++) for (const sgn of [-1, 1]) {
      const held = sgn * b.inv >= i, newest = held && sgn * b.inv === i, pop = newest ? clamp(1.6 - (m.t - s.invAt) * 4, 1, 1.6) : 1;
      x.fillStyle = held ? css(hot ? "attn" : "ink") : css("line");
      x.beginPath(); x.arc(ix + sgn * i * gap, iy, (held ? 4 : 2) * pop, 0, 6.2832); x.fill();
    }
    x.font = "11.5px " + FONT; x.fillStyle = css("faint");
    x.textAlign = "right"; x.fillText("short", ix - gap * (CAP + 1), iy + 0.5);
    x.textAlign = "left"; x.fillText("long", ix + gap * (CAP + 1), iy + 0.5);
    // time used
    x.fillStyle = css("line"); x.fillRect(0, 0, W, 3);
    x.fillStyle = css("data"); x.fillRect(0, 0, W * clamp(m.t / ROUND, 0, 1), 3);
  };

  const pushHud = () => {
    const s = G.current, m = s.m, b = s.you;
    setHud({ p: profit(b, m), rival: profit(s.rival, m), inv: b.inv, edge: b.edge, moves: b.moves, left: Math.max(0, ROUND - m.t), fills: b.fills, picked: b.picked, report: reportIn(m),
      news: s.news && s.news.report && m.t - s.news.t < 1.6 ? s.news.jump : null });
  };
  const finish = () => {
    const s = G.current, p = profit(s.you, s.m);
    pushHud(); setPhase("done");
    if (live.current.mode === "you") setBest((old) => { const lv = live.current.level, n = { ...old, [lv]: old[lv] == null ? p : Math.max(old[lv], p) }; try { localStorage.setItem("oilx-mm-best2", JSON.stringify(n)); } catch (e) {} return n; });
  };
  const tick = (now) => {
    const s = G.current, m = s.m, dt = clamp((now - s.last) / 1000, 1 / 240, 1 / 30); s.last = now;
    const bot = live.current.mode === "bot";
    if (bot) botTick(s.you, m, s.bSt, live.current.every); else botTick(s.rival, m, s.rSt, RIVAL_EVERY);
    for (let k = 0; k < 2; k++) {
      const news = tickMarket(m, dt / 2, s.price);
      if (news) s.news = { ...news, t: m.t };
      for (const ev of trade(s.you, m, dt / 2, s.fYou)) {
        s.marks.push(ev); s.pops.push({ t: ev.t, price: ev.price, text: cents(ev.gain), good: !ev.picked });
        s.kick[ev.side === "buy" ? "bid" : "ask"] = ev.side === "buy" ? 7 : -7; s.invAt = m.t;
      }
      if (!bot) trade(s.rival, m, dt / 2, s.fRival);
    }
    s.path.push({ t: m.t, mid: m.mid });
    while (s.path.length > 2 && m.t - s.path[1].t > HISTORY + 0.5) s.path.shift();
    while (s.marks.length && m.t - s.marks[0].t > HISTORY + 0.5) s.marks.shift();
    while (s.pops.length && m.t - s.pops[0].t > 1.2) s.pops.shift();
    s.cam += (m.mid - s.cam) * Math.min(1, dt * 2.2);                    // the view glides after the price
    s.kick.bid *= Math.exp(-dt * 12); s.kick.ask *= Math.exp(-dt * 12);
    draw();
    if (now - s.hud > 110) { s.hud = now; pushHud(); }
    if (m.over) { finish(); raf.current = 0; return; }
    raf.current = requestAnimationFrame(tick);
  };
  const stop = () => { cancelAnimationFrame(raf.current); raf.current = 0; timers.current.forEach(clearTimeout); timers.current = []; };
  // carry the quotes you had set into a new round, re-centred on the opening price
  const carry = (s, old) => { const w = clamp(old.you.ask - old.you.bid, 2, 30), lo = clamp(50 - Math.round(w / 2), 30, 49); setQuotes(s.you, lo, lo + w); return s; };
  const start = (sameSeed) => {
    stop();
    const seed = sameSeed ?? ((Date.now() % 2147483000) | 1), s = fresh(live.current.level, seed);
    if (live.current.mode === "you") carry(s, G.current);
    G.current = s; pushHud(); draw();
    setPhase("count"); setCount(3);
    timers.current = [setTimeout(() => setCount(2), 550), setTimeout(() => setCount(1), 1100), setTimeout(() => { G.current.last = performance.now(); setPhase("run"); raf.current = requestAnimationFrame(tick); }, 1650)];
  };
  useEffect(() => stop, []);
  useEffect(() => { stop(); G.current = carry(fresh(level, 1), G.current); setPhase("idle"); pushHud(); draw(); }, [level, mode]);
  useEffect(() => { draw(); }, [W, phase]);
  useEffect(() => {                                   // repaint when the theme flips
    const mo = new MutationObserver(() => draw());
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, [W]);

  // dragging: between the lines moves both quotes together, on a line moves that one
  const priceAt = (e) => { const r = cv.current.getBoundingClientRect(); return G.current.cam + (H / 2 - 12 - (e.clientY - r.top)) / ((H - 24) / SPAN); };
  const pick = (p) => { const b = G.current.you; return p > b.bid + 0.9 && p < b.ask - 0.9 ? "both" : Math.abs(p - b.bid) <= 3 && p <= b.bid + 0.9 ? "bid" : Math.abs(p - b.ask) <= 3 && p >= b.ask - 0.9 ? "ask" : null; };
  const move = (which, p) => {
    const s = G.current, b = s.you;
    if (which === "both") { const w = b.ask - b.bid, lo = clamp(Math.round(p + s.off), 1, 99 - w); setQuotes(b, lo, lo + w); }
    else if (which === "bid") setQuotes(b, Math.min(p, 98), Math.max(b.ask, Math.round(p) + 1));
    else setQuotes(b, Math.min(b.bid, Math.round(p) - 1), p);
    if (!raf.current) draw();
  };
  const down = (e) => {
    if (!you || phase === "done") return;
    const s = G.current, p = priceAt(e), which = pick(p);
    if (!which) return;
    e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); s.drag = which; s.off = s.you.bid - p; move(which, p);
  };
  const onMove = (e) => {
    const s = G.current;
    if (s.drag) { move(s.drag, priceAt(e)); return; }
    if (!you) { e.currentTarget.style.cursor = "default"; return; }
    const k = pick(priceAt(e)); e.currentTarget.style.cursor = k === "both" ? "grab" : k ? "ns-resize" : "default";
  };
  const key = (e) => {
    if (!you) return;
    const b = G.current.you, d = { ArrowUp: [1, 1], ArrowDown: [-1, -1], ArrowRight: [-1, 1], ArrowLeft: [1, -1] }[e.key];
    if (!d) return;
    e.preventDefault(); setQuotes(b, b.bid + d[0], Math.max(b.bid + d[0] + 1, b.ask + d[1])); if (!raf.current) draw();
  };

  const mv2 = S.kalshi_score?.tiers?.maker_v2;
  const life = (S.maker_quotes || []).find((q) => q.life_min)?.life_min || 25;
  const run = phase === "run", done = phase === "done", busy = run || phase === "count";
  const won = stars(hud.p, hud.rival);
  const verdict = !done ? null : hud.fills === 0 ? "No fills. Quote closer to the price and traders will hit you."
    : hud.picked / hud.fills > 0.35 ? "The price ran through " + (you ? "your" : "its") + " quotes on " + hud.picked + " of " + hud.fills + " fills. " + (you ? "Move them sooner, or quote wider." : "That is what a slow timer costs.")
    : Math.abs(hud.inv) >= CAP - 1 ? (you ? "You" : "It") + " ended holding " + Math.abs(hud.inv) + " contracts one way. " + (you ? "Lean your quotes to work that off." : "A slower timer leaves it stuck with them.")
    : hud.p > 0 ? "Clean round: " + hud.fills + " fills and only " + hud.picked + " of them at a stale price." : "Close. The edge was there, the price moves took it back.";
  const seg = (value, set, options, label) => (
    <div className="seg" role="tablist" aria-label={label}>
      {options.map(([id, name]) => <button key={id} type="button" role="tab" aria-selected={value === id} onClick={() => set(id)}>{name}</button>)}
    </div>);
  return (
    <Panel className={className} title="Keep the quotes fresh" aside={
      <div className="flex flex-wrap items-center gap-3">
        {!you && (
          <label htmlFor="mm-every" className="flex items-center gap-2 text-[13.5px] text-muted">
            Requotes every {every.toFixed(1)}s
            <input id="mm-every" type="range" min="0.5" max="10" step="0.5" value={every} onChange={(e) => setEvery(Number(e.target.value))} className="w-28 accent-[rgb(var(--data))]" />
          </label>)}
        {seg(level, setLevel, Object.entries(LEVELS).map(([id, l]) => [id, l.name]), "Market")}
        {seg(mode, setMode, [["you", "You"], ["bot", "The bot"]], "Who is quoting")}
        <button type="button" onClick={() => start()} className="btn-go">
          {phase === "idle" ? <Play className="h-3.5 w-3.5" aria-hidden="true" /> : <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />}
          {phase === "idle" ? "Start" : busy ? "Restart" : "New market"}
        </button>
      </div>}>
      <p className="note max-w-[74ch]">
        {you ? "Traders hit the nearer quote more often, and you earn the gap to the price. A quote the price runs through fills at the old price. A bot that requotes every two seconds plays the same market: beat it."
          : "The same game, played by a simple bot that only moves its quotes on a timer. Slow the timer and watch what stale quotes cost."}
        {level === "news" && " Two reports are scheduled. Step back before each one."}
      </p>
      <dl className={"mt-5 grid grid-cols-2 gap-x-6 gap-y-4 " + (you ? "sm:grid-cols-5" : "sm:grid-cols-4")}>
        <div><dt className="stat-l">{you ? "You" : "The bot"}</dt><dd className={"stat-v " + tone(hud.p)}>{cents(hud.p)}</dd></div>
        {you && <div><dt className="stat-l">The bot, same market</dt><dd className="stat-v text-muted">{cents(hud.rival)}</dd></div>}
        <div><dt className="stat-l">Holding</dt><dd className={"stat-v " + (Math.abs(hud.inv) >= CAP - 1 ? "text-attn" : "")}>{hud.inv === 0 ? "flat" : Math.abs(hud.inv) + (hud.inv > 0 ? " long" : " short")}</dd></div>
        <div><dt className="stat-l">Edge when filled</dt><dd className={"stat-v " + tone(hud.edge)}>{cents(hud.edge)}</dd></div>
        <div><dt className="stat-l">Price moves while holding</dt><dd className={"stat-v " + tone(hud.moves)}>{cents(hud.moves)}</dd></div>
      </dl>
      <div ref={ref} className="stage mt-5" style={{ height: H }}>
        <canvas ref={cv} tabIndex={0} onKeyDown={key} onPointerDown={down} onPointerMove={onMove}
          onPointerUp={() => { G.current.drag = null; if (!raf.current) draw(); }} onPointerCancel={() => { G.current.drag = null; }}
          style={{ width: "100%", height: H, display: "block", touchAction: "none" }}
          role="application" aria-label={"Market making game. Bid " + G.current.you.bid + " cents, ask " + G.current.you.ask + " cents. Up and down arrows move both quotes, left and right narrow and widen them."} />
        {phase === "idle" && (
          <div className="pointer-events-none absolute inset-x-0 top-[26%] -translate-y-1/2 px-6 text-center">
            <p className="mx-auto inline-block max-w-[46ch] rounded-lg bg-surface/90 px-4 py-2 text-[15px] leading-snug text-ink shadow-sm">
              {you ? "Drag between the two lines to move both quotes. Drag one line to set it alone. Then press Start." : "Pick how often the bot may move its quotes, then press Start."}
            </p>
          </div>)}
        {phase === "count" && <p className="pointer-events-none absolute inset-0 grid place-items-center text-[88px] font-semibold leading-none tracking-[-0.04em] text-ink/80" aria-live="assertive">{count}</p>}
        {run && hud.news != null && <p className="pointer-events-none absolute left-1/2 top-4 -translate-x-1/2 whitespace-nowrap rounded-full bg-attn px-3.5 py-1 text-[13.5px] font-medium text-surface">Report out: {cents(hud.news)}</p>}
        {run && hud.news == null && hud.report != null && hud.report <= 5 && <p className="pointer-events-none absolute left-1/2 top-4 -translate-x-1/2 whitespace-nowrap rounded-full border border-attn bg-surface px-3.5 py-1 text-[13.5px] font-medium text-attn" role="status">Report in {Math.max(1, Math.ceil(hud.report))}</p>}
        {done && (
          <div className="absolute inset-0 grid place-items-center bg-surface/85 px-6 text-center backdrop-blur-[2px]">
            <div>
              {you && <p className="flex justify-center gap-1.5" role="img" aria-label={won + " of 3 stars"}>
                {[1, 2, 3].map((i) => <Star key={i} className={"h-6 w-6 " + (i <= won ? "fill-data text-data" : "text-line")} aria-hidden="true" />)}</p>}
              <p className={"hero-fig mt-3 " + tone(hud.p)}>{cents(hud.p)}</p>
              {you && <p className="mt-2 text-[15px] text-muted">The bot made {cents(hud.rival)} on the same market{hud.p > hud.rival ? ". You beat it." : hud.p === hud.rival ? "." : ". It beat you."}</p>}
              <p className="mx-auto mt-2 max-w-[46ch] text-[15px] text-ink">{verdict}</p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button type="button" className="btn" onClick={() => start(G.current.seed)}>Same market again</button>
                <button type="button" className="btn-go" onClick={() => start()}>New market</button>
              </div>
              {you && best[level] != null && <p className="mt-3 text-[13.5px] text-muted">Your best on {LEVELS[level].name}: {cents(best[level])}</p>}
            </div>
          </div>)}
        {run && <p className="pointer-events-none absolute right-3 top-3 rounded bg-surface/80 px-2 py-0.5 text-[13px] font-medium text-muted" aria-hidden="true">0:{String(Math.ceil(hud.left)).padStart(2, "0")}</p>}
      </div>
      <p className="note mt-3 flex flex-wrap items-center gap-x-5 gap-y-1">
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-data" aria-hidden="true" />filled with an edge</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-attn" aria-hidden="true" />the price ran through a stale quote</span>
        <span>Stars: one for a profit, two for beating the bot, three for beating it by 20¢.</span>
        {mv2?.n > 0 && <span>The real bot's quotes sit for up to {life} minutes; so far they have {mv2.mean < 0 ? "lost" : "made"} {Math.abs(mv2.mean * 100).toFixed(0)}¢ a contract.</span>}
      </p>
    </Panel>
  );
}
