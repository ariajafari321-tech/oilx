import React, { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Lightbulb, Minus, Play, Plus, RotateCcw } from "lucide-react";
import { Panel } from "./Shell.jsx";
import { FACE, HANDS, MAX_UNITS, ROLES, START, TURNS, autoPlay, bounds, breakdown, dealHand, fair, hidden, legal, makerFor, maxSpread, newGame, position, quote, respond, restAvg, reveal, settle, showing, truth, turnRnd, unsure } from "../cards.js";

// "Make me a market", the card game trading firms play in interviews. Four cards, some face
// down, and the hand settles at their sum. You and three traders take turns quoting a bid and
// an ask on that sum. The traders know different amounts about the hidden cards, so every
// fill tells you something, and a market that is too tight gets picked off by the one who knows.

const CLOCK = 20;                                    // seconds per decision on the hard table
const GLYPH = { spade: "♠", heart: "♥", diamond: "♦", club: "♣" };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const pts = (v) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v);
const tone = (v) => (v > 0 ? "text-up" : v < 0 ? "text-down" : "text-ink");
const readBest = () => { try { const v = JSON.parse(localStorage.getItem("oilx-cards-best") || "{}"); return v && typeof v === "object" ? v : {}; } catch (e) { return {}; } };
const IDLE = { phase: "idle", hands: [], trades: [], acts: {}, right: 0, asked: 0 };

// ---- the game as pure steps over one state object ----
function enterTurn(S) {
  const who = makerFor(S.h, S.t), [lo, hi] = bounds(S.cards), w = maxSpread(S.cards);
  if (who === "you") {
    const width = S.bid == null ? w : Math.min(S.ask - S.bid, w), mid = S.bid == null ? (lo + hi) / 2 : clamp((S.bid + S.ask) / 2, lo, hi);
    const [bid, ask] = legal(S.cards, mid - width / 2, mid - width / 2 + width);
    return { ...S, who, phase: "make", bid, ask, bq: null, answers: [], shown: 0, acts: {}, said: null };
  }
  const seat = S.game.seats[who], bq = quote(seat.role, S.cards, turnRnd(S.seed, S.h, S.t));
  return { ...S, who, phase: "take", bq, answers: [], shown: 0, acts: { [seat.name]: "makes the market" }, said: null };
}
function enterHand(S, h) {
  const cards = dealHand(S.seed, h), [lo, hi] = bounds(cards);
  return enterTurn({ ...S, h, t: 0, cards, trades: [], dom: [lo - 2, hi + 2], sum: null, pnl: 0, quiz: null, bid: null, ask: null });
}
const post = (S) => {
  if (S.phase !== "make") return S;
  const rnd = turnRnd(S.seed, S.h, S.t);
  return { ...S, phase: "answers", shown: 0, answers: S.game.seats.map((seat) => ({ seat: seat.name, ...respond(seat.role, S.cards, S.bid, S.ask, rnd) })) };
};
const showAnswer = (i) => (S) => {
  const a = S.answers[i];
  if (S.phase !== "answers" || !a || S.shown > i) return S;
  const buy = a.side === "buy", px = buy ? S.ask : S.bid;
  return { ...S, shown: i + 1, trades: a.side === "pass" ? S.trades : [...S.trades, { side: buy ? -1 : 1, px, units: a.units, with: a.seat, made: true }],
    acts: { ...S.acts, [a.seat]: a.side === "pass" ? "passes" : (buy ? "buys " : "sells ") + a.units + " at " + px } };
};
const take = (side) => (S) => {
  if (S.phase !== "take") return S;
  const seat = S.game.seats[S.who].name, px = side > 0 ? S.bq[1] : S.bq[0];
  return { ...S, phase: "pause", said: side === 0 ? "You pass." : "You " + (side > 0 ? "buy " : "sell ") + S.units + " at " + px + ".",
    trades: side === 0 ? S.trades : [...S.trades, { side, px, units: S.units, with: seat, made: false }] };
};
const flip = (S) => { const cards = S.cards.map((c) => ({ ...c })); reveal(cards); return { ...S, cards, phase: "turned" }; };
const advance = (S) => {
  if (S.t + 1 < TURNS) return enterTurn({ ...S, t: S.t + 1 });
  const sum = truth(S.cards);
  return { ...S, phase: "settled", sum, pnl: settle(S.trades, sum), acts: {}, quiz: S.trades.length ? { val: "", state: "ask" } : null };
};
const nextHand = (S) => {
  const hands = [...S.hands, { trades: S.trades, sum: S.sum, pnl: S.pnl }];
  return S.h + 1 < HANDS ? enterHand({ ...S, hands }, S.h + 1) : { ...S, hands, phase: "over" };
};

function Card({ c, still }) {
  const face = FACE[c.v];
  return (
    <motion.div initial={still ? false : { rotateY: 90, opacity: 0.4 }} animate={{ rotateY: 0, opacity: 1 }} transition={{ duration: 0.3, ease: [0.2, 0.7, 0.2, 1] }}
      className={"grid h-[92px] w-[66px] shrink-0 place-items-center rounded-xl border sm:h-[116px] sm:w-[84px] " + (c.up ? "border-line bg-ground" : "border-line bg-sunk")}
      style={c.up ? undefined : { backgroundImage: "repeating-linear-gradient(135deg, rgb(var(--line)) 0 1.5px, transparent 1.5px 9px)" }}
      role="img" aria-label={c.up ? (face || c.v) + " of " + c.suit + "s, worth " + c.v : "A face-down card"}>
      {c.up && (
        <span className="text-center leading-none">
          <span className="fig block text-[34px] sm:text-[44px]">{face || c.v}</span>
          <span className="mt-1.5 block text-[13px] text-muted">{GLYPH[c.suit]}{face ? " " + c.v : ""}</span>
        </span>)}
    </motion.div>
  );
}

// The price line: everything the hand could have settled at when it was dealt, the part that
// is still possible, the market being quoted, your trades, and at the end the sum itself.
function Line({ S, drag, onQuote }) {
  const ref = useRef(null), grab = useRef(null);
  const [d0, d1] = S.dom, [lo, hi] = bounds(S.cards), pct = (p) => ((p - d0) / (d1 - d0)) * 100;
  const mine = S.bid != null && ["make", "answers"].includes(S.phase), theirs = S.bq && ["take", "pause"].includes(S.phase);
  const band = mine ? [S.bid, S.ask] : theirs ? S.bq : null, w = maxSpread(S.cards);
  const at = (e) => { const r = ref.current.getBoundingClientRect(); return d0 + ((e.clientX - r.left) / r.width) * (d1 - d0); };
  const move = (p) => {
    const g = grab.current;
    if (g.which === "both") { const width = S.ask - S.bid, b = clamp(Math.round(p + g.off), d0, d1 - width); onQuote(b, b + width); }
    else if (g.which === "bid") { const b = clamp(Math.round(p), d0, d1 - 1); onQuote(b, clamp(S.ask, b + 1, b + w)); }
    else { const a = clamp(Math.round(p), d0 + 1, d1); onQuote(clamp(S.bid, a - w, a - 1), a); }
  };
  const down = (e) => {
    if (!drag) return;
    const p = at(e), which = p > S.bid + 0.5 && p < S.ask - 0.5 ? "both" : Math.abs(p - S.bid) <= Math.abs(p - S.ask) ? "bid" : "ask";
    e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); grab.current = { which, off: S.bid - p }; move(p);
  };
  const key = (e) => {
    if (!drag) return;
    const width = S.ask - S.bid, k = e.key;
    if (k === "ArrowLeft" || k === "ArrowRight") { const b = clamp(S.bid + (k === "ArrowLeft" ? -1 : 1), d0, d1 - width); onQuote(b, b + width); }
    else if (k === "ArrowUp" && width < w) onQuote(S.bid, S.ask + 1);
    else if (k === "ArrowDown" && width > 1) onQuote(S.bid, S.ask - 1);
    else return;
    e.preventDefault();
  };
  const ticks = []; for (let p = Math.ceil((d0 + 1) / 5) * 5; p <= d1 - 1; p += 5) ticks.push(p);
  const done = S.phase === "settled", marked = done && !(S.quiz && S.quiz.state === "ask");
  return (
    <div ref={ref} tabIndex={drag ? 0 : -1} onKeyDown={key} onPointerDown={down} onPointerMove={(e) => grab.current && move(at(e))}
      onPointerUp={() => { grab.current = null; }} onPointerCancel={() => { grab.current = null; }}
      className={"relative mx-auto h-[84px] w-full max-w-[720px] select-none rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-data/50 " + (drag ? "cursor-ew-resize" : "")}
      style={{ touchAction: drag ? "none" : "auto" }} role="group"
      aria-label={drag ? "Your market: " + S.bid + " at " + S.ask + ". Left and right arrows move it, up and down widen and narrow it." : "Price line"}>
      <div className="absolute inset-x-0 top-[41px] h-px bg-line" />
      {!done && <div className="absolute top-[39px] h-[5px] rounded-full bg-ink/20 transition-all duration-500" style={{ left: pct(lo) + "%", width: Math.max(0.6, pct(hi) - pct(lo)) + "%" }} />}
      {ticks.map((p) => <span key={p} className="absolute top-[64px] -translate-x-1/2 text-[12px] text-faint" style={{ left: pct(p) + "%" }}>{p}</span>)}
      {band && (<>
        <div className={"absolute top-[26px] h-[31px] rounded-[5px] border-x-[3px] " + (mine ? "border-data bg-data/15" : "border-ink bg-ink/10")} style={{ left: pct(band[0]) + "%", width: pct(band[1]) - pct(band[0]) + "%" }} />
        <span className={"fig absolute top-0 -translate-x-full pr-1 text-[17px] " + (mine ? "text-data" : "text-ink")} style={{ left: pct(band[0]) + "%" }}>{band[0]}</span>
        <span className={"fig absolute top-0 pl-1 text-[17px] " + (mine ? "text-data" : "text-ink")} style={{ left: pct(band[1]) + "%" }}>{band[1]}</span>
      </>)}
      {S.trades.map((t, i) => {
        const p = t.side * (S.sum - t.px);
        return <span key={i} className={"absolute h-[9px] w-[9px] -translate-x-1/2 rounded-full ring-2 ring-surface " + (marked ? (p > 0 ? "bg-up" : p < 0 ? "bg-down" : "bg-muted") : "bg-ink")}
          style={{ left: pct(t.px) + "%", top: t.side > 0 ? 47 : 28 }} title={(t.side > 0 ? "Bought " : "Sold ") + t.units + " at " + t.px} />;
      })}
      {done && (
        <motion.div initial={{ y: -26, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ type: "spring", stiffness: 380, damping: 17 }} className="absolute top-0 h-[60px] -translate-x-1/2" style={{ left: pct(S.sum) + "%" }}>
          <span className="absolute left-1/2 top-[20px] h-[40px] w-[2px] -translate-x-1/2 bg-ink" />
          <span className="fig absolute left-1/2 top-[-2px] -translate-x-1/2 whitespace-nowrap rounded bg-ink px-1.5 py-0.5 text-[14px] text-ground">{S.sum}</span>
        </motion.div>)}
    </div>
  );
}

function Step({ label, value, onLess, onMore, less, more }) {
  return (
    <div className="inline-flex items-center gap-1.5">
      <span className="mr-1 text-[13.5px] text-muted">{label}</span>
      <button type="button" className="btn !px-2" onClick={onLess} disabled={!less} aria-label={label + " down"}><Minus className="h-3.5 w-3.5" aria-hidden="true" /></button>
      <span className="fig w-9 text-center text-[19px]">{value}</span>
      <button type="button" className="btn !px-2" onClick={onMore} disabled={!more} aria-label={label + " up"}><Plus className="h-3.5 w-3.5" aria-hidden="true" /></button>
    </div>
  );
}

export function MakeMarket({ className }) {
  const [S, setS] = useState(IDLE);
  const [table, setTable] = useState("easy");
  const [hint, setHint] = useState(false);
  const [left, setLeft] = useState(CLOCK);
  const [best, setBest] = useState(readBest);
  const still = useReducedMotion();
  const hard = S.phase === "idle" ? table === "hard" : S.hard;

  const start = (seed) => { const s = seed ?? ((Date.now() % 2147480000) | 1); setHint(false); setS(enterHand({ ...IDLE, seed: s, hard: table === "hard", units: 1, game: newGame(s, { shuffle: table === "hard" }) }, 0)); };

  // the table's own pace: answers arrive one at a time, then the next card turns
  useEffect(() => {
    if (S.phase === "answers") {
      const ids = S.answers.map((_, i) => setTimeout(() => setS(showAnswer(i)), 430 * (i + 1)));
      ids.push(setTimeout(() => setS(flip), 430 * S.answers.length + 850));
      return () => ids.forEach(clearTimeout);
    }
    if (S.phase === "pause") { const id = setTimeout(() => setS(flip), 650); return () => clearTimeout(id); }
    if (S.phase === "turned") { const id = setTimeout(() => setS(advance), S.t + 1 < TURNS ? 850 : 600); return () => clearTimeout(id); }
  }, [S.phase, S.h, S.t, S.seed]);
  // the hard table's clock: out of time posts the market as it stands, or passes
  useEffect(() => {
    if (!S.hard || (S.phase !== "make" && S.phase !== "take")) return;
    const t0 = Date.now(); setLeft(CLOCK);
    const id = setInterval(() => {
      const l = CLOCK - (Date.now() - t0) / 1000; setLeft(Math.max(0, l));
      if (l <= 0) { clearInterval(id); setS((s) => (s.phase === "make" ? post(s) : take(0)(s))); }
    }, 200);
    return () => clearInterval(id);
  }, [S.phase, S.h, S.t, S.seed, S.hard]);
  useEffect(() => { setS(IDLE); }, [table]);
  useEffect(() => {
    if (S.phase !== "over") return;
    const total = S.hands.reduce((a, h) => a + h.pnl, 0), k = S.hard ? "hard" : "easy";
    setBest((old) => { const n = { ...old, [k]: old[k] == null ? total : Math.max(old[k], total) }; try { localStorage.setItem("oilx-cards-best", JSON.stringify(n)); } catch (e) {} return n; });
  }, [S.phase]);

  const playing = S.phase !== "idle" && S.phase !== "over";
  const banked = S.hands.reduce((a, h) => a + h.pnl, 0), pos = playing ? position(S.trades) : 0;
  const setQuote = (bid, ask) => setS((s) => (s.phase === "make" ? { ...s, bid, ask } : s));
  const check = () => setS((s) => { const v = Number(String(s.quiz.val).replace("−", "-").replace("+", "").trim()), ok = s.quiz.val.trim() !== "" && v === s.pnl; return { ...s, quiz: { ...s.quiz, state: ok ? "right" : "wrong" }, asked: s.asked + 1, right: s.right + (ok ? 1 : 0) }; });
  const seg = (
    <div className="seg" role="tablist" aria-label="Table">
      {[["easy", "Easy table"], ["hard", "Hard table"]].map(([id, name]) => <button key={id} type="button" role="tab" aria-selected={table === id} onClick={() => setTable(id)}>{name}</button>)}
    </div>);

  let body = null;
  if (S.phase === "idle") {
    body = (
      <div className="px-6 py-12 text-center sm:py-16">
        <div className="flex justify-center gap-2.5 sm:gap-3">{[{ v: 9, suit: "heart", up: true }, { up: false }, { up: false }, { up: false }].map((c, i) => <Card key={i} c={c} still />)}</div>
        <p className="mx-auto mt-7 max-w-[50ch] text-[16px] leading-snug text-ink">Four cards, three face down. The hand settles at their sum. Quote a bid and an ask on it, or take someone else's.</p>
        <p className="mx-auto mt-2 max-w-[50ch] text-[14.5px] leading-snug text-muted">{hard ? "You are not told which trader knows the cards, and you have " + CLOCK + " seconds a decision." : "Ada has seen most of the hidden cards. Ben has a rough idea. Cy is guessing."}</p>
        <button type="button" className="btn-go mt-6" onClick={() => start()}><Play className="h-3.5 w-3.5" aria-hidden="true" />Deal</button>
        {best[table] != null && <p className="mt-4 text-[13.5px] text-muted">Your best on this table: {pts(best[table])}</p>}
      </div>);
  } else if (S.phase === "over") {
    const b = breakdown(S.hands), careful = autoPlay(S.seed, "careful", { shuffle: S.hard }).total;
    const sharp = S.game.seats.find((s) => s.role === "sharp").name, loose = S.game.seats.find((s) => s.role === "loose").name;
    const verdict = b.total > careful && b.total > 0 ? "You beat the careful player on the same cards."
      : b.by[sharp] <= -8 ? sharp + " had seen the cards and took " + -b.by[sharp] + " from you. When " + sharp + " trades your market, it is wrong in that direction: move the whole market that way before you quote again."
      : b.by[loose] <= 0 ? loose + " was guessing, and you made nothing from it. Those are the prices to take, and to take in size."
      : b.made < 0 ? "Your own markets lost " + -b.made + ". Quote wider while cards are hidden, and move the whole market when someone informed trades it."
      : "Solid. The careful player's edge is size: up to " + MAX_UNITS + " when " + loose + " is wrong.";
    body = (
      <div className="px-5 py-9 text-center sm:px-8">
        <p className="text-[14.5px] text-muted">Four hands, {START} to start</p>
        <p className={"hero-fig mt-2 " + tone(b.total)}>{pts(b.total)}</p>
        <p className="mt-2 text-[15px] text-muted">You finish on {START + b.total}. A careful player made {pts(careful)} on the same cards.</p>
        <p className="mx-auto mt-3 max-w-[54ch] text-[15px] leading-snug text-ink">{verdict}</p>
        <table className="mx-auto mt-6 w-full max-w-[460px] text-left text-[14.5px]">
          <thead><tr><th className="th pr-4">Trader</th><th className="th">What they knew</th><th className="th text-right">You made</th></tr></thead>
          <tbody>
            {S.game.seats.map((s) => <tr key={s.name}><td className="td pr-4 font-medium">{s.name}</td><td className="td text-muted">{ROLES[s.role].label}</td><td className={"td fig text-right " + tone(b.by[s.name])}>{pts(b.by[s.name])}</td></tr>)}
          </tbody>
        </table>
        <p className="mt-4 text-[14px] text-muted">From your own markets {pts(b.made)}. From taking theirs {pts(b.took)}.{S.asked > 0 && " P&L sums right: " + S.right + " of " + S.asked + "."}</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <button type="button" className="btn" onClick={() => start(S.seed)}>Same cards again</button>
          <button type="button" className="btn-go" onClick={() => start()}>New game</button>
        </div>
      </div>);
  } else {
    const [lo, hi] = bounds(S.cards), h = hidden(S.cards), w = maxSpread(S.cards), maker = S.who === "you" ? null : S.game.seats[S.who];
    const open = S.quiz && S.quiz.state === "ask";
    const avg = pos === 0 ? 0 : (S.trades.reduce((a, t) => a + t.side * t.units * t.px, 0)) / pos;   // the price that leaves you flat at zero P&L
    body = (
      <div className="px-4 pb-6 pt-7 sm:px-8">
        {S.hard && (S.phase === "make" || S.phase === "take") && (<>
          <div className="absolute inset-x-0 top-0 h-[3px] bg-line"><div className={"h-full transition-[width] duration-200 ease-linear " + (left < 6 ? "bg-attn" : "bg-data")} style={{ width: (left / CLOCK) * 100 + "%" }} /></div>
          <p className={"absolute right-3 top-3 text-[13px] font-medium " + (left < 6 ? "text-attn" : "text-muted")} aria-hidden="true">0:{String(Math.ceil(left)).padStart(2, "0")}</p>
        </>)}
        <div className="flex justify-center gap-2.5 sm:gap-3">{S.cards.map((c, i) => <Card key={S.h + "-" + i + (c.up ? "u" : "d")} c={c} still={still} />)}</div>
        <p className="mt-4 text-center text-[14.5px] text-muted">
          {S.phase === "settled" ? <>All four are up. The hand settles at <span className="fig text-ink">{S.sum}</span>.</>
            : <>Showing <span className="fig text-ink">{showing(S.cards)}</span>, {h} hidden. Can still settle from {lo} to {hi}.</>}
        </p>
        {hint && !S.hard && S.phase !== "settled" && h > 0 && (
          <p className="mx-auto mt-2 max-w-[76ch] text-center text-[14px] leading-snug text-ink">
            {showing(S.cards)} showing + {h} hidden × {restAvg(S.cards).toFixed(1)} each = about <span className="fig">{fair(S.cards).toFixed(1)}</span>. The hidden cards can move it about {Math.round(unsure(S.cards))} either way.
          </p>)}
        <div className="mt-5"><Line S={S} drag={S.phase === "make"} onQuote={setQuote} /></div>
        {S.phase !== "settled" && <p className="mt-1 text-center text-[13.5px] text-muted">{pos === 0 ? (S.trades.length ? "You are flat on this hand." : "No position yet.") : <>You are {pos > 0 ? "long" : "short"} <span className="fig text-ink">{Math.abs(pos)}</span> at an average of <span className="fig text-ink">{avg.toFixed(1)}</span>.</>}</p>}

        <div className="mt-4 min-h-[128px] text-center" aria-live="polite">
          {(S.phase === "make" || S.phase === "answers") && (<>
            <p className="text-[14.5px] text-muted">Your market</p>
            <p className="fig mt-1 text-[34px] leading-none text-data">{S.bid} <span className="text-[19px] font-medium text-muted">at</span> {S.ask}</p>
            {S.phase === "make" ? (<>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
                <Step label="Bid" value={S.bid} less={S.bid > S.dom[0]} more={S.bid < S.dom[1] - 1} onLess={() => setQuote(S.bid - 1, Math.min(S.ask, S.bid - 1 + w))} onMore={() => setQuote(S.bid + 1, Math.max(S.ask, S.bid + 2))} />
                <Step label="Ask" value={S.ask} less={S.ask > S.dom[0] + 1} more={S.ask < S.dom[1]} onLess={() => setQuote(Math.min(S.bid, S.ask - 2), S.ask - 1)} onMore={() => setQuote(Math.max(S.bid, S.ask + 1 - w), S.ask + 1)} />
                <button type="button" className="btn-go" onClick={() => setS(post)}>Post {S.bid} at {S.ask}</button>
              </div>
              <p className="mt-2.5 text-[13.5px] text-muted">{S.ask - S.bid} wide. Up to {w} allowed with {h} hidden. Drag the band on the line to move it.</p>
            </>) : <p className="mt-3 text-[14.5px] text-muted">{S.shown < S.answers.length ? "The table is answering." : S.trades.some((t) => t.made) ? "Done. Next card." : "Nobody trades. Next card."}</p>}
          </>)}
          {(S.phase === "take" || S.phase === "pause") && maker && (<>
            <p className="text-[14.5px] text-muted">{maker.name} makes the market</p>
            <p className="fig mt-1 text-[34px] leading-none">{S.bq[0]} <span className="text-[19px] font-medium text-muted">at</span> {S.bq[1]}</p>
            {S.phase === "take" ? (
              <div className="mt-3 flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
                <Step label="Size" value={S.units} less={S.units > 1} more={S.units < MAX_UNITS} onLess={() => setS((s) => ({ ...s, units: s.units - 1 }))} onMore={() => setS((s) => ({ ...s, units: s.units + 1 }))} />
                <span className="inline-flex gap-2">
                  <button type="button" className="btn" onClick={() => setS(take(-1))}>Sell {S.units} at {S.bq[0]}</button>
                  <button type="button" className="btn" onClick={() => setS(take(0))}>Pass</button>
                  <button type="button" className="btn" onClick={() => setS(take(1))}>Buy {S.units} at {S.bq[1]}</button>
                </span>
              </div>) : <p className="mt-3 text-[15px] text-ink">{S.said}</p>}
          </>)}
          {S.phase === "turned" && <p className="pt-9 text-[15px] text-muted">{S.t + 1 < TURNS ? "A card turns." : "The last card turns."}</p>}
          {S.phase === "settled" && (<>
            {S.trades.length === 0 ? <p className="pt-3 text-[15px] text-muted">You made no trades this hand.</p> : (
              <table className="mx-auto w-full max-w-[440px] text-left text-[14.5px]">
                <tbody>
                  {S.trades.map((t, i) => { const p = t.side * t.units * (S.sum - t.px); return (
                    <tr key={i}><td className="td">{t.side > 0 ? "Bought " : "Sold "}<span className="fig">{t.units}</span> at <span className="fig">{t.px}</span></td>
                      <td className="td text-muted">{t.made ? "your market, " : "their market, "}{t.with}</td>
                      <td className={"td fig w-14 text-right " + (open ? "text-faint" : tone(p))}>{open ? "?" : pts(p)}</td></tr>); })}
                  <tr><td className="pt-2.5 font-medium" colSpan={2}>This hand</td><td className={"fig pt-2.5 text-right " + (open ? "text-faint" : tone(S.pnl))}>{open ? "?" : pts(S.pnl)}</td></tr>
                </tbody>
              </table>)}
            {open ? (
              <form className="mt-4 flex flex-wrap items-center justify-center gap-2" onSubmit={(e) => { e.preventDefault(); check(); }}>
                <label htmlFor="mm-pnl" className="text-[14.5px] text-ink">Your P&L on this hand?</label>
                <input id="mm-pnl" inputMode="text" autoComplete="off" value={S.quiz.val} onChange={(e) => setS((s) => ({ ...s, quiz: { ...s.quiz, val: e.target.value } }))}
                  className="fig w-20 rounded-md border border-line bg-ground px-2.5 py-1.5 text-center text-[17px] text-ink outline-none focus:border-data" placeholder="+0" />
                <button type="submit" className="btn-go">Check</button>
                <button type="button" className="btn" onClick={() => setS((s) => ({ ...s, quiz: { ...s.quiz, state: "shown" } }))}>Show me</button>
              </form>) : (
              <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                {S.quiz?.state === "right" && <span className="text-[14.5px] font-medium text-up">Right.</span>}
                {S.quiz?.state === "wrong" && <span className="text-[14.5px] text-muted">Not quite: it was {pts(S.pnl)}.</span>}
                <button type="button" className="btn-go" onClick={() => setS(nextHand)}>{S.h + 1 < HANDS ? "Next hand" : "See the result"}</button>
              </div>)}
          </>)}
        </div>

        {S.phase !== "settled" && (
          <ul className="mx-auto mt-5 grid max-w-[720px] grid-cols-3 gap-x-3 border-t border-line pt-4 text-left">
            {S.game.seats.map((s) => { const act = S.acts[s.name], traded = act && act !== "passes" && act !== "makes the market"; return (
              <li key={s.name} className="min-w-0">
                <p className="text-[15px] font-medium text-ink">{s.name}</p>
                <p className="text-[12.5px] leading-snug text-faint">{S.hard ? "not told what they know" : ROLES[s.role].label}</p>
                <p className={"mt-1 min-h-[20px] text-[14px] " + (traded ? "font-medium text-ink" : "text-muted")}>{act || (S.phase === "answers" ? "…" : "")}</p>
              </li>); })}
          </ul>)}
      </div>);
  }

  return (
    <Panel className={className} title="Make the market" aside={
      <div className="flex flex-wrap items-center gap-3">
        {playing && !S.hard && <button type="button" className="btn" aria-pressed={hint} onClick={() => setHint((v) => !v)}><Lightbulb className="h-3.5 w-3.5" aria-hidden="true" />{hint ? "Hide the maths" : "Show the maths"}</button>}
        {seg}
        {S.phase !== "idle" && <button type="button" className="btn" onClick={() => start()}><RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />New game</button>}
      </div>}>
      <p className="note max-w-[74ch]">
        The card game trading firms use in interviews. An unseen card is worth 8 on average. Quote wide while cards are hidden, watch who trades against you, and only take a price from someone who knows less than you do.
      </p>
      <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
        <div><dt className="stat-l">Hand</dt><dd className="stat-v">{S.phase === "idle" ? "–" : Math.min(HANDS, (S.h ?? 0) + 1) + " of " + HANDS}</dd></div>
        <div><dt className="stat-l">Balance</dt><dd className="stat-v">{START + banked + (S.phase === "settled" && !(S.quiz && S.quiz.state === "ask") ? S.pnl : 0)}</dd></div>
        <div><dt className="stat-l">Holding this hand</dt><dd className="stat-v">{pos === 0 ? "flat" : Math.abs(pos) + (pos > 0 ? " long" : " short")}</dd></div>
        <div><dt className="stat-l">P&L sums right</dt><dd className="stat-v">{S.asked ? S.right + " of " + S.asked : "–"}</dd></div>
      </dl>
      <div className="stage mt-5">{body}</div>
    </Panel>
  );
}
