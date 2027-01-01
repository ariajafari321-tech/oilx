// "Call the odds", as plain numbers. Each round shows 30 real trading days of WTI and asks
// for the chance it closes above a strike five trading days later. Forecasts are graded the
// way the bot's are, by Brier score: the squared miss between what you said and what happened.
// 0 is perfect, 0.25 is what saying 50% every time earns, 1 is certain and wrong.
import { probAbove } from "./pricing.js";

export const HORIZON = 5, LOOKBACK = 30, ROUNDS = 8;
const gauss = (rnd) => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(6.283185307179586 * rnd());

/** Annualised volatility of a run of daily closes. */
export function realizedVol(closes) {
  const r = [];
  for (let i = 1; i < closes.length; i++) r.push(Math.log(closes[i] / closes[i - 1]));
  if (r.length < 2) return 0.35;
  const mean = r.reduce((a, b) => a + b, 0) / r.length;
  return Math.sqrt((r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1)) * 252);
}

/** One round from day index i of series [{time, value}]. The strike is set near the last
 *  close so the honest answer is rarely obvious. `model` is what a plain volatility model says. */
export function makeRound(series, i, rnd) {
  const history = series.slice(i - LOOKBACK + 1, i + 1), future = series.slice(i + 1, i + 1 + HORIZON);
  const last = history[history.length - 1].value, end = future[future.length - 1].value;
  let strike = Math.round(last * (1 + 0.028 * gauss(rnd)) * 2) / 2;
  if (strike === end) strike += 0.5;
  const vol = realizedVol(history.map((p) => p.value));
  return { i, history, future, last, strike, end, outcome: end > strike, vol, model: probAbove(last, strike, vol, (HORIZON / 252) * 8760) };
}

/** A game: `n` rounds from different stretches of the record, in random order. */
export function makeGame(series, rnd = Math.random, n = ROUNDS) {
  const lo = LOOKBACK - 1, hi = (series || []).length - HORIZON - 1;
  if (hi - lo < n * 4) return [];
  const picks = [];
  for (let guard = 0; picks.length < n && guard < 2000; guard++) {
    const i = lo + Math.floor(rnd() * (hi - lo + 1));
    if (picks.every((p) => Math.abs(p - i) >= 4)) picks.push(i);
  }
  return picks.map((i) => makeRound(series, i, rnd));
}

export const brier = (p, happened) => (p - (happened ? 1 : 0)) ** 2;

/** Average Brier for you and for the model over the rounds answered so far: [{p, round}]. */
export function tally(answers) {
  const n = answers.length;
  if (!n) return { n: 0, you: null, model: null };
  return {
    n,
    you: answers.reduce((a, x) => a + brier(x.p, x.round.outcome), 0) / n,
    model: answers.reduce((a, x) => a + brier(x.round.model, x.round.outcome), 0) / n,
  };
}
