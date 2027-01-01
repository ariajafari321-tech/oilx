// node --test src/odds.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { HORIZON, LOOKBACK, ROUNDS, brier, makeGame, makeRound, realizedVol, tally } from "./odds.js";
import { seeded } from "./mm.js";

const series = (() => { const rnd = seeded(5); let v = 70; return Array.from({ length: 260 }, (_, i) => ({ time: "d" + i, value: (v *= Math.exp((rnd() - 0.5) * 0.05)) })); })();

test("Brier: right and sure is 0, a coin flip is 0.25, wrong and sure is 1", () => {
  assert.equal(brier(1, true), 0); assert.equal(brier(0.5, true), 0.25); assert.equal(brier(0.5, false), 0.25); assert.equal(brier(1, false), 1);
  assert.ok(Math.abs(brier(0.8, true) - 0.04) < 1e-12);
});
test("a round shows 30 days, hides the next 5, and its outcome matches them", () => {
  const r = makeRound(series, 100, seeded(1));
  assert.equal(r.history.length, LOOKBACK); assert.equal(r.future.length, HORIZON);
  assert.equal(r.history[LOOKBACK - 1].time, "d100"); assert.equal(r.future[0].time, "d101");
  assert.equal(r.outcome, r.future[HORIZON - 1].value > r.strike);
  assert.equal(r.strike * 2, Math.round(r.strike * 2));           // strikes are on the half dollar
  assert.ok(r.model > 0 && r.model < 1);
});
test("the model leans the right way: a strike far below is likely, far above unlikely", () => {
  const lowRnd = () => 0.999, r = makeRound(series, 120, seeded(3));
  assert.ok(r.strike > r.last ? r.model < 0.5 : r.model >= 0.5);
  void lowRnd;
});
test("a game is eight different stretches of the record, none running off its ends", () => {
  const g = makeGame(series, seeded(9));
  assert.equal(g.length, ROUNDS);
  const idx = g.map((r) => r.i).sort((a, b) => a - b);
  for (let k = 1; k < idx.length; k++) assert.ok(idx[k] - idx[k - 1] >= 4);
  assert.ok(idx[0] >= LOOKBACK - 1 && idx[idx.length - 1] <= series.length - HORIZON - 1);
});
test("too little history gives no game rather than a broken one", () => {
  assert.deepEqual(makeGame(series.slice(0, 40), seeded(1)), []);
  assert.deepEqual(makeGame(undefined, seeded(1)), []);
});
test("volatility is annualised and sane for a flat and a jumpy series", () => {
  assert.ok(realizedVol([70, 70, 70, 70]) < 1e-9);
  const v = realizedVol(series.slice(0, 60).map((p) => p.value));
  assert.ok(v > 0.1 && v < 0.5);
});
test("the tally averages your score and the model's over the same rounds", () => {
  const g = makeGame(series, seeded(2));
  const t = tally(g.map((round) => ({ round, p: 0.5 })));
  assert.equal(t.n, ROUNDS); assert.ok(Math.abs(t.you - 0.25) < 1e-12); assert.ok(t.model >= 0 && t.model <= 1);
  assert.equal(tally([]).you, null);
});
