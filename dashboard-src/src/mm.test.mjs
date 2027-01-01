// node --test src/mm.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { CAP, LEVELS, ROUND, botTick, newBook, newMarket, playBot, profit, reportIn, seeded, setQuotes, stars, tickMarket, trade } from "./mm.js";

const run = (level, seed, secs, quote) => {
  const price = seeded(seed), flow = seeded(seed + 99), m = newMarket(level), b = newBook();
  if (quote) setQuotes(b, ...quote);
  for (let i = 0; i < 60 * secs && !m.over; i++) { tickMarket(m, 1 / 60, price); trade(b, m, 1 / 60, flow); }
  return { m, b };
};

test("profit always equals edge at the fills plus moves while holding", () => {
  const price = seeded(7), flow = seeded(8), m = newMarket(), b = newBook();
  for (let i = 0; i < 60 * 30; i++) { tickMarket(m, 1 / 60, price); trade(b, m, 1 / 60, flow); assert.ok(Math.abs(profit(b, m) - (b.edge + b.moves)) < 1e-6); }
  assert.ok(b.fills > 0);
});
test("a price that falls through a resting bid fills it at the bid, and it counts as picked off", () => {
  const m = newMarket(), b = setQuotes(newBook(), 60, 70);   // bid well above the price of 50
  tickMarket(m, 1 / 60, seeded(1));
  const ev = trade(b, m, 1 / 60, seeded(2));
  assert.equal(ev[0].side, "buy"); assert.equal(ev[0].price, 60); assert.equal(ev[0].picked, true); assert.ok(ev[0].gain < 0);
  assert.equal(b.inv, 1); assert.ok(b.edge < 0);
});
test("inventory never passes the cap either way", () => {
  const { b } = run("normal", 3, 20, [90, 99]);
  assert.equal(b.inv, CAP);
  assert.equal(run("normal", 3, 20, [1, 10]).b.inv, -CAP);
});
test("quotes are whole cents, in range, and never crossed", () => {
  const b = setQuotes(newBook(), 55.4, 12);
  assert.equal(b.bid, 55); assert.equal(b.ask, 56);
  setQuotes(b, -4, 400); assert.equal(b.bid, 1); assert.equal(b.ask, 99);
});
test("the round ends on time and then the price stops", () => {
  const { m } = run("normal", 5, ROUND + 2);
  assert.ok(m.over);
  const before = m.mid; assert.equal(tickMarket(m, 1 / 60, seeded(1)), null); assert.equal(m.mid, before);
});
test("the same seed gives the same price path whatever the players do", () => {
  const path = (quote) => { const price = seeded(11), flow = seeded(12), m = newMarket("news"), b = setQuotes(newBook(), ...quote), out = []; while (!m.over) { tickMarket(m, 1 / 60, price); trade(b, m, 1 / 60, flow); out.push(m.mid); } return out; };
  assert.deepEqual(path([47, 53]), path([20, 80]));
  assert.equal(profit(playBot(42, 2).book, playBot(42, 2).market), profit(playBot(42, 2).book, playBot(42, 2).market));
});
test("on a news day the reports land on schedule and are big", () => {
  const price = seeded(21), m = newMarket("news"), seen = [];
  assert.ok(Math.abs(reportIn(m) - 14) < 1e-9);
  while (!m.over) { const n = tickMarket(m, 1 / 60, price); if (n?.report) seen.push([m.t, Math.abs(n.jump)]); }
  assert.equal(seen.length, 2);
  assert.ok(Math.abs(seen[0][0] - 14) < 0.05 && Math.abs(seen[1][0] - 29) < 0.05);
  assert.ok(seen.every(([, j]) => j >= 8 && j <= 13));
  assert.equal(reportIn(m), null);
  assert.equal(reportIn(newMarket("calm")), null);
});
test("on every level, a bot that requotes often beats one that leaves its quotes stale", () => {
  for (const level of Object.keys(LEVELS)) {
    let fast = 0, slow = 0;
    for (let s = 1; s <= 150; s++) { const a = playBot(s, 0.5, level), b = playBot(s, 10, level); fast += profit(a.book, a.market); slow += profit(b.book, b.market); }
    assert.ok(fast > slow + 150 * 20, `${level}: fast ${(fast / 150).toFixed(0)} vs stale ${(slow / 150).toFixed(0)}`);
  }
});
test("stepping aside for reports pays on a news day", () => {
  let aside = 0, stay = 0;
  for (let s = 1; s <= 200; s++) { const a = playBot(s, 2, "news", { aside: true }), b = playBot(s, 2, "news", { aside: false }); aside += profit(a.book, a.market); stay += profit(b.book, b.market); }
  assert.ok(aside > stay, `aside ${(aside / 200).toFixed(1)} vs stay ${(stay / 200).toFixed(1)}`);
});
test("the bot's timer only moves its quotes when it is up", () => {
  const m = newMarket(), b = newBook(), st = { next: 0, near: false }, price = seeded(4);
  botTick(b, m, st, 5); const first = [b.bid, b.ask];
  for (let i = 0; i < 60 * 3; i++) { tickMarket(m, 1 / 60, price); botTick(b, m, st, 5); }
  assert.deepEqual([b.bid, b.ask], first);
});
test("stars: one for profit, two for beating the bot, three for beating it by 20 cents", () => {
  assert.equal(stars(-5, -30), 2); assert.equal(stars(-5, 10), 0); assert.equal(stars(10, 30), 1);
  assert.equal(stars(31, 30), 2); assert.equal(stars(50, 30), 3);
});
