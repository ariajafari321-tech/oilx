// The balance on the Today page, as plain numbers: no React, no DOM, so it can be tested.
// Each signal is a weight hanging from a beam at its reading (-1 bearish .. +1 bullish);
// its mass is the weight the bot gives it. The beam's resting angle is the combined lean.

export const MAX_TILT = 0.18;                       // radians (about 10 degrees) at a lean of +-1
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Where the beam comes to rest for a lean in [-1, 1]. Positive tips the bullish (right) end down. */
export function equilibrium(lean) {
  return Math.atan(clamp(lean, -1, 1) * Math.tan(MAX_TILT));
}

/** The lean if some weights have been dragged from their real reading `s` to `x`.
 *  The bot rescales the raw weighted sum before it reports a score; the same factor is
 *  applied to the change, held to a sane range so readings that cancel cannot blow it up. */
export function whatIf(score, items) {
  const moved = items.reduce((a, i) => a + i.w * (i.x - i.s), 0);
  if (Math.abs(moved) < 1e-9) return score;
  const raw = items.reduce((a, i) => a + i.w * i.s, 0);
  const f = Math.abs(raw) > 0.02 ? clamp(score / raw, 1, 2.5) : 1.5;
  return clamp(score + f * moved, -1, 1);
}

/** One step of the beam: a damped swing toward its resting angle (semi-implicit Euler). */
export function stepBeam({ theta, omega }, target, dt, k = 26, c = 2.6) {
  const w = omega + (-k * (theta - target) - c * omega) * dt;
  return { theta: theta + w * dt, omega: w };
}

/** One step of a hanging weight: a pendulum whose hook is accelerating sideways at `ax` px/s^2. */
export function stepBob({ phi, vel }, ax, dt, len = 80, g = 2600, c = 2.2) {
  const v = vel + (-(g / len) * Math.sin(phi) - c * vel - (ax / len) * Math.cos(phi)) * dt;
  return { phi: clamp(phi + v * dt, -1.2, 1.2), vel: v };
}

/** Which string length (0 = shortest) each weight gets so discs at similar readings
 *  hang clear of one another. `half` is the beam's half-length in px. */
export function lanes(items, half, gap = 8) {
  const out = {}, placed = [];
  for (const it of [...items].sort((a, b) => a.x - b.x)) {
    let lane = 0;
    while (placed.some((p) => p.lane === lane && Math.abs(p.x - it.x) * half < p.r + it.r + gap)) lane++;
    placed.push({ lane, x: it.x, r: it.r });
    out[it.id] = lane;
  }
  return out;
}
