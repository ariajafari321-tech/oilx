// node --test src/jar.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { radius, stepJar } from "./jar.js";

const drop = (n, seed = 1) => {
  let s = seed; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: n }, (_, i) => ({ x: 40 + rnd() * 520, y: -rnd() * 300, vx: 0, vy: 0, r: 8 + rnd() * 22, win: i % 3 === 0 }));
};
const settle = (discs, box, opt, secs = 6) => { for (let i = 0; i < 120 * secs; i++) stepJar(discs, 1 / 120, box, opt); return discs; };

test("discs stay in the box and come to rest without sinking into each other", () => {
  const box = { w: 600, h: 260 }, discs = settle(drop(30), box, {});
  for (const d of discs) { assert.ok(d.x >= d.r - 0.5 && d.x <= box.w - d.r + 0.5); assert.ok(d.y <= box.h - d.r + 0.5); }
  let worst = 0;
  for (let i = 0; i < discs.length; i++) for (let j = i + 1; j < discs.length; j++) worst = Math.max(worst, discs[i].r + discs[j].r - Math.hypot(discs[i].x - discs[j].x, discs[i].y - discs[j].y));
  assert.ok(worst < 2.5, "deepest overlap " + worst.toFixed(2));
  assert.ok(stepJar(discs, 1 / 120, box) < 60);
});
test("sorting puts every win right of the divider and every loss left of it", () => {
  const box = { w: 600, h: 260 }, discs = settle(drop(30, 9), box, { sort: true }, 8);
  for (const d of discs) assert.ok(d.win ? d.x >= 300 + d.r - 0.5 : d.x <= 300 - d.r + 0.5, `${d.win ? "win" : "loss"} at ${d.x.toFixed(0)}`);
  let worst = 0;
  for (let i = 0; i < discs.length; i++) for (let j = i + 1; j < discs.length; j++) worst = Math.max(worst, discs[i].r + discs[j].r - Math.hypot(discs[i].x - discs[j].x, discs[i].y - discs[j].y));
  assert.ok(worst < 2.5, "deepest overlap " + worst.toFixed(2));
});
test("left alone, the discs heap toward the middle rather than lying in a row", () => {
  const box = { w: 900, h: 300 }, discs = settle(drop(30, 4).map((d) => ({ ...d, x: d.x * 1.5 })), box, {}, 8);
  const xs = discs.map((d) => d.x);
  assert.ok(Math.max(...xs) - Math.min(...xs) < 620);
  assert.ok(Math.min(...discs.map((d) => d.y)) < box.h - 70, "some discs should be stacked");
});
test("a held disc does not fall, and pushes others out of its way", () => {
  const box = { w: 300, h: 200 }, held = { x: 150, y: 100, vx: 0, vy: 0, r: 20, win: true, held: true };
  const other = { x: 150, y: 60, vx: 0, vy: 0, r: 15, win: false };
  settle([held, other], box, {}, 3);
  assert.equal(held.x, 150); assert.equal(held.y, 100);
  assert.ok(Math.hypot(other.x - 150, other.y - 100) >= 34.5);
});
test("a disc's area follows the money, within bounds", () => {
  assert.equal(radius(4, 4), 34); assert.equal(radius(1, 4), 17); assert.equal(radius(0.001, 4), 7); assert.equal(radius(-4, 4), 34);
});
