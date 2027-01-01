// "Make the market", as plain numbers. A contract's price wanders between 1c and 99c.
// You rest a bid and an ask. Ordinary traders hit your quotes at random, more often the
// closer you quote: that is where a market maker earns. But when the price moves through a
// quote that has not moved, you are filled at the old price: that is how one loses.
//
// The market and each player's book are separate, so two players (you and a rival bot) can
// trade the very same price path. Money is in cents per contract, and for every book
//   profit = cash + inventory x price = edge at the fills + moves while holding.

export const CAP = 8;            // most contracts a book may hold long or short
export const ROUND = 45;         // seconds
export const FLOW = { rate: 1.2, decay: 0.45, cool: 0.6 };
export const LEVELS = {
  calm: { name: "Calm", sigma: 0.7, jumpRate: 0.07, jump: [3, 6], reports: [] },
  normal: { name: "Normal", sigma: 0.9, jumpRate: 0.16, jump: [3, 7], reports: [] },
  news: { name: "News day", sigma: 0.9, jumpRate: 0.1, jump: [3, 7], reports: [14, 29], report: [8, 13] },
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** A small seeded random source, so a round can be replayed exactly. */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const gauss = (rnd) => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(6.283185307179586 * rnd());

// ---------- the market: one price, shared by everyone ----------
export function newMarket(level = "normal") {
  return { t: 0, mid: 50, prev: 50, level, rules: LEVELS[level] || LEVELS.normal, done: 0, over: false };
}
/** Seconds until the next scheduled report, or null when none is left. */
export function reportIn(m) {
  const at = m.rules.reports[m.done];
  return at == null ? null : Math.max(0, at - m.t);
}
/** Advance the price by dt seconds. Returns {jump, report} when news moved it, else null.
 *  Draws the same random numbers whatever the players do, so a seed replays the same market. */
export function tickMarket(m, dt, rnd) {
  if (m.over) return null;
  const r = m.rules, z = gauss(rnd), u = rnd(), side = rnd(), mag = rnd();
  let next = m.mid + r.sigma * Math.sqrt(dt) * z, news = null;
  m.t += dt;
  const due = r.reports[m.done];
  if (due != null && m.t >= due) {                    // a scheduled report: a big move, on time
    const j = (side < 0.5 ? -1 : 1) * (r.report[0] + mag * (r.report[1] - r.report[0]));
    next += j; m.done++; news = { jump: j, report: true };
  } else if (u < r.jumpRate * dt) {                   // unscheduled news
    const j = (side < 0.5 ? -1 : 1) * (r.jump[0] + mag * (r.jump[1] - r.jump[0]));
    next += j; news = { jump: j, report: false };
  }
  if (next < 6) next = 12 - next;
  if (next > 94) next = 188 - next;
  m.prev = m.mid; m.mid = next;
  if (m.t >= ROUND) m.over = true;
  return news;
}

// ---------- a book: one player's quotes, inventory and money ----------
export function newBook() {
  return { bid: 47, ask: 53, inv: 0, cash: 0, edge: 0, moves: 0, fills: 0, picked: 0, coolB: 0, coolA: 0 };
}
export const profit = (b, m) => b.cash + b.inv * m.mid;

/** Move the quotes: whole cents, inside 1..99, the ask always above the bid. */
export function setQuotes(b, bid, ask) {
  b.bid = clamp(Math.round(bid), 1, 98);
  b.ask = clamp(Math.round(ask), b.bid + 1, 99);
  return b;
}

/** Settle one tick of the market against a book. Call after tickMarket with the same dt.
 *  Returns the fills: [{side, price, mid, picked, gain, t}], gain being the edge of that fill. */
export function trade(b, m, dt, rnd, f = FLOW) {
  const mid = m.mid, out = [];
  b.moves += b.inv * (mid - m.prev);                  // what the inventory already held gained or lost
  b.coolB -= dt; b.coolA -= dt;
  const fill = (side, price, picked) => {
    const sgn = side === "buy" ? 1 : -1, gain = sgn * (mid - price);
    b.cash -= sgn * price; b.inv += sgn; b.edge += gain;
    b.fills++; if (picked) b.picked++;
    if (side === "buy") b.coolB = f.cool; else b.coolA = f.cool;
    out.push({ side, price, mid, picked, gain, t: m.t });
  };
  if (b.inv < CAP && b.coolB <= 0) {
    const d = mid - b.bid;
    if (d <= 0) fill("buy", b.bid, true);
    else if (rnd() < 1 - Math.exp(-f.rate * Math.exp(-f.decay * d) * dt)) fill("buy", b.bid, false);
  }
  if (b.inv > -CAP && b.coolA <= 0) {
    const d = b.ask - mid;
    if (d <= 0) fill("sell", b.ask, true);
    else if (rnd() < 1 - Math.exp(-f.rate * Math.exp(-f.decay * d) * dt)) fill("sell", b.ask, false);
  }
  return out;
}

// ---------- the bot ----------
/** Where the bot quotes: a fixed distance either side of the price, leaning away from what
 *  it holds. With a report under two seconds away it steps well back, as the real bot does. */
export function botQuotes(b, m, { half = 3, lean = 0.5, aside = true } = {}) {
  const due = reportIn(m), back = aside && due != null && due < 2 ? 14 : 0;
  const c = m.mid - lean * b.inv;
  return [c - half - back, c + half + back];
}
/** A bot on a timer: call every tick; it moves its quotes when its timer is up. `st` keeps the timer. */
export function botTick(b, m, st, every, opts) {
  const due = reportIn(m), near = opts?.aside !== false && due != null && due < 2;
  if (m.t >= st.next || near !== st.near) { const [bid, ask] = botQuotes(b, m, opts); setQuotes(b, bid, ask); st.next = m.t + every; st.near = near; }
}

/** Play a whole round with only the bot. Returns {book, market}. */
export function playBot(seed, every, level = "normal", opts = {}, dt = 1 / 60) {
  const price = seeded(seed), flow = seeded(seed * 13 + 5), m = newMarket(level), b = newBook(), st = { next: 0, near: false };
  while (!m.over) { botTick(b, m, st, every, opts); tickMarket(m, dt, price); trade(b, m, dt, flow); }
  return { book: b, market: m };
}

/** Stars for a round: one for finishing in profit, two for beating the rival bot,
 *  three for beating it by 20 cents or more. */
export function stars(you, rival) {
  return (you > 0 ? 1 : 0) + (you > rival ? 1 : 0) + (you >= rival + 20 ? 1 : 0);
}
