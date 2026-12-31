// node --test src/sizing.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { RULES, size } from "./sizing.js";

test("today's inputs give today's position", () => {
  const s = size({ signal: 0.04, vol: 0.379, drawdown: 0.0284 });
  assert.ok(Math.abs(s.position - 0.011) < 0.001); assert.equal(s.killed, false);
});
test("twice the volatility means half the position", () => {
  const a = size({ signal: 0.6, vol: 0.2, drawdown: 0 }), b = size({ signal: 0.6, vol: 0.4, drawdown: 0 });
  assert.ok(Math.abs(a.position / b.position - 2) < 1e-9);
});
test("a calm market cannot lever the book past the cap", () => {
  assert.equal(size({ signal: 1, vol: 0.02, drawdown: 0 }).position, RULES.cap);
  assert.equal(size({ signal: -1, vol: 0.02, drawdown: 0 }).position, -RULES.cap);
});
test("at a 15% loss from the peak the switch trips and the book is flat", () => {
  assert.equal(size({ signal: 0.9, vol: 0.3, drawdown: 0.149 }).killed, false);
  const s = size({ signal: 0.9, vol: 0.3, drawdown: 0.15 });
  assert.equal(s.killed, true); assert.equal(s.position, 0); assert.ok(s.raw > 0);
});
test("a bearish signal gives a short position of the same size", () => {
  assert.equal(size({ signal: -0.5, vol: 0.25, drawdown: 0 }).position, -size({ signal: 0.5, vol: 0.25, drawdown: 0 }).position);
});
