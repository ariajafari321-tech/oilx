// The bean machine on the Today page, as plain numbers. The nearest WTI strip prices
// "WTI settles above K" for a ladder of strikes; the gaps between neighbouring strikes are
// the market's odds of settling in each range. Those odds become the bins balls fall into.

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Strike ladder -> [{k, p}]: the chance WTI settles above each strike, cleaned so it only
 *  ever falls as the strike rises. Uses the smoothed curve where there is one, else the mid. */
export function chances(rows) {
  const out = (rows || []).filter((r) => r && Number.isFinite(r.k)).map((r) => {
    const mid = Number.isFinite(r.bid) && Number.isFinite(r.ask) ? (r.bid + r.ask) / 2 : r.fair;
    return { k: r.k, p: clamp(Number.isFinite(r.fit) ? r.fit : mid, 0, 1) };
  }).filter((r) => Number.isFinite(r.p)).sort((a, b) => a.k - b.k);
  let floor = 1;
  for (const r of out) { r.p = Math.min(r.p, floor); floor = r.p; }
  return out;
}

/** Ranges and their odds: [{lo, hi, p}], lo/hi null for the open ends. Odds sum to 1.
 *  Only strikes the market is genuinely unsure about become edges, thinned to `max` bins. */
export function bins(rows, max = 11) {
  const ch = chances(rows);
  let edges = ch.filter((r) => r.p > 0.02 && r.p < 0.98);
  if (edges.length < 2) return [];
  const step = Math.ceil(edges.length / (max - 1));
  if (step > 1) edges = edges.filter((_, i) => i % step === 0);
  const out = [{ lo: null, hi: edges[0].k, p: 1 - edges[0].p }];
  for (let i = 0; i < edges.length - 1; i++) out.push({ lo: edges[i].k, hi: edges[i + 1].k, p: edges[i].p - edges[i + 1].p });
  out.push({ lo: edges[edges.length - 1].k, hi: null, p: edges[edges.length - 1].p });
  const sum = out.reduce((a, b) => a + b.p, 0) || 1;
  return out.map((b) => ({ ...b, p: b.p / sum }));
}

/** A strike like 79.49 means "at or above $79.50": show the price people would say. */
export function price(k) {
  const n = Math.round((k + 0.01) * 100) / 100;
  return "$" + (Number.isInteger(n) ? n : n.toFixed(2));
}
export function rangeLabel(b) {
  if (b.lo == null) return "under " + price(b.hi);
  if (b.hi == null) return price(b.lo) + " or more";
  return price(b.lo) + " to " + price(b.hi);
}

/** Which bin a uniform draw u in [0,1) lands in. */
export function pick(bs, u) {
  let acc = 0;
  for (let i = 0; i < bs.length; i++) { acc += bs[i].p; if (u < acc) return i; }
  return bs.length - 1;
}

/** A ball that must end in bin `bin` of a board with `nRows` rows of pegs bounces right
 *  exactly `bin` times. Which rows those are is left to chance. Returns 0/1 per row. */
export function pathTo(bin, nRows, rnd = Math.random) {
  const path = Array.from({ length: nRows }, (_, i) => (i < bin ? 1 : 0));
  for (let i = nRows - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [path[i], path[j]] = [path[j], path[i]]; }
  return path;
}

/** How many balls land in each bin if `n` are dropped in proportion to the odds (largest remainder). */
export function expected(bs, n) {
  const raw = bs.map((b) => b.p * n), base = raw.map(Math.floor);
  let left = n - base.reduce((a, b) => a + b, 0);
  const order = raw.map((v, i) => [v - base[i], i]).sort((a, b) => b[0] - a[0]);
  for (let i = 0; i < order.length && left > 0; i++, left--) base[order[i][1]]++;
  return base;
}
