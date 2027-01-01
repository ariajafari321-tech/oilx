import test from "node:test";
import assert from "node:assert/strict";
import * as C from "./cards.js";

test("a hand is four different cards, one showing, and the same seed deals the same hand", () => {
  const a = C.dealHand(12, 2), b = C.dealHand(12, 2);
  assert.equal(a.length, 4);
  assert.deepEqual(a, b);
  assert.equal(a.filter((c) => c.up).length, 1);
  assert.equal(new Set(a.map((c) => c.v + c.suit)).size, 4);
  assert.ok(a.every((c) => c.v >= 2 && c.v <= 14));
  assert.notDeepEqual(C.dealHand(12, 3), a);
});

test("fair value is the showing cards plus the unseen average for each hidden one", () => {
  const cards = [{ v: 14, suit: "spade", up: true }, { v: 2, suit: "heart", up: false }, { v: 2, suit: "club", up: false }, { v: 2, suit: "diamond", up: false }];
  assert.equal(C.showing(cards), 14);
  assert.ok(Math.abs(C.restAvg(cards) - 402 / 51) < 1e-12);
  assert.ok(Math.abs(C.fair(cards) - (14 + 3 * 402 / 51)) < 1e-12);
  assert.deepEqual(C.bounds(cards), [20, 56]);
  assert.equal(C.truth(cards), 20);
});

test("turning cards up narrows the range and the widest market allowed", () => {
  const cards = C.dealHand(5, 0);
  const w0 = C.maxSpread(cards), [lo0, hi0] = C.bounds(cards), u0 = C.unsure(cards);
  C.reveal(cards);
  const [lo1, hi1] = C.bounds(cards);
  assert.equal(C.maxSpread(cards), w0 - 2);
  assert.ok(hi1 - lo1 < hi0 - lo0 && lo1 >= lo0 && hi1 <= hi0);
  assert.ok(C.unsure(cards) < u0);
  C.reveal(cards); C.reveal(cards);
  assert.equal(C.hidden(cards), 0);
  assert.equal(C.fair(cards), C.truth(cards));
  assert.deepEqual(C.bounds(cards), [C.truth(cards), C.truth(cards)]);
  C.reveal(cards);                                   // nothing left to turn: no error
});

test("you make the market on alternate turns, six times a game, and every seat gets a turn", () => {
  let you = 0; const seats = new Set();
  for (let h = 0; h < C.HANDS; h++) for (let t = 0; t < C.TURNS; t++) { const w = C.makerFor(h, t); if (w === "you") you++; else seats.add(w); }
  assert.equal(you, 6);
  assert.deepEqual([...seats].sort(), [0, 1, 2]);
});

test("your market is kept legal: whole points, 1 to the widest allowed", () => {
  const cards = C.dealHand(3, 1);
  assert.deepEqual(C.legal(cards, 30.4, 30.4), [30, 31]);
  const [b, a] = C.legal(cards, 20, 60);
  assert.equal(a - b, C.maxSpread(cards));
});

test("settling: buying below the sum and selling above it both pay", () => {
  const trades = [{ side: 1, px: 30, units: 2 }, { side: -1, px: 36, units: 1 }, { side: -1, px: 31, units: 3 }];
  assert.equal(C.settle(trades, 33), 2 * 3 + 3 - 6);
  assert.equal(C.position(trades), -2);
  assert.equal(C.settle([], 40), 0);
});

test("a trader only takes a price that is through its own estimate, unless it is the guesser on a whim", () => {
  const cards = C.dealHand(9, 0), f = C.fair(cards);
  for (let i = 1; i <= 300; i++) {
    const r = C.respond("sharp", cards, Math.round(f) - 40, Math.round(f) + 40, C.seeded(i));
    assert.equal(r.side, "pass");                    // nobody informed trades a market that wide
  }
  let whims = 0;
  for (let i = 1; i <= 300; i++) if (C.respond("loose", cards, Math.round(f) - 40, Math.round(f) + 40, C.seeded(i)).side !== "pass") whims++;
  assert.ok(whims > 60 && whims < 180, "the guesser trades about four times in ten: " + whims);
  const cheap = C.respond("sharp", cards, -100, -90, C.seeded(1));
  assert.equal(cheap.side, "buy");
  assert.ok(cheap.units >= 1 && cheap.units <= C.ROLES.sharp.max);
});

test("the trader who has seen the cards reads the hand far better than the guesser", () => {
  let sharp = 0, loose = 0; const n = 2000;
  for (let i = 1; i <= n; i++) {
    const cards = C.dealHand(i, 0), rnd = C.seeded(i * 3 + 1), t = C.truth(cards);
    sharp += Math.abs(C.read("sharp", cards, rnd) - t); loose += Math.abs(C.read("loose", cards, rnd) - t);
  }
  assert.ok(sharp / n < 3.2 && loose / n > 6, `sharp ${sharp / n} loose ${loose / n}`);
});

test("a trader's own market is whole points, no wider than allowed, and inside what is possible", () => {
  for (let i = 1; i <= 400; i++) {
    const cards = C.dealHand(i, i % 4); if (i % 3) C.reveal(cards); if (i % 5 === 0) C.reveal(cards);
    for (const role of Object.keys(C.ROLES)) {
      const [bid, ask] = C.quote(role, cards, C.seeded(i)), [lo, hi] = C.bounds(cards);
      assert.ok(Number.isInteger(bid) && Number.isInteger(ask) && ask > bid && ask - bid <= C.maxSpread(cards));
      assert.ok(bid >= lo - 1 && ask <= hi + 1, `${role} ${bid}/${ask} in ${lo}..${hi}`);
    }
  }
});

test("the hard table shuffles who is who; the easy one does not", () => {
  assert.deepEqual(C.newGame(4).seats.map((s) => s.role), ["sharp", "steady", "loose"]);
  const orders = new Set();
  for (let i = 1; i <= 60; i++) orders.add(C.newGame(i, { shuffle: true }).seats.map((s) => s.role).join());
  assert.ok(orders.size >= 5);
});

test("the money goes where the design says: tight markets lose, careful play wins, the informed take and the guesser gives", () => {
  const avg = (style, n = 1500) => { let s = 0, by = { Ada: 0, Ben: 0, Cy: 0 }; for (let i = 1; i <= n; i++) { const g = C.autoPlay(i, style), b = C.breakdown(g.hands); s += g.total; for (const k in by) by[k] += b.by[k] / n; } return { mean: s / n, by }; };
  const careful = avg("careful"), blind = avg("blind"), tight = avg("tight");
  assert.ok(careful.mean > 5, "careful " + careful.mean);
  assert.ok(blind.mean < careful.mean - 6, "blind " + blind.mean);
  assert.ok(tight.mean < -25, "tight " + tight.mean);
  assert.ok(blind.by.Ada < -8 && blind.by.Cy > 8, JSON.stringify(blind.by));   // Ada is sharp, Cy the guesser on the easy table
  const g = C.autoPlay(77, "careful");
  assert.equal(g.total, C.breakdown(g.hands).made + C.breakdown(g.hands).took);
  assert.deepEqual(C.autoPlay(77, "careful").total, g.total);                   // replayable
});
