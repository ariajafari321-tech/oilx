// The trade jar, as plain numbers: discs under gravity in a box, bumping into each other.
// Each disc is {x, y, vx, vy, r, win, held}. Bigger discs are heavier.

/** Advance every disc by dt seconds inside box {w, h}. A gentle pull toward the middle
 *  heaps them into one mound. With `sort`, a divider stands in the middle: wins gather on
 *  its right, losses on its left, and a disc passes through the others until it is across.
 *  Returns the fastest speed afterwards, so the caller can stop when all is still. */
export function stepJar(discs, dt, box, { gravity = 2200, sort = false, bounce = 0.3, pull = 700 } = {}) {
  const mid = box.w / 2;
  const home = (d) => (d.win ? 1 : -1) * (d.x - mid) >= d.r;      // fully on its own side of the divider
  for (const d of discs) {
    if (d.held) continue;
    d.vy += gravity * dt;
    if (sort) { const side = d.win ? 1 : -1; d.vx += (home(d) ? -side * pull : side * 2600) * dt; }
    else d.vx += Math.sign(mid - d.x) * Math.min(pull, Math.abs(mid - d.x) * 6) * dt;
    d.vx *= 0.992; d.vy *= 0.997;
    d.x += d.vx * dt; d.y += d.vy * dt;
  }
  for (let pass = 0; pass < 8; pass++) {
    for (let i = 0; i < discs.length; i++) {
      const a = discs[i];
      for (let j = i + 1; j < discs.length; j++) {
        const b = discs[j];
        // while sorting, a disc still on its way across passes through the others
        if (sort && !a.held && !b.held && (a.win !== b.win || !a.settled || !b.settled)) continue;
        const dx = b.x - a.x, dy = b.y - a.y, min = a.r + b.r, d2 = dx * dx + dy * dy;
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2) || 0.01, nx = dx / d, ny = d2 ? dy / d : 1, over = min - d;
        if (a.held && b.held) continue;
        // a held disc is immovable: the other one takes the whole correction
        const ia = a.held ? 0 : 1 / (a.r * a.r), ib = b.held ? 0 : 1 / (b.r * b.r), sum = ia + ib;
        a.x -= nx * over * (ia / sum); a.y -= ny * over * (ia / sum);
        b.x += nx * over * (ib / sum); b.y += ny * over * (ib / sum);
        const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (rel < 0) {
          const imp = (-(1 + bounce) * rel) / sum;
          a.vx -= imp * ia * nx; a.vy -= imp * ia * ny; b.vx += imp * ib * nx; b.vy += imp * ib * ny;
        }
      }
    }
    for (const d of discs) {
      if (d.held) continue;
      if (d.x < d.r) { d.x = d.r; if (d.vx < 0) d.vx *= -bounce; }
      if (d.x > box.w - d.r) { d.x = box.w - d.r; if (d.vx > 0) d.vx *= -bounce; }
      if (d.y > box.h - d.r) { d.y = box.h - d.r; if (d.vy > 0) d.vy *= -bounce; d.vx *= 0.96; }
      if (d.y < d.r - box.h) { d.y = d.r - box.h; if (d.vy < 0) d.vy = 0; }      // a ceiling far above, so a throw comes back
      if (sort && d.settled) {                         // once across, the divider is a wall
        const side = d.win ? 1 : -1;
        if (side * (d.x - mid) < d.r) { d.x = mid + side * d.r; if (side * d.vx < 0) d.vx *= -bounce; }
      }
    }
  }
  let fastest = 0;
  for (const d of discs) {
    d.settled = sort ? d.settled || home(d) : false;
    if (!d.held) fastest = Math.max(fastest, Math.hypot(d.vx, d.vy));
  }
  return fastest;
}

/** Radius for a trade's profit or loss: area in proportion to the money, within sane bounds. */
export function radius(pnl, biggest, max = 34, min = 7) {
  return Math.max(min, max * Math.sqrt(Math.abs(pnl) / Math.max(biggest, 0.01)));
}
