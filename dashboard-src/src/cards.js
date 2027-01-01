// "Make me a market": the card game trading firms use in interviews, as plain numbers.
//
// A hand is four cards worth 2..14 (J 11, Q 12, K 13, A 14). One starts face up. The hand
// settles at the sum of all four. There are three turns, and one more card is turned up after
// each. On a turn either you make the market (quote a bid and an ask; three traders may buy
// at your ask, sell at your bid, or pass) or one of them makes it and you may buy, sell or
// pass. Every trade of the hand settles against the final sum. Prices and P&L are in points.
//
// The three traders differ in what they know about the hidden cards, and that is the game:
// one has seen most of them, one has a rough idea, one is guessing. Quoting to the first
// costs you; quoting to the last pays.

export const HAND = 4, TURNS = 3, HANDS = 4, START = 500, MAX_UNITS = 5, SD1 = 3.74;
export const SUITS = ["spade", "heart", "diamond", "club"];
export const FACE = { 11: "J", 12: "Q", 13: "K", 14: "A" };
export const SEATS = ["Ada", "Ben", "Cy"];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Seeded random numbers (mulberry32), so a game can be replayed and checked. */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const gauss = (rnd) => { const a = rnd(), b = rnd(); return Math.sqrt(-2 * Math.log(1 - a)) * Math.cos(6.283185307179586 * b); };

// `know`: the share of the hidden cards' surprise the trader has seen. `hunch`: error it
// believes anyway, as a multiple of the real uncertainty. `edge`: points through its own
// estimate a price must be before it trades. `whim`: how often it trades for no reason.
export const ROLES = {
  sharp: { label: "has seen most of the hidden cards", know: 0.75, hunch: 0, edge: 1, max: 2, whim: 0, half: 2 },
  steady: { label: "has a rough idea", know: 0.3, hunch: 0, edge: 1.5, max: 1, whim: 0.05, half: 3 },
  loose: { label: "is guessing", know: 0, hunch: 0.75, edge: 1, max: 2, whim: 0.4, half: 2 },
};

/** A game: who sits where. On the hard table the roles are shuffled and hidden until the end. */
export function newGame(seed, { shuffle = false } = {}) {
  const roles = ["sharp", "steady", "loose"], rnd = seeded(seed * 7 + 5);
  if (shuffle) for (let i = 2; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [roles[i], roles[j]] = [roles[j], roles[i]]; }
  return { seed, seats: SEATS.map((name, i) => ({ name, role: roles[i] })) };
}
/** Deal hand h of a game: HAND cards off a shuffled deck, the first face up. */
export function dealHand(seed, h) {
  const rnd = seeded(seed * 31 + h * 7 + 3), deck = [];
  for (const suit of SUITS) for (let v = 2; v <= 14; v++) deck.push({ v, suit, up: false });
  for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  const cards = deck.slice(0, HAND);
  cards[0].up = true;
  return cards;
}
/** The traders' randomness for turn t of hand h, the same whoever is playing. */
export const turnRnd = (seed, h, t) => seeded(seed * 17 + h * 11 + t * 5 + 1);

export const truth = (cards) => cards.reduce((a, c) => a + c.v, 0);
export const hidden = (cards) => cards.filter((c) => !c.up).length;
export const showing = (cards) => cards.filter((c) => c.up).reduce((a, c) => a + c.v, 0);
/** The average of the cards nobody has seen yet. */
export const restAvg = (cards) => (416 - showing(cards)) / (52 - (HAND - hidden(cards)));   // 2..14 in four suits sums to 416
/** Fair value from what is showing: the face-up cards plus the unseen average for each hidden one. */
export const fair = (cards) => showing(cards) + hidden(cards) * restAvg(cards);
/** How unsure the hand still is: one standard deviation of the final sum, in points. */
export const unsure = (cards) => SD1 * Math.sqrt(hidden(cards));
/** The lowest and highest the hand could still settle. */
export const bounds = (cards) => [showing(cards) + 2 * hidden(cards), showing(cards) + 14 * hidden(cards)];
/** Widest market you may quote: more hidden cards, more room. Narrowest is always 1. */
export const maxSpread = (cards) => 2 + 2 * hidden(cards);
/** Turn the next hidden card face up. */
export function reveal(cards) { const c = cards.find((x) => !x.up); if (c) c.up = true; return cards; }
/** Who makes the market on turn t of hand h: "you" on alternate turns, otherwise a seat index in rotation. */
export function makerFor(h, t) { return (h + t) % 2 === 0 ? "you" : Math.floor((h * TURNS + t) / 2) % SEATS.length; }

/** What a trader believes the hand is worth. Always draws two random numbers. */
export function read(role, cards, rnd) {
  const r = ROLES[role], f = fair(cards), g = gauss(rnd);
  return f + r.know * (truth(cards) - f) + (Math.sqrt(r.know * (1 - r.know)) + r.hunch) * unsure(cards) * g;
}
/** A trader answers your market: {side: "buy"|"sell"|"pass", units}, from the trader's side. Always draws five numbers. */
export function respond(role, cards, bid, ask, rnd) {
  const r = ROLES[role], est = read(role, cards, rnd), u = rnd(), coin = rnd(), sz = rnd();
  const size = (e) => clamp(1 + Math.floor((e - r.edge) / 2), 1, r.max);
  if (est - ask >= r.edge) return { side: "buy", units: size(est - ask) };
  if (bid - est >= r.edge) return { side: "sell", units: size(bid - est) };
  if (u < r.whim) return { side: coin < 0.5 ? "buy" : "sell", units: sz < 0.5 ? 1 : r.max };
  return { side: "pass", units: 0 };
}
/** A trader makes the market: [bid, ask] in whole points around what it believes. */
export function quote(role, cards, rnd) {
  const c = read(role, cards, rnd), w = Math.min(2 * ROLES[role].half, maxSpread(cards)), [lo, hi] = bounds(cards);
  const bid = clamp(Math.round(c - w / 2), lo - 1, hi - w + 1);
  return [bid, bid + w];
}
/** Keep your own market legal: whole points, at least 1 wide, no wider than allowed. */
export function legal(cards, bid, ask) {
  const w = clamp(Math.round(ask) - Math.round(bid), 1, maxSpread(cards)), [lo, hi] = bounds(cards);
  const b = clamp(Math.round(bid), lo - maxSpread(cards), hi);
  return [b, b + w];
}
/** P&L of trades once the sum is known. A trade is {side: +1 you bought | -1 you sold, px, units, with, made}. */
export const settle = (trades, sum) => trades.reduce((a, t) => a + t.side * t.units * (sum - t.px), 0);
/** Net contracts you hold from a list of trades. */
export const position = (trades) => trades.reduce((a, t) => a + t.side * t.units, 0);
/** Where the money went: P&L split by who you traded with and by whether it was your market. */
export function breakdown(hands) {
  const by = Object.fromEntries(SEATS.map((s) => [s, 0])); let made = 0, took = 0;
  for (const h of hands) for (const t of h.trades) { const p = t.side * t.units * (h.sum - t.px); by[t.with] += p; if (t.made) made += p; else took += p; }
  return { by, made, took, total: made + took };
}

/** Play a whole game by a fixed rule, for tuning, tests and the "careful player" benchmark.
 *  `style`: "careful" (widest market, follows what the informed do, only takes the guesser's
 *  prices), "blind" (widest market around the cards' fair value, takes anyone's price that
 *  looks cheap), or "tight" (1-point markets, takes anyone). Returns {total, hands}. */
export function autoPlay(seed, style = "careful", opts = {}) {
  const game = newGame(seed, opts), hands = [];
  for (let h = 0; h < HANDS; h++) {
    const cards = dealHand(seed, h), trades = []; let est = null;
    for (let t = 0; t < TURNS; t++) {
      const who = makerFor(h, t), rnd = turnRnd(seed, h, t), f = fair(cards);
      const view = style === "careful" && est != null ? clamp(est, ...bounds(cards)) : f;
      if (who === "you") {
        const w = style === "tight" ? 1 : maxSpread(cards), [bid, ask] = legal(cards, view - w / 2, view + w / 2);
        for (const seat of game.seats) {
          const r = respond(seat.role, cards, bid, ask, rnd);
          if (r.side === "pass") continue;
          trades.push({ side: r.side === "buy" ? -1 : 1, px: r.side === "buy" ? ask : bid, units: r.units, with: seat.name, made: true });
          if (seat.role === "sharp") est = r.side === "buy" ? ask + 3 : bid - 3;
        }
      } else {
        const seat = game.seats[who], [bid, ask] = quote(seat.role, cards, rnd);
        if (style === "careful" && seat.role !== "loose") { if (seat.role === "sharp") est = (bid + ask) / 2; }
        else if (view - ask >= 1) trades.push({ side: 1, px: ask, units: style === "careful" ? 3 : 2, with: seat.name, made: false });
        else if (bid - view >= 1) trades.push({ side: -1, px: bid, units: style === "careful" ? 3 : 2, with: seat.name, made: false });
      }
      reveal(cards);
    }
    hands.push({ trades, sum: truth(cards) });
  }
  return { total: breakdown(hands).total, hands, game };
}
