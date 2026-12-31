// "Price it yourself", as plain numbers. One contract pays $1 if WTI settles above a strike.
// Its fair price is the chance of that, and two inputs set the whole ladder: where you think
// the price is headed (the forward) and how far it could move by then (the volatility).

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** The normal distribution's cumulative chance up to x. */
export function cdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}
/** One standard deviation of the move, as a fraction of the price, over `hours`. */
export const sd = (sigma, hours) => sigma * Math.sqrt(Math.max(hours, 0.05) / 8760);
/** Chance the price settles above strike K. */
export const probAbove = (F, K, sigma, hours) => cdf(Math.log(F / K) / sd(sigma, hours));
/** The strike one standard deviation below the forward: the curve passes 84% there. */
export const oneSdStrike = (F, sigma, hours) => F * Math.exp(-sd(sigma, hours));
/** The volatility that puts the 84% point at strike K1. Held to a believable range. */
export const sigmaFor = (F, K1, hours) => clamp(Math.log(F / Math.min(K1, F * 0.9995)) / Math.sqrt(Math.max(hours, 0.05) / 8760), 0.05, 2);

/** Where your ladder disagrees with the market by more than its bid-ask spread.
 *  rows: [{k, bid, ask}] in dollars of probability (0..1). Returns the rows with
 *  yours, and gap > 0 when there is a trade: "yes" if you think it is worth more than
 *  the ask, "no" if less than the bid. Sorted with the biggest gap first. */
export function gaps(rows, F, sigma, hours) {
  return (rows || []).filter((r) => Number.isFinite(r.bid) && Number.isFinite(r.ask) && r.ask > 0.03 && r.bid < 0.97).map((r) => {
    const yours = probAbove(F, r.k, sigma, hours);
    const buy = yours - r.ask, sell = r.bid - yours;
    return { k: r.k, bid: r.bid, ask: r.ask, yours, gap: Math.max(buy, sell, 0), side: buy > 0 ? "yes" : sell > 0 ? "no" : null };
  }).sort((a, b) => b.gap - a.gap);
}

/** One step of a damped spring pulling x toward target. Returns [x, v]. */
export function spring(x, v, target, dt, k = 130, c = 10) {
  const nv = v + (-k * (x - target) - c * v) * dt;
  return [x + nv * dt, nv];
}
