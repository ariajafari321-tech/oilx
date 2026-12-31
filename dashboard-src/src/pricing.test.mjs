// node --test src/pricing.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { cdf, gaps, oneSdStrike, probAbove, sigmaFor, spring } from "./pricing.js";

test("the normal curve is right at its landmarks", () => {
  assert.ok(Math.abs(cdf(0) - 0.5) < 1e-6); assert.ok(Math.abs(cdf(1) - 0.8413) < 1e-3); assert.ok(Math.abs(cdf(-1.96) - 0.025) < 1e-3);
});
test("a strike at the forward is a coin flip, lower strikes are likelier, higher ones less", () => {
  assert.ok(Math.abs(probAbove(80, 80, 0.35, 24) - 0.5) < 1e-6);
  assert.ok(probAbove(80, 78, 0.35, 24) > 0.5 && probAbove(80, 82, 0.35, 24) < 0.5);
  let last = 1; for (let k = 70; k <= 90; k += 0.5) { const p = probAbove(80, k, 0.35, 24); assert.ok(p <= last); last = p; }
});
test("more volatility pulls every strike toward a coin flip", () => {
  assert.ok(probAbove(80, 83, 0.6, 24) > probAbove(80, 83, 0.2, 24));
  assert.ok(probAbove(80, 77, 0.6, 24) < probAbove(80, 77, 0.2, 24));
});
test("the volatility handle and the volatility agree with each other", () => {
  const k1 = oneSdStrike(80, 0.4, 20);
  assert.ok(Math.abs(probAbove(80, k1, 0.4, 20) - 0.8413) < 1e-3);
  assert.ok(Math.abs(sigmaFor(80, k1, 20) - 0.4) < 1e-9);
  assert.equal(sigmaFor(80, 85, 20), 0.05);            // dragged past the forward: held at the floor
});
test("a gap is only a trade when it is outside the market's own bid and ask", () => {
  const rows = [{ k: 80, bid: 0.48, ask: 0.52 }, { k: 82, bid: 0.1, ask: 0.14 }, { k: 78, bid: 0.9, ask: 0.94 }];
  const g = gaps(rows, 80, 0.35, 24);
  assert.equal(g.find((r) => r.k === 80).side, null);
  const high = gaps(rows, 83, 0.35, 24);                // you think oil is going much higher
  assert.equal(high[0].side, "yes"); assert.ok(high[0].gap > 0.2);
  assert.equal(gaps(undefined, 80, 0.3, 24).length, 0);
});
test("the spring overshoots, then settles on its target", () => {
  let x = 0, v = 0, over = false;
  for (let i = 0; i < 600; i++) { [x, v] = spring(x, v, 1, 1 / 120); if (x > 1.001) over = true; }
  assert.ok(over); assert.ok(Math.abs(x - 1) < 1e-3);
});
