import React, { useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Play, RotateCcw } from "lucide-react";
import { Panel } from "./Shell.jsx";
import { useWidth } from "./Charts.jsx";
import { HORIZON, LOOKBACK, ROUNDS, brier, makeGame, tally } from "../odds.js";

// The bot's other job, played by hand: put a number on an uncertain thing, then get graded.
// Each round is a real stretch of WTI history with the dates hidden. You say how likely it is
// to close above a line five trading days later, and the miss is scored the way the bot's
// forecasts are scored: squared, so being confidently wrong costs four times being unsure.

const usd = (v) => "$" + v.toFixed(2);
const sc = (v) => (v == null ? "–" : v.toFixed(3));
const week = (iso) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function Chart({ r, shown, still }) {
  const [ref, W] = useWidth();
  const H = W && W < 520 ? 220 : 270, L = 8, R = W - 8, T = 18, B = H - 30, n = LOOKBACK + HORIZON;
  // the vertical range comes from what you can see plus room for a normal week, so it gives nothing away
  const hist = r.history.map((p) => p.value), room = r.last * r.vol * Math.sqrt(HORIZON / 252) * 3;
  let lo = Math.min(...hist, r.strike, r.last - room), hi = Math.max(...hist, r.strike, r.last + room);
  if (shown) { lo = Math.min(lo, ...r.future.map((p) => p.value)); hi = Math.max(hi, ...r.future.map((p) => p.value)); }
  const x = (i) => L + (i / (n - 1)) * (R - L), y = (v) => B - ((v - lo) / (hi - lo || 1)) * (B - T);
  const path = (pts, i0) => pts.map((v, i) => (i ? "L" : "M") + x(i0 + i).toFixed(1) + " " + y(v).toFixed(1)).join(" ");
  const fut = [r.last, ...r.future.map((p) => p.value)], xs = x(LOOKBACK - 1), ys = y(r.strike);
  return (
    <div ref={ref} style={{ height: H }}>
      {W > 0 && (
        <svg width={W} height={H} role="img" aria-label={"Thirty trading days of WTI ending at " + usd(r.last) + ", with a line at " + usd(r.strike) + (shown ? ". Five days later it closed at " + usd(r.end) + "." : ". The next five days are hidden.")}>
          <rect x={xs} y={T - 6} width={R - xs} height={B - T + 12} rx="6" fill="rgb(var(--data) / 0.07)" />
          <line x1={L} x2={R} y1={ys} y2={ys} stroke="rgb(var(--data))" strokeWidth="1.5" strokeDasharray="5 5" />
                    <path d={path(hist, 0)} fill="none" stroke="rgb(var(--ink))" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          <text x={L + 2} y={ys - 8} fontSize="13" fontWeight="600" fill="rgb(var(--data))" stroke="rgb(var(--surface))" strokeWidth="5" paintOrder="stroke" strokeLinejoin="round">{usd(r.strike)}</text>
          <circle cx={xs} cy={y(r.last)} r="4.5" fill="rgb(var(--ink))" stroke="rgb(var(--surface))" strokeWidth="2" />
          {!shown && <text x={(xs + R) / 2} y={(T + B) / 2 + 5} textAnchor="middle" fontSize="26" fontWeight="600" fill="rgb(var(--data) / 0.55)">?</text>}
          {shown && (<>
            <motion.path d={path(fut, LOOKBACK - 1)} fill="none" stroke="rgb(var(--ink))" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"
              initial={still ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.9, ease: "easeOut" }} />
            <motion.g initial={still ? false : { opacity: 0, scale: 0.4 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: still ? 0 : 0.85, type: "spring", stiffness: 420, damping: 16 }} style={{ transformOrigin: x(n - 1) + "px " + y(r.end) + "px" }}>
              <circle cx={x(n - 1)} cy={y(r.end)} r="6" fill="rgb(var(--data))" stroke="rgb(var(--surface))" strokeWidth="2" />
              <text x={R - 2} y={y(r.end) + (r.outcome ? -14 : 23)} textAnchor="end" fontSize="13" fontWeight="600" fill="rgb(var(--ink))" stroke="rgb(var(--surface))" strokeWidth="5" paintOrder="stroke" strokeLinejoin="round">{usd(r.end)}</text>
            </motion.g>
          </>)}
          <text x={L + 2} y={H - 9} fontSize="12" fill="rgb(var(--faint))">{shown ? "30 trading days to " + week(r.history[r.history.length - 1].time) : "30 trading days, dates hidden"}</text>
          <text x={R - 2} y={H - 9} textAnchor="end" fontSize="12" fill="rgb(var(--faint))">next 5 days</text>
        </svg>)}
    </div>
  );
}

export function Odds({ S, className }) {
  const series = S.price_series || [];
  const [rounds, setRounds] = useState([]);
  const [answers, setAnswers] = useState([]);
  const [p, setP] = useState(50);
  const [shown, setShown] = useState(false);
  const still = useReducedMotion();
  const enough = series.length >= LOOKBACK + HORIZON + ROUNDS * 4;
  const i = shown ? answers.length - 1 : answers.length, r = rounds[i], over = rounds.length > 0 && answers.length === rounds.length && !shown;
  const t = tally(answers), k = S.kalshi_score || {};
  const start = () => { setRounds(makeGame(series)); setAnswers([]); setP(50); setShown(false); };
  const lock = () => { setAnswers((a) => [...a, { p: p / 100, round: r }]); setShown(true); };
  const next = () => { setShown(false); setP(50); };
  const mine = shown ? answers[answers.length - 1] : null;

  let body;
  if (!enough) body = <p className="px-6 py-14 text-center text-[15px] text-muted">Not enough price history loaded yet to deal a game.</p>;
  else if (!rounds.length) {
    body = (
      <div className="px-6 py-14 text-center">
        <p className="mx-auto max-w-[50ch] text-[16px] leading-snug text-ink">Eight real stretches of oil prices. For each one, say how likely it is to close above the line five trading days later.</p>
        <p className="mx-auto mt-2 max-w-[50ch] text-[14.5px] leading-snug text-muted">Your score is the squared miss. Saying 50% every time scores 0.250. Lower is better.</p>
        <button type="button" className="btn-go mt-6" onClick={start}><Play className="h-3.5 w-3.5" aria-hidden="true" />Start</button>
      </div>);
  } else if (over) {
    const bold = answers.filter((a) => Math.abs(a.p - 0.5) >= 0.25), boldRight = bold.filter((a) => (a.p > 0.5) === a.round.outcome).length;
    const verdict = t.you < t.model && t.you < 0.25 ? "You beat the simple model and the coin."
      : t.you < 0.25 ? "Better than a coin, behind the model. It only ever uses how much the price has been moving."
      : bold.length - boldRight >= 2 ? "You were confident and wrong " + (bold.length - boldRight) + " times. Squared scoring punishes that hardest: stay nearer 50% unless the line is far from the price."
      : "A coin would have done as well. The distance from the price to the line, against how much it moves in a week, is most of the answer.";
    body = (
      <div className="px-5 py-10 text-center sm:px-8">
        <p className="text-[14.5px] text-muted">Your average miss over {t.n} calls</p>
        <p className={"hero-fig mt-2 " + (t.you < 0.25 ? "text-up" : "text-down")}>{sc(t.you)}</p>
        <p className="mt-2 text-[15px] text-muted">The simple model scored {sc(t.model)}. A coin flip scores 0.250.</p>
        <p className="mx-auto mt-3 max-w-[54ch] text-[15px] leading-snug text-ink">{verdict}</p>
        <ol className="mx-auto mt-6 flex max-w-[460px] flex-wrap justify-center gap-1.5" aria-label="Each call">
          {answers.map((a, j) => { const hit = (a.p > 0.5) === a.round.outcome, even = a.p === 0.5; return (
            <li key={j} className={"fig grid h-10 w-12 place-items-center rounded-md border text-[13.5px] " + (even ? "border-line text-muted" : hit ? "border-up/50 text-up" : "border-down/50 text-down")}
              title={"Said " + Math.round(a.p * 100) + "% above " + usd(a.round.strike) + ". It closed " + (a.round.outcome ? "above" : "below") + "."}>{Math.round(a.p * 100)}%</li>); })}
        </ol>
        {k.brier_model != null && <p className="mx-auto mt-5 max-w-[56ch] text-[14px] leading-snug text-muted">The real bot scores {k.brier_model.toFixed(3)} on its own forecasts and the market scores {k.brier_market.toFixed(3)}. Many of its questions have the line far from the price, which is easier, so the numbers are not comparable. The grading is the same.</p>}
        <button type="button" className="btn-go mt-5" onClick={start}>Play again</button>
      </div>);
  } else {
    const away = ((r.strike - r.last) / r.last) * 100, b = mine ? brier(mine.p, r.outcome) : null, bm = brier(r.model, r.outcome);
    body = (
      <div className="px-4 pb-6 pt-5 sm:px-7">
        <p className="text-center text-[15px] text-ink">Will it close above <span className="fig text-data">{usd(r.strike)}</span> five trading days from now?</p>
        <p className="mt-1 text-center text-[13.5px] text-muted">Last close {usd(r.last)}. The line is {Math.abs(away).toFixed(1)}% {away >= 0 ? "above" : "below"} it.</p>
        <div className="mt-3"><Chart key={i} r={r} shown={shown} still={still} /></div>
        {!shown ? (
          <div className="mx-auto mt-4 max-w-[520px] text-center">
            <p className="fig text-[38px] leading-none">{p}%</p>
            <input type="range" min="1" max="99" step="1" value={p} onChange={(e) => setP(Number(e.target.value))} aria-label="Chance it closes above the line" className="mt-3 w-full accent-[rgb(var(--data))]" />
            <div className="mt-1 flex justify-between text-[13px] text-muted"><span>sure it closes below</span><span>sure it closes above</span></div>
            <button type="button" className="btn-go mt-4" onClick={lock}>Lock in {p}%</button>
          </div>
        ) : (
          <div className="mx-auto mt-4 max-w-[560px] text-center" aria-live="polite">
            <p className="text-[16px] text-ink">It closed at <span className="fig">{usd(r.end)}</span>: <span className="font-medium">{r.outcome ? "above" : "below"}</span>.</p>
            <dl className="mx-auto mt-4 grid max-w-[420px] grid-cols-2 gap-x-6 text-left">
              <div><dt className="stat-l">You said {Math.round(mine.p * 100)}%</dt><dd className={"stat-v " + (b < bm ? "text-up" : b > bm ? "text-down" : "")}>{sc(b)}</dd></div>
              <div><dt className="stat-l">Simple model said {Math.round(r.model * 100)}%</dt><dd className="stat-v text-muted">{sc(bm)}</dd></div>
            </dl>
            <button type="button" className="btn-go mt-5" onClick={next}>{answers.length < rounds.length ? "Next call" : "See the result"}</button>
          </div>)}
      </div>);
  }

  return (
    <Panel className={className} title="Call the odds" aside={rounds.length > 0 && <button type="button" className="btn" onClick={start}><RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />New game</button>}>
      <p className="note max-w-[74ch]">The bot's other job: put a number on it, then get graded. Real WTI history, scored by squared miss, the same way its own forecasts are scored.</p>
      <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
        <div><dt className="stat-l">Call</dt><dd className="stat-v">{rounds.length ? Math.min(rounds.length, i + 1) + " of " + rounds.length : "–"}</dd></div>
        <div><dt className="stat-l">Your average miss</dt><dd className={"stat-v " + (t.you == null ? "" : t.you < 0.25 ? "text-up" : "text-down")}>{sc(t.you)}</dd></div>
        <div><dt className="stat-l">Simple model</dt><dd className="stat-v text-muted">{sc(t.model)}</dd></div>
        <div><dt className="stat-l">Coin flip</dt><dd className="stat-v text-muted">0.250</dd></div>
      </dl>
      <div className="stage mt-5">{body}</div>
    </Panel>
  );
}
