// node --test src/board.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { bins, chances, expected, pathTo, pick, price, rangeLabel } from "./board.js";

const strip = [
  { k: 76.49, bid: 0.96, ask: 1.0, fair: 0.99, fit: null }, { k: 77.99, bid: 0.96, ask: 0.97, fair: 0.94, fit: null },
  { k: 78.99, bid: 0.84, ask: 0.88, fair: 0.83, fit: 0.87 }, { k: 79.49, bid: 0.75, ask: 0.78, fair: 0.72, fit: 0.7667 },
  { k: 79.99, bid: 0.6, ask: 0.64, fair: 0.6, fit: 0.63 }, { k: 80.49, bid: 0.48, ask: 0.52, fair: 0.5, fit: 0.49 },
  { k: 80.99, bid: 0.34, ask: 0.38, fair: 0.38, fit: 0.3575 }, { k: 81.49, bid: 0.22, ask: 0.26, fair: 0.25, fit: 0.24 },
  { k: 82.49, bid: 0.07, ask: 0.11, fair: 0.12, fit: 0.0951 }, { k: 83.99, bid: 0.01, ask: 0.05, fair: 0.02, fit: null },
];

test("the chance of settling above a strike never rises with the strike", () => {
  const noisy = [{ k: 80, bid: 0.4, ask: 0.44 }, { k: 81, bid: 0.5, ask: 0.52 }, { k: 79, bid: 0.7, ask: 0.72 }];
  const ch = chances(noisy);
  assert.deepEqual(ch.map((r) => r.k), [79, 80, 81]);
  for (let i = 1; i < ch.length; i++) assert.ok(ch[i].p <= ch[i - 1].p);
});
test("the ranges cover everything: their odds add to one and none is negative", () => {
  const bs = bins(strip);
  assert.ok(bs.length >= 4 && bs.length <= 11);
  assert.ok(Math.abs(bs.reduce((a, b) => a + b.p, 0) - 1) < 1e-9);
  assert.ok(bs.every((b) => b.p >= 0));
  assert.equal(bs[0].lo, null); assert.equal(bs[bs.length - 1].hi, null);
});
test("a strip with nothing uncertain in it gives no board rather than a broken one", () => {
  assert.deepEqual(bins([{ k: 70, bid: 0.99, ask: 1 }, { k: 90, bid: 0, ask: 0.01 }]), []);
  assert.deepEqual(bins(undefined), []);
});
test("a long ladder is thinned to at most the asked number of ranges", () => {
  const long = Array.from({ length: 40 }, (_, i) => ({ k: 60 + i * 0.5, fit: 0.97 - i * 0.024 }));
  assert.ok(bins(long, 9).length <= 9);
});
test("prices read the way people say them", () => {
  assert.equal(price(79.49), "$79.50"); assert.equal(price(79.99), "$80");
  assert.equal(rangeLabel({ lo: null, hi: 78.99 }), "under $79");
  assert.equal(rangeLabel({ lo: 79.99, hi: 80.49 }), "$80 to $80.50");
  assert.equal(rangeLabel({ lo: 82.49, hi: null }), "$82.50 or more");
});
test("a ball bound for a bin bounces right exactly that many times", () => {
  for (let b = 0; b <= 8; b++) { const p = pathTo(b, 8); assert.equal(p.length, 8); assert.equal(p.reduce((a, v) => a + v, 0), b); }
});
test("draws land in bins in proportion to the odds", () => {
  const bs = [{ p: 0.2 }, { p: 0.5 }, { p: 0.3 }];
  assert.equal(pick(bs, 0.0), 0); assert.equal(pick(bs, 0.19), 0); assert.equal(pick(bs, 0.2), 1); assert.equal(pick(bs, 0.71), 2); assert.equal(pick(bs, 0.9999), 2);
  const e = expected(bs, 101);
  assert.equal(e.reduce((a, b) => a + b, 0), 101);
  assert.ok(Math.abs(e[1] - 50.5) <= 1);
});
