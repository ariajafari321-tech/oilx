// "Make the market", as plain numbers. A contract's price wanders between 1c and 99c.
// You rest a bid and an ask. Ordinary traders hit your quotes at random, more often the
// closer you quote: that is where a market maker earns. But when the price moves through a
// quote that has not moved, you are filled at the old price: that is how one loses.
// Money is in cents per contract. profit = cash + inventory x price = edge + moves, always.

export const CAP = 8;            // most contracts you may hold long or short
export const ROUND = 45;         // seconds
export const RULES = { sigma: 0.9, jumpRate: 0.16, jumpMin: 3, jumpMax: 7, flow: 1.2, decay: 0.45, cool: 0.6 };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** A small seeded random source, so a round can be replayed exactly. */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const gauss = (rnd) => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(6.283185307179586 * rnd());

export function newGame() {
  return { t: 0, mid: 50, bid: 47, ask: 53, inv: 0, cash: 0, edge: 0, moves: 0, fills: 0, picked: 0, coolB: 0, coolA: 0, over: false };
}
export const profit = (g) => g.cash + g.inv * g.mid;

/** Move the quotes: whole cents, inside 1..99, the ask always above the bid. */
export function setQuotes(g, bid, ask) {
  g.bid = clamp(Math.round(bid), 1, 98);
  g.ask = clamp(Math.round(ask), g.bid + 1, 99);
  return g;
}

/** Advance the round by dt seconds. Returns the fills that happened: [{side, price, mid, picked, t}]. */
export function step(g, dt, rnd, r = RULES) {
  if (g.over) return [];
  const old = g.mid;
  let m = old + r.sigma * Math.sqrt(dt) * gauss(rnd);
  if (rnd() < r.jumpRate * dt) m += (rnd() < 0.5 ? -1 : 1) * (r.jumpMin + rnd() * (r.jumpMax - r.jumpMin));   // news
  if (m < 6) m = 12 - m;
  if (m > 94) m = 188 - m;
  g.moves += g.inv * (m - old);                      // what the inventory already held gained or lost
  g.mid = m; g.t += dt; g.coolB -= dt; g.coolA -= dt;
  const out = [];
  const fill = (side, price, picked) => {
    const sgn = side === "buy" ? 1 : -1;
    g.cash -= sgn * price; g.inv += sgn; g.edge += sgn * (m - price);
    g.fills++; if (picked) g.picked++;
    if (side === "buy") g.coolB = r.cool; else g.coolA = r.cool;
    out.push({ side, price, mid: m, picked, t: g.t });
  };
  if (g.inv < CAP && g.coolB <= 0) {
    const d = m - g.bid;
    if (d <= 0) fill("buy", g.bid, true);
    else if (rnd() < 1 - Math.exp(-r.flow * Math.exp(-r.decay * d) * dt)) fill("buy", g.bid, false);
  }
  if (g.inv > -CAP && g.coolA <= 0) {
    const d = g.ask - m;
    if (d <= 0) fill("sell", g.ask, true);
    else if (rnd() < 1 - Math.exp(-r.flow * Math.exp(-r.decay * d) * dt)) fill("sell", g.ask, false);
  }
  if (g.t >= ROUND) g.over = true;
  return out;
}

/** Where a simple bot would quote: a fixed distance either side, leaning away from what it holds. */
export function botQuotes(g, half = 3, lean = 0.5) {
  const c = g.mid - lean * g.inv;
  return [c - half, c + half];
}

/** Play a whole round with the bot requoting every `every` seconds. Returns the finished game. */
export function playBot(seed, every, half = 3, dt = 1 / 60) {
  const rnd = seeded(seed), g = newGame();
  let next = 0;
  while (!g.over) {
    if (g.t >= next) { const [b, a] = botQuotes(g, half); setQuotes(g, b, a); next = g.t + every; }
    step(g, dt, rnd);
  }
  return g;
}
