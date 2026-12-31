// node --test src/mm.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { CAP, ROUND, newGame, playBot, profit, seeded, setQuotes, step } from "./mm.js";

test("profit always equals edge at the fills plus moves while holding", () => {
  const rnd = seeded(7), g = newGame();
  for (let i = 0; i < 60 * 30; i++) { step(g, 1 / 60, rnd); assert.ok(Math.abs(profit(g) - (g.edge + g.moves)) < 1e-6); }
  assert.ok(g.fills > 0);
});
test("a price that falls through a resting bid fills it at the bid, and it counts as picked off", () => {
  const g = setQuotes(newGame(), 60, 70);            // bid well above the price of 50
  const ev = step(g, 1 / 60, seeded(1));
  assert.equal(ev[0].side, "buy"); assert.equal(ev[0].price, 60); assert.equal(ev[0].picked, true);
  assert.equal(g.inv, 1); assert.ok(g.edge < 0);
});
test("inventory never passes the cap either way", () => {
  const g = setQuotes(newGame(), 90, 99), rnd = seeded(3);
  for (let i = 0; i < 60 * 20; i++) { step(g, 1 / 60, rnd); assert.ok(Math.abs(g.inv) <= CAP); }
  assert.equal(g.inv, CAP);
});
test("quotes are whole cents, in range, and never crossed", () => {
  const g = setQuotes(newGame(), 55.4, 12);
  assert.equal(g.bid, 55); assert.equal(g.ask, 56);
  setQuotes(g, -4, 400); assert.equal(g.bid, 1); assert.equal(g.ask, 99);
});
test("the round ends on time and then nothing more happens", () => {
  const g = newGame(), rnd = seeded(5);
  for (let i = 0; i < 60 * (ROUND + 2); i++) step(g, 1 / 60, rnd);
  assert.ok(g.over);
  const before = profit(g);
  assert.deepEqual(step(g, 1 / 60, rnd), []); assert.equal(profit(g), before);
});
test("the same seed replays the same round", () => {
  assert.equal(profit(playBot(42, 2)), profit(playBot(42, 2)));
});
test("a bot that requotes often beats one that leaves its quotes stale, on average", () => {
  let fast = 0, slow = 0, pickedFast = 0, pickedSlow = 0;
  for (let s = 1; s <= 120; s++) { const a = playBot(s, 0.5), b = playBot(s, 20); fast += profit(a); slow += profit(b); pickedFast += a.picked; pickedSlow += b.picked; }
  assert.ok(fast > slow, `fast ${fast / 120} vs stale ${slow / 120}`);
  assert.ok(pickedSlow > pickedFast);
});
