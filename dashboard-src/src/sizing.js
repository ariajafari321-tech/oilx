// "Size the trade", as plain numbers. The bot's risk rules, the same ones in oilx/risk.py:
//   1. how much to hold = signal x (10% target / oil's volatility), never more than 1.5x
//   2. if the book is down 15% from its peak, hold nothing for 10 trading days,
//      then come back at half size.
export const RULES = { target: 0.10, cap: 1.5, kill: 0.15, flatDays: 10 };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** signal in [-1, 1], vol and drawdown as fractions (0.38 = 38%, 0.16 = down 16%).
 *  Returns the multiplier volatility allows, the position before the kill switch,
 *  whether the switch has tripped, and the position actually held (fraction of the account). */
export function size({ signal, vol, drawdown }, r = RULES) {
  const scalar = Math.min(r.target / Math.max(vol, 0.01), r.cap);
  const raw = clamp(signal * scalar, -r.cap, r.cap);
  const killed = drawdown >= r.kill;
  return { scalar, raw, killed, position: killed ? 0 : raw };
}
