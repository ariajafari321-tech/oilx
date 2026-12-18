// node --test src/scale.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { MAX_TILT, equilibrium, whatIf, stepBeam, stepBob, lanes } from "./scale.js";

const live = [
  { id: "mom", w: 0.153, s: 0.69 }, { id: "crack", w: 0.394, s: -0.52 }, { id: "inv_level", w: 0.084, s: 0.24 },
  { id: "inv_surprise", w: 0.084, s: 0.01 }, { id: "cot", w: 0.285, s: 0.44 },
].map((i) => ({ ...i, x: i.s }));

test("nothing moved: the what-if lean is the bot's own score", () => {
  assert.equal(whatIf(0.08, live), 0.08);
});
test("dragging a weight toward bullish raises the lean, toward bearish lowers it", () => {
  const up = live.map((i) => (i.id === "crack" ? { ...i, x: 1 } : i));
  const down = live.map((i) => (i.id === "mom" ? { ...i, x: -1 } : i));
  assert.ok(whatIf(0.08, up) > 0.08);
  assert.ok(whatIf(0.08, down) < 0.08);
});
test("the lean never leaves the scale", () => {
  const all = (x) => live.map((i) => ({ ...i, x }));
  assert.ok(whatIf(0.08, all(1)) <= 1 && whatIf(0.08, all(-1)) >= -1);
});
test("readings that cancel out do not blow the what-if up", () => {
  const flat = [{ id: "a", w: 0.5, s: 0.4, x: 0.4 }, { id: "b", w: 0.5, s: -0.4, x: 1 }];
  const v = whatIf(0, flat);
  assert.ok(Number.isFinite(v) && v > 0 && v <= 1);
});
test("the beam tips toward the sign of the lean and stops at the limit", () => {
  assert.ok(equilibrium(0.08) > 0 && equilibrium(-0.5) < 0);
  assert.equal(equilibrium(0), 0);
  assert.ok(Math.abs(equilibrium(1) - MAX_TILT) < 1e-9);
  assert.ok(Math.abs(equilibrium(5)) <= MAX_TILT + 1e-9);
});
test("left alone, the beam swings and then settles on its resting angle", () => {
  let b = { theta: 0, omega: 0 }, target = equilibrium(0.6), over = false;
  for (let i = 0; i < 60 * 12; i++) { b = stepBeam(b, target, 1 / 60); if (b.theta > target + 1e-4) over = true; }
  assert.ok(over, "it should overshoot once: that is the swing");
  assert.ok(Math.abs(b.theta - target) < 1e-3 && Math.abs(b.omega) < 1e-3);
});
test("a hanging weight swings when its hook is jerked and comes back to rest", () => {
  let p = { phi: 0, vel: 0 };
  p = stepBob(p, 400, 1 / 60);
  assert.ok(p.phi !== 0);
  for (let i = 0; i < 60 * 20; i++) p = stepBob(p, 0, 1 / 60);
  assert.ok(Math.abs(p.phi) < 1e-3);
});
test("weights at nearly the same reading hang at different lengths", () => {
  const near = [{ id: "a", x: 0.24, r: 18 }, { id: "b", x: 0.26, r: 18 }, { id: "c", x: -0.9, r: 18 }];
  const l = lanes(near, 300);
  assert.notEqual(l.a, l.b);
  assert.equal(l.c, 0);
});
