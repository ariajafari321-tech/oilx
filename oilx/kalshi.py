"""Kalshi oil markets vs an options-style fair value - the pmx scanner, new underlying.

A Kalshi market "WTI above $94.49 at 2:30pm" is a digital option on the CL front-month
settle. pmx priced Kalshi's crypto digitals off Deribit's full implied-vol surface; oil
has no free options chain, so the model here is deliberately simpler and says so:

    P(S_T > K) = N(d2)  with  sigma = OVX / 100  (Cboe's 30-day oil implied vol)

- No skew (OVX is one number, not a smile). pmx showed the skew correction matters for
  far strikes, so far-from-the-money "edges" from this model are treated as model error
  first, and the suspect guard caps what the scanner will believe.
- The forward is the live CL front quote, cross-checked against the strip itself: the
  strike where the market's own prices cross 50c is the market-implied forward. If the
  quote and the implied forward disagree by more than half a short-horizon standard
  deviation, every signal is marked stale_underlying and nothing is tradable. Stale
  quotes manufacture fake edges; this is the pmx "price from the book" rule, automated.

Every emitted signal is logged with a timestamp so `kalshi-score` can grade it after
settlement: realized P&L per contract and Brier score of the model vs Kalshi's own mid,
with distinct settlement times as the honest sample size (pmx's `pmx score`, verbatim).
"""
from __future__ import annotations

import json
import logging
import math
import re
import time
from dataclasses import dataclass, asdict
from datetime import datetime, timezone
from pathlib import Path
from statistics import NormalDist

import numpy as np
import requests

log = logging.getLogger("oilx.kalshi")

PROD_BASE = "https://api.elections.kalshi.com/trade-api/v2"
UA = {"User-Agent": "oilx/0.1 (student research; read-only)"}
SERIES = ["KXWTI", "KXWTIW", "KXWTIMONTHLY"]  # daily / weekly / monthly WTI price
YEAR_SEC = 365.0 * 86400


def norm_cdf(x: float) -> float:
    return 0.5 * (1 + math.erf(x / math.sqrt(2)))


def digital_above(fwd: float, k: float, sigma: float, t_years: float) -> float:
    """Black digital P(S_T > K), flat vol (no skew - see module docstring)."""
    t = max(t_years, 1e-8)
    sd = max(sigma, 1e-6) * math.sqrt(t)
    d2 = (math.log(fwd / k) - 0.5 * sd * sd) / sd
    return norm_cdf(d2)


def kalshi_taker_fee(price: float, contracts: int = 1, rate: float = 0.07) -> float:
    """Kalshi's fee: ceil to the cent of rate * C * P * (1-P), per fill (pmx fees.py)."""
    raw = rate * contracts * price * (1 - price)
    return math.ceil(round(raw * 100, 6)) / 100.0  # round first: float dust must not add a cent


@dataclass(slots=True)
class Signal:
    ts: str                  # scan timestamp (UTC iso)
    ticker: str
    close_time: str
    strike: float
    side: str                # "yes" or "no"
    price: float             # ask paid for that side
    fee: float
    model_p: float           # model probability the BOUGHT side pays out
    edge: float              # model_p - price - fee
    kalshi_mid: float        # market mid for YES (for Brier comparison later)
    fwd: float
    sigma: float
    t_hours: float
    oi: float
    flags: str               # "", "suspect", "stale_underlying", ...
    tier: str = "main"       # "main" (full size) or "probe" (tiny size, calibration data)
    underlying: str = "WTI"  # which forward priced this signal (WTI or BRENT)


# ---------------------------------------------------------------- data access

def _num(v) -> float | None:
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def normalize_market(m: dict) -> dict:
    """Map any generation of Kalshi's market payload onto the names the scanner uses:
    yes_bid / yes_ask in dollars [0, 1] and open_interest in contracts.

    Kalshi migrated to fixed-point STRING fields (yes_bid_dollars, yes_ask_dollars,
    open_interest_fp) and removed the legacy integer-cent fields. The scanner read the
    legacy names, silently got the defaults (bid 0, ask 1, OI 0), and rejected every
    market on the open-interest floor for its whole first month live (found 2026-11-09
    by looking at a raw payload). Legacy ints are cents; legacy floats are dollars."""
    out = dict(m)
    for name in ("yes_bid", "yes_ask"):
        d = _num(m.get(name + "_dollars"))
        if d is None and name in m:
            v = m[name]
            d = v / 100 if isinstance(v, int) and not isinstance(v, bool) else _num(v)
        if d is not None:
            out[name] = d
    oi = _num(m.get("open_interest_fp"))
    if oi is None:
        oi = _num(m.get("open_interest"))
    if oi is not None:
        out["open_interest"] = oi
    return out


def quote_health(markets: list[dict]) -> dict:
    """The schema-drift canary: how many markets carry a usable two-sided quote and
    any open interest. A populated series where NONE do is a parsing failure, not a
    quiet market - the caller must shout, not shrug."""
    n = len(markets)
    two_sided = sum(1 for m in markets
                    if 0 < float(m.get("yes_bid", 0) or 0) and float(m.get("yes_ask", 1) or 1) < 1)
    with_oi = sum(1 for m in markets if float(m.get("open_interest", 0) or 0) > 0)
    return {"markets": n, "two_sided": two_sided, "with_oi": with_oi,
            "suspect_schema": n >= 5 and two_sided == 0 and with_oi == 0}


def fetch_markets(series: str, base: str = PROD_BASE, status: str = "open") -> list[dict]:
    out, cursor = [], None
    for _ in range(20):
        params = {"series_ticker": series, "status": status, "limit": 200}
        if cursor:
            params["cursor"] = cursor
        r = requests.get(f"{base}/markets", params=params, headers=UA, timeout=30)
        r.raise_for_status()
        j = r.json()
        out.extend(normalize_market(m) for m in j.get("markets", []))
        cursor = j.get("cursor")
        if not cursor:
            break
        time.sleep(0.2)
    return out


def load_snapshot(path: Path) -> list[dict]:
    """Offline mode: a saved {"markets": [...]} file instead of the live API."""
    return [normalize_market(m) for m in json.loads(path.read_text())["markets"]]


# ---------------------------------------------------------------- the scan

def implied_forward_from_ranges(markets: list[dict]) -> tuple[float, float] | None:
    """Fallback forward for strips of 'between' (range) markets with no one-sided
    strikes: the midpoint of the bucket the market prices highest, plus the bucket
    half-width as the extra tolerance the stale check should allow."""
    best = None
    for m in markets:
        if m.get("strike_type") != "between":
            continue
        lo, hi = m.get("floor_strike"), m.get("cap_strike")
        yb, ya = m.get("yes_bid", 0), m.get("yes_ask", 1)
        if lo is None or hi is None or yb <= 0 or ya >= 1:
            continue
        mid = (yb + ya) / 2
        if best is None or mid > best[0]:
            best = (mid, (float(lo) + float(hi)) / 2, (float(hi) - float(lo)) / 2)
    return (best[1], best[2]) if best else None


def implied_forward(markets: list[dict]) -> float | None:
    """The strike where the market's own YES mid crosses 0.5, linearly interpolated.
    Only 'greater' markets with a two-sided quote count."""
    pts = []
    for m in markets:
        if m.get("strike_type") not in (None, "greater"):
            continue
        k = m.get("floor_strike")
        yb, ya = m.get("yes_bid", 0), m.get("yes_ask", 1)
        if k is None or yb <= 0 or ya >= 1 or ya - yb > 0.10:
            continue
        pts.append((float(k), (yb + ya) / 2))
    pts.sort()
    for (k0, p0), (k1, p1) in zip(pts, pts[1:]):
        if p0 >= 0.5 >= p1:
            if p0 == p1:
                return (k0 + k1) / 2
            w = (p0 - 0.5) / (p0 - p1)
            return k0 + w * (k1 - k0)
    return None


def _strip_is_stale(strip: list[dict], fwd: float, sigma: float, t_years: float,
                    stale_sd_frac: float) -> bool:
    """Quote vs the strip's own implied forward; range strips get the max-mid-bucket
    fallback with the bucket half-width added to the tolerance."""
    sd_px = fwd * sigma * math.sqrt(max(t_years, 1e-8))
    tol = stale_sd_frac * max(sd_px, 0.10)
    imp = implied_forward(strip)
    if imp is None:
        rng = implied_forward_from_ranges(strip)
        if rng is not None:
            imp, halfwidth = rng
            tol += halfwidth
            # "the bucket the market prices highest" is ambiguous when several buckets
            # tie at the top (wide vol against narrow buckets: a flat-topped strip), and
            # the first of the tied buckets can sit dollars from the centre. The fitted
            # curve uses every bucket, so its centre is the better read when it exists.
            sf = fit_strip(strip, t_years)
            if sf is not None and sf.fwd:
                imp = sf.fwd
    return imp is not None and abs(fwd - imp) > tol


def _fair_yes(m: dict, fwd: float, sigma: float, t_years: float) -> float | None:
    """Model P(YES pays) for one market, or None for structures we can't parse."""
    st = m.get("strike_type") or "greater"
    lo, hi = m.get("floor_strike"), m.get("cap_strike")
    if st == "greater" and lo is not None:
        return digital_above(fwd, float(lo), sigma, t_years)
    if st == "less" and (hi is not None or lo is not None):
        return 1.0 - digital_above(fwd, float(hi if hi is not None else lo), sigma, t_years)
    if st == "between" and lo is not None and hi is not None:
        return digital_above(fwd, float(lo), sigma, t_years) \
            - digital_above(fwd, float(hi), sigma, t_years)
    return None


def moneyness_z(m: dict, fwd: float, sigma: float, t_years: float) -> float | None:
    """How many settlement-horizon standard deviations the market's strike sits from
    the forward (range buckets: their midpoint). The flat-vol model is only trusted
    near the money: on the live 2026-11-09 daily strip it matched the market within
    ~1c for |z| < 0.7 and was 2-4c too cheap in BOTH wings (a volatility smile the
    model does not have). Outside the trusted band the model's "edge" is the smile."""
    st = m.get("strike_type") or "greater"
    lo, hi = m.get("floor_strike"), m.get("cap_strike")
    if st == "between" and lo is not None and hi is not None:
        k = (float(lo) + float(hi)) / 2
    elif st == "less":
        k = hi if hi is not None else lo
    else:
        k = lo
    if k is None or fwd <= 0 or sigma <= 0:
        return None
    sd = sigma * math.sqrt(max(t_years, 1e-8))
    return math.log(float(k) / fwd) / sd


def scan(markets_by_series: dict[str, list[dict]], fwd: float, sigma: float,
         *, now: float | None = None, min_edge: float = 0.05, suspect_edge: float = 0.25,
         min_hours: float = 2.0, max_days: float = 45.0, min_oi: float = 100.0,
         taker_rate: float = 0.07, stale_sd_frac: float = 0.1,
         probe_edge: float | None = None, underlying: str = "WTI",
         wing_z: float = 0.7, distrust_forward: bool = False,
         anchor: bool = False) -> list[Signal]:
    """probe_edge, if set below min_edge, emits a second tier of signals in
    [probe_edge, min_edge) tagged tier="probe" - tiny-size calibration trades whose whole
    purpose is to measure empirically whether sub-threshold edges are real. They are
    logged and scored separately and never counted as conviction."""
    emit_floor = min(min_edge, probe_edge) if probe_edge is not None else min_edge
    now = now or time.time()
    ts = datetime.fromtimestamp(now, tz=timezone.utc).isoformat(timespec="seconds")
    signals: list[Signal] = []

    for series, markets in markets_by_series.items():
        # group one strip per close time, so staleness is judged per strip
        strips: dict[str, list[dict]] = {}
        for m in markets:
            strips.setdefault(m.get("close_time", ""), []).append(m)

        for close_time, strip in strips.items():
            try:
                t_close = datetime.fromisoformat(close_time.replace("Z", "+00:00")).timestamp()
            except ValueError:
                continue
            t_hours = (t_close - now) / 3600
            if t_hours < min_hours or t_hours > max_days * 24:
                continue
            t_years = (t_close - now) / YEAR_SEC
            # anchor: a strip that implies its own forward is priced off THAT forward.
            # Strips of one underlying can settle on different contracts (weekly vs
            # monthly Brent sat $2 apart on 2026-11-10), so one forward per underlying
            # mis-prices the others by the whole basis.
            fwd_s = (implied_forward(strip) if anchor else None) or fwd

            # distrust_forward: the caller found this underlying's quote disagreeing with
            # its most precise strip, so NO strip priced off that quote can be trusted -
            # longer strips would otherwise slip through on their wider dollar tolerance.
            flags_strip = "stale_underlying" if distrust_forward or _strip_is_stale(
                strip, fwd_s, sigma, t_years, stale_sd_frac) else ""

            for m in strip:
                lo, hi = m.get("floor_strike"), m.get("cap_strike")
                yb, ya = float(m.get("yes_bid", 0)), float(m.get("yes_ask", 1))
                oi = float(m.get("open_interest", 0) or 0)
                if oi < min_oi:
                    continue
                p = _fair_yes(m, fwd_s, sigma, t_years)
                if p is None:
                    continue  # unknown structure: never price what we can't parse
                mid = (yb + ya) / 2 if (yb > 0 or ya < 1) else None

                for side, price, model_p in (("yes", ya, p), ("no", 1 - yb, 1 - p)):
                    if price <= 0.01 or price >= 0.99:
                        continue
                    fee = kalshi_taker_fee(price, 1, taker_rate)
                    edge = model_p - price - fee
                    if edge < emit_floor:
                        continue
                    flags = flags_strip
                    if edge > suspect_edge:
                        flags = (flags + ",suspect").strip(",")
                    z = moneyness_z(m, fwd_s, sigma, t_years)
                    if z is not None and abs(z) > wing_z:
                        # logged (so wing "edges" can be graded later) but never traded
                        flags = (flags + ",wing").strip(",")
                    signals.append(Signal(
                        ts=ts, ticker=m["ticker"], close_time=close_time,
                        strike=float(lo if lo is not None else hi),
                        side=side, price=round(price, 4), fee=fee, model_p=round(model_p, 4),
                        edge=round(edge, 4), kalshi_mid=round(mid, 4) if mid is not None else -1,
                        fwd=fwd_s, sigma=sigma, t_hours=round(t_hours, 2), oi=oi, flags=flags,
                        tier="main" if edge >= min_edge else "probe", underlying=underlying))
    signals.sort(key=lambda s: (s.flags != "", s.tier != "main", -s.edge))
    return signals


# ---------------------------------------------------------------- the market's own curve

_ND = NormalDist()


def _probit(p: float) -> float:
    return _ND.inv_cdf(min(max(p, 1e-6), 1 - 1e-6))


class StripFit:
    """A strip's own price curve, smoothed: P(settle above K) = N(poly(ln K)).

    For a lognormal settle price, probit(P) is a straight line in ln K - its slope is
    1/(vol * sqrt(T)) and its zero is the forward. So a weighted line through the
    strip's mids reads off the market's forward AND the market's vol for exactly this
    expiry, instead of borrowing a 30-day index vol (OVX) for a contract that settles
    in hours. A quadratic term is added when there are enough strikes to support it:
    that is the smile/skew the flat-vol model could never see.

    This is the maker's fair value from 2026-12-08. The flat-vol model made every quote
    a bet that OVX was right and the market's skew was wrong: 87 of 109 paper fills were
    YES bids, mostly above the forward, in a falling market. Quoting around the
    market's own smoothed curve takes no such view - the edge left is the margin and
    any single strike that sits off its neighbours."""

    def __init__(self, coef, x0: float, kmin: float, kmax: float, n: int, rmse: float,
                 t_years: float, kind: str):
        self.coef = [float(c) for c in coef]     # highest power first, in (ln K - x0)
        self.x0, self.kmin, self.kmax = x0, kmin, kmax
        self.n, self.rmse, self.t_years, self.kind = n, rmse, t_years, kind

    def _y(self, k: float, shift: float = 0.0) -> float:
        return float(np.polyval(self.coef, math.log(k) - shift - self.x0))

    def p_above(self, k: float, shift: float = 0.0) -> float:
        """P(settle > K). `shift` moves the forward up by that log amount."""
        return norm_cdf(self._y(k, shift))

    def covers(self, m: dict) -> bool:
        ks = [float(v) for v in (m.get("floor_strike"), m.get("cap_strike")) if v is not None]
        return bool(ks) and all(self.kmin - 1e-9 <= k <= self.kmax + 1e-9 for k in ks)

    def fair_yes(self, m: dict, shift: float = 0.0) -> float | None:
        st = m.get("strike_type") or "greater"
        lo, hi = m.get("floor_strike"), m.get("cap_strike")
        if st == "greater" and lo is not None:
            return self.p_above(float(lo), shift)
        if st == "less" and (hi is not None or lo is not None):
            return 1.0 - self.p_above(float(hi if hi is not None else lo), shift)
        if st == "between" and lo is not None and hi is not None:
            return self.p_above(float(lo), shift) - self.p_above(float(hi), shift)
        return None

    def sensitivity(self, m: dict) -> float | None:
        """d(fair YES) / d(ln forward): how many dollars of fair value a 100% move in
        the underlying is worth, i.e. x0.01 = the change for a 1% move."""
        up, dn = self.fair_yes(m, 0.001), self.fair_yes(m, -0.001)
        return None if up is None or dn is None else (up - dn) / 0.002

    @property
    def slope(self) -> float:          # d probit / d ln K at the centre of the fit
        return float(np.polyval(np.polyder(self.coef), 0.0))

    @property
    def sigma(self) -> float | None:   # the vol the strip itself implies, annualized
        b = self.slope
        return None if b >= 0 else (-1.0 / b) / math.sqrt(max(self.t_years, 1e-8))

    @property
    def fwd(self) -> float | None:     # where the curve crosses 50c (linearized at the centre)
        b = self.slope
        return None if b >= 0 else float(math.exp(self.x0 - np.polyval(self.coef, 0.0) / b))

    def summary(self) -> dict:
        return {"n": self.n, "rmse": round(self.rmse, 4), "kind": self.kind,
                "sigma": None if self.sigma is None else round(self.sigma, 4),
                "fwd": None if self.fwd is None else round(self.fwd, 2)}


def fit_strip(strip: list[dict], t_years: float, *, max_spread: float = 0.10,
              max_rmse: float = 0.03) -> StripFit | None:
    """Fit one strip's curve from its own two-sided quotes, or None when the strip
    cannot support one (too few quoted strikes, no spread of prices, a bad fit).
    Threshold strips: weighted polynomial in probit space. Range-only strips: the two
    lognormal parameters by grid search on the bucket prices."""
    pts = []
    for m in strip:
        if (m.get("strike_type") or "greater") != "greater" or m.get("floor_strike") is None:
            continue
        yb, ya = float(m.get("yes_bid", 0) or 0), float(m.get("yes_ask", 1) or 1)
        mid = (yb + ya) / 2
        if yb <= 0 or ya >= 1 or ya - yb > max_spread or not 0.04 <= mid <= 0.96:
            continue
        # a 5c-wide quote on a 4c contract is a placeholder, not a price: in the tails
        # the spread has to be small against the contract's own value to count
        if ya - yb > max(0.03, 0.5 * min(mid, 1 - mid)):
            continue
        pts.append((float(m["floor_strike"]), mid, ya - yb))
    if len(pts) >= 4 and max(p[1] for p in pts) - min(p[1] for p in pts) >= 0.25:
        pts.sort()
        ks = np.array([p[0] for p in pts])
        mids = np.array([p[1] for p in pts])
        x = np.log(ks)
        x0 = float(x.mean())
        y = np.array([_probit(v) for v in mids])
        # a half-spread of price error is (half-spread / pdf) of probit error
        pdf = np.exp(-0.5 * y * y) / math.sqrt(2 * math.pi)
        w = pdf / (np.array([p[2] for p in pts]) / 2 + 0.005)

        def _try(deg):
            c = np.polyfit(x - x0, y, deg, w=w)
            est = np.array([norm_cdf(v) for v in np.polyval(c, x - x0)])
            d = np.polyval(np.polyder(c), np.array([x.min(), x.max()]) - x0)
            return c, float(np.sqrt(np.mean((est - mids) ** 2))), bool((d < 0).all())

        c, rmse, mono = _try(1)
        # skew (quadratic) then fat tails (cubic), each only with strikes to spare and
        # only if it cuts the error by a fifth - a parameter has to pay for itself
        for deg, need in ((2, 6), (3, 9)):
            if len(pts) < need:
                break
            c2, rmse2, mono2 = _try(deg)
            if mono2 and rmse2 < 0.8 * rmse:
                c, rmse, mono = c2, rmse2, mono2
        if mono and rmse <= max_rmse:
            return StripFit(c, x0, float(ks.min()), float(ks.max()), len(pts), rmse,
                            t_years, "thresholds")
        return None

    # range-only strip: P(bucket) = N((m - ln lo)/s) - N((m - ln hi)/s)
    bk = []
    for m in strip:
        if m.get("strike_type") != "between":
            continue
        lo, hi = m.get("floor_strike"), m.get("cap_strike")
        yb, ya = float(m.get("yes_bid", 0) or 0), float(m.get("yes_ask", 1) or 1)
        if lo is None or hi is None or yb <= 0 or ya >= 1 or ya - yb > max_spread:
            continue
        bk.append((math.log(float(lo)), math.log(float(hi)), (yb + ya) / 2))
    if len(bk) < 4:
        return None
    lo_a, hi_a, mid_a = (np.array(v) for v in zip(*bk))
    centre = float(((lo_a + hi_a) / 2)[int(mid_a.argmax())])
    width = float(np.median(hi_a - lo_a))
    cdf = np.vectorize(norm_cdf)

    def _loss(mu, sd):
        return float(np.sum((cdf((mu - lo_a) / sd) - cdf((mu - hi_a) / sd) - mid_a) ** 2))

    best = (float("inf"), centre, width * 2)
    mus = centre + width * np.linspace(-2.5, 2.5, 41)
    sds = width * np.geomspace(0.3, 12, 40)
    for _round in range(3):
        for mu in mus:
            for sd in sds:
                v = _loss(mu, sd)
                if v < best[0]:
                    best = (v, float(mu), float(sd))
        _, mu, sd = best
        mus = mu + (mus[1] - mus[0]) * np.linspace(-1, 1, 21)
        sds = sd * np.geomspace(0.85, 1.18, 21)
    loss, mu, sd = best
    rmse = math.sqrt(loss / len(bk))
    if rmse > max_rmse:
        return None
    return StripFit([-1.0 / sd, mu / sd], 0.0, float(math.exp(lo_a.min())),
                    float(math.exp(hi_a.max())), len(bk), rmse, t_years, "ranges")


# ---------------------------------------------------------------- strip view

def strip_view(markets: list[dict], fwd: float, sigma: float, *, now: float | None = None,
               wing_z: float = 0.7) -> dict | None:
    """Model-vs-market for the nearest threshold strip: one row per strike with the
    live bid/ask, the model's fair value and the strike's moneyness. This is the
    picture that shows where the flat-vol model can be trusted (near the money) and
    where the market prices a smile it lacks (the wings)."""
    now = now or time.time()
    strips: dict[str, list[dict]] = {}
    for m in markets:
        if (m.get("strike_type") or "greater") == "greater" and m.get("floor_strike") is not None:
            strips.setdefault(m.get("close_time", ""), []).append(m)
    best = None
    for ct, strip in strips.items():
        try:
            t_close = datetime.fromisoformat(ct.replace("Z", "+00:00")).timestamp()
        except ValueError:
            continue
        if t_close <= now or len(strip) < 5:
            continue
        if best is None or t_close < best[0]:
            best = (t_close, ct, strip)
    if best is None:
        return None
    t_close, ct, strip = best
    t_years = (t_close - now) / YEAR_SEC
    sf = fit_strip(strip, t_years)
    rows = []
    for m in sorted(strip, key=lambda x: float(x["floor_strike"])):
        yb, ya = float(m.get("yes_bid", 0) or 0), float(m.get("yes_ask", 1) or 1)
        rows.append({"k": float(m["floor_strike"]), "bid": round(yb, 4), "ask": round(ya, 4),
                     "fair": round(_fair_yes(m, fwd, sigma, t_years), 4),
                     # the strip's own smoothed curve: what the maker quotes around
                     "fit": round(sf.fair_yes(m), 4) if sf is not None and sf.covers(m) else None,
                     "z": round(moneyness_z(m, fwd, sigma, t_years), 3),
                     "oi": float(m.get("open_interest", 0) or 0)})
    return {"close_time": ct, "t_hours": round((t_close - now) / 3600, 1), "fwd": fwd,
            "sigma": sigma, "implied_fwd": implied_forward(strip), "wing_z": wing_z,
            "fit_sigma": None if sf is None or sf.sigma is None else round(sf.sigma, 4),
            "rows": rows}


# ---------------------------------------------------------------- pricing forward

def pricing_forward(markets: list[dict], quote: float | None, *, max_gap_pct: float = 3.0,
                    now: float | None = None) -> dict | None:
    """Which forward should price an underlying's markets, and can it be trusted?

    The market's own nearest threshold strip implies a forward (the strike where its
    mid crosses 50c). That number is for exactly the right contract and is as fresh as
    the book itself, so it is the pricing forward whenever it exists. The external
    quote (Yahoo, 10-15 minutes delayed, sometimes a different contract month) is
    demoted to a sanity check: only a gap bigger than max_gap_pct means something is
    actually broken.

    Why this replaced the sd-based check (2026-11-10): the tolerance was 0.1 settlement
    sd, which is ~$0.11 with five hours to settle. A delayed quote in a moving market
    is routinely $0.50 off, so the guard switched the whole bot off every morning - it
    was measuring the quote's delay, not the market's health.

    The trade-off, stated plainly: priced off its own forward, the model agrees with
    the market at the money by construction. What is left is the SHAPE of the curve
    (the model's vol against the market's), so taker "edges" all but vanish and the
    maker simply quotes a margin under a model fair that is anchored to the market.
    """
    sv = strip_view(markets, quote or 1.0, 1.0, now=now)
    implied = sv.get("implied_fwd") if sv else None
    if implied is None and quote is None:
        return None
    if implied is None:
        return {"fwd": quote, "source": "quote", "quote": quote, "implied": None,
                "gap": None, "gap_pct": None, "limit_pct": max_gap_pct, "distrust": False}
    if quote is None:
        return {"fwd": implied, "source": "strip", "quote": None, "implied": round(implied, 2),
                "gap": None, "gap_pct": None, "limit_pct": max_gap_pct, "distrust": False}
    gap = quote - implied
    pct = abs(gap) / implied * 100
    return {"fwd": implied, "source": "strip", "quote": round(quote, 2),
            "implied": round(implied, 2), "gap": round(gap, 2), "gap_pct": round(pct, 2),
            "limit_pct": max_gap_pct, "distrust": pct > max_gap_pct}


# ---------------------------------------------------------------- maker quotes

def shadow_fills(prev_quotes: list[dict], markets: list[dict], ts: str,
                 now: float | None = None) -> list[dict]:
    """Paper fills for last cycle's passive quotes, judged against the PRODUCTION book.

    Demo-exchange fills prove the order plumbing, not the strategy: the demo book for
    these markets is nearly empty, so a resting bid there can sit forever. Shadow fills
    answer the real question - would this quote have traded on the real exchange? - with
    a deliberately conservative rule: a bid at price P counts as filled only if, by the
    next scan, the best ASK on that side has come down to or through P (someone was
    willing to sell at our price). Merely becoming the best bid is not a fill.

    Adverse selection is therefore built in, not assumed away: by construction these
    fills happen exactly when the market moved against the quote. Rows are returned in
    the signal-log shape (tier="maker_shadow", fee 0 - makers pay none) so kalshi-score
    grades them at settlement alongside everything else.

    Quotes carry their posting time and lifetime (2026-12-08). A real order now expires
    on the exchange after `life_min`, so a paper quote older than that cannot fill
    either - before this, one scan a day meant day-old quotes were "filled" hours after
    the market had left them behind. `age_min` is logged so staleness can be measured."""
    now = now or time.time()
    by = {m.get("ticker"): m for m in markets}
    fills = []
    for q in prev_quotes:
        m = by.get(q.get("ticker"))
        if not m:
            continue  # market closed or vanished: no fill
        age = (now - q["quote_ts"]) / 60 if q.get("quote_ts") else None
        if age is not None and q.get("life_min") and age > float(q["life_min"]) + 1:
            continue  # the real order had already expired
        yb, ya = float(m.get("yes_bid", 0) or 0), float(m.get("yes_ask", 1) or 1)
        ask = ya if q["side"] == "yes" else 1 - yb
        if ask <= q["price"] + 1e-9 and 0 < ask < 1:
            fills.append({
                "ts": ts, "ticker": q["ticker"], "close_time": q.get("close_time", ""),
                "strike": 0.0, "side": q["side"], "price": q["price"], "fee": 0.0,
                "model_p": q["fair"], "edge": round(q["fair"] - q["price"], 4),
                "kalshi_mid": q.get("mid", -1), "fwd": q.get("fwd", 0), "sigma": q.get("sigma", 0),
                "t_hours": q.get("t_hours", 0), "oi": q.get("oi", 0), "flags": "",
                "tier": "maker_shadow", "underlying": q.get("underlying", "WTI"),
                "age_min": None if age is None else round(age, 1),
                "gen": q.get("gen", 1)})
    return fills


def event_blackout(events: list[str], *, before_min: float = 10, after_min: float = 5,
                   now: datetime | None = None) -> str | None:
    """Is now inside the no-quote window around a scheduled data release?

    `events` are New York wall-clock times like "WED 10:30" (the weekly EIA inventory
    report; "THU 11:00" is where it lands in holiday weeks). A resting bid is a free
    option for anyone who reads the number first, so the maker pulls its quotes shortly
    before and re-posts once the first repricing is done - standard practice on any
    market-making desk. Returns the event that triggered, or None."""
    from zoneinfo import ZoneInfo
    ny = (now or datetime.now(timezone.utc)).astimezone(ZoneInfo("America/New_York"))
    days = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"]
    for ev in events or []:
        try:
            day, hm = ev.split()
            hh, mm = (int(x) for x in hm.split(":"))
            if days.index(day.upper()[:3]) != ny.weekday():
                continue
        except (ValueError, IndexError):
            continue
        delta = (ny - ny.replace(hour=hh, minute=mm, second=0, microsecond=0)).total_seconds() / 60
        if -before_min <= delta <= after_min:
            return ev
    return None


def position_direction(ticker: str, position: float) -> float:
    """Signed bullish contracts in one held market: YES on an "above" strike gains when
    oil rises (+), NO on one gains when it falls (-). Range buckets pay for landing in a
    band, which is not a direction, so they count as zero."""
    return float(position) if re.search(r"-T[\d.]+$", ticker or "") else 0.0


def net_inventory(positions: list[dict]) -> dict[str, float]:
    """{underlying: net bullish contracts} from [{"ticker", "position"}, ...]."""
    out: dict[str, float] = {}
    for p in positions:
        t = p.get("ticker") or ""
        u = "BRENT" if t.startswith("KXBRENT") else "WTI"
        out[u] = out.get(u, 0.0) + position_direction(t, p.get("position", 0) or 0)
    return out


def select_quotes(cands: list[dict], inventory: dict[str, float] | None = None, *,
                  size: int = 5, max_quotes: int = 6, max_net: float = 10.0,
                  skew: float = 0.002, min_margin: float = 0.01,
                  held: set | None = None, reject_counts: dict | None = None) -> list[dict]:
    """Choose which candidate quotes actually rest, given what is already owned.

    This is the inventory half of the Avellaneda-Stoikov market-making model, kept to
    its two usable ideas:
    1. A reservation price. Holding net bullish contracts, every further bullish bid is
       shaded DOWN by `skew` per contract held and every bearish bid shaded UP (never
       closer to fair than `min_margin`) - the quotes lean toward getting flat.
    2. A hard limit. Assume every resting bid on one side fills at once, which is what
       happens when the market runs: inventory plus same-direction quotes may not
       exceed `max_net` contracts per underlying.
    And each strip gets at most one bullish and one bearish quote, so one move cannot
    fill a whole ladder (on 2026-12-07 five YES bids on consecutive strikes of one
    strip were all hit by the same $1.50 drop: 23 contracts, one bet).

    Candidates are taken closest-to-the-book first (those are the ones that can trade),
    busiest market first among equals."""
    inv = dict(inventory or {})
    held = held or set()
    rej = reject_counts if reject_counts is not None else {}
    rej.setdefault("inventory", 0)
    planned: dict[tuple, float] = {}
    used: set = set()
    out: list[dict] = []
    for c in sorted(cands, key=lambda c: (round(c["book_bid"] - c["price"], 2), -c["oi"])):
        if len(out) >= max_quotes:
            break
        u, d = c.get("underlying", "WTI"), int(c.get("dir", 0))
        if c["ticker"] in held or c["ticker"] in used:
            continue
        slot = (c.get("strip", c.get("close_time", "")), d)
        if slot in used:
            continue
        q = inv.get(u, 0.0)
        if d and d * q + planned.get((u, d), 0.0) + size > max_net + 1e-9:
            rej["inventory"] += 1
            continue
        shift = skew * q * d
        margin = max(c.get("margin", 0.02) + shift, min_margin)
        px = math.floor(round((c["fair"] - margin) * 100, 6)) / 100
        px = min(px, round(c["book_ask"] - 0.01, 2))
        if c.get("gen", 1) >= 2:
            px = min(px, math.floor(round((c["book_bid"] + 0.01) * 100, 6)) / 100)   # never outbid the market by more than 1c
        if px < max(c["book_bid"] - c.get("max_depth", 0.06), 0.02) or px > 0.97:
            continue
        out.append({**c, "price": round(px, 2), "inv_shift": round(shift, 4)})
        used.add(c["ticker"])
        used.add(slot)
        planned[(u, d)] = planned.get((u, d), 0.0) + size
    return out


def maker_quotes(markets_by_series: dict[str, list[dict]], fwd: float, sigma: float,
                 *, now: float | None = None, margin: float = 0.02, min_oi: float = 500.0,
                 max_quotes: int = 6, min_hours: float = 2.0, max_days: float = 45.0,
                 stale_sd_frac: float = 0.1, underlying: str = "WTI",
                 max_depth: float = 0.06,
                 reject_counts: dict | None = None, wing_z: float = 0.7,
                 distrust_forward: bool = False, anchor: bool = False,
                 fit: bool = False, both_sides: bool = False, move_sd: float = 0.0,
                 life_min: float = 25.0, fair_band: tuple[float, float] = (0.08, 0.92),
                 model_margin_extra: float = 0.0, fits_out: dict | None = None) -> list[dict]:
    """Passive resting bids at fair minus a margin, on liquid, non-stale strips.

    The taker scan asks "is the displayed price wrong by more than the fee?" - almost
    always no. This asks the maker question instead: "at what price would I be happy to
    be filled?" and rests there. On Kalshi the maker side pays no trading fee, so a fill
    at fair - margin is positive expected value IF fair is right when the fill happens.
    pmx's trader study found exactly this asymmetry: makers earned roughly what takers
    lost.

    Two generations live here.
    v1 (the defaults): flat-vol model fair, one quote per market with YES preferred, a
    fixed margin, biggest-OI markets first, at most max_quotes returned.
    v2 (fit / both_sides / move_sd, switched on in config since 2026-12-08):
    - fit: fair comes from the strip's own smoothed curve (StripFit) whenever the strip
      supports one, so a quote is not a bet on OVX against the market's skew. Strips
      with no fit fall back to the model and pay `model_margin_extra` for it.
    - both_sides: YES and NO are both candidates; every candidate carries its direction
      and sensitivity, and select_quotes() balances them against inventory. Nothing is
      truncated here.
    - move_sd: the margin grows with how far fair value can travel before the quote is
      refreshed: margin = max(margin, move_sd x |sensitivity| x vol x sqrt(life)). A
      contract a few hours from settlement moves ~10c on a 0.25% wiggle; a flat 2c
      margin there is a free option for whoever sees the move first. Month-end
      contracts barely move and keep the base margin.

    Price = fair - margin, capped at ask - 1c so it always rests (never crosses) and
    never more than max_depth below the current bid; only in markets with open interest
    >= min_oi; never on a stale strip.
    """
    now = now or time.time()
    rej = reject_counts if reject_counts is not None else {}
    rej.update({k: rej.get(k, 0) for k in
                ("window", "stale_strip", "low_oi", "unparsable", "wing", "price_bounds")})

    def _rej(k):
        rej[k] += 1

    life_years = life_min * 60 / YEAR_SEC
    cands: list[dict] = []
    for series, markets in markets_by_series.items():
        strips: dict[str, list[dict]] = {}
        for m in markets:
            strips.setdefault(m.get("close_time", ""), []).append(m)
        for close_time, strip in strips.items():
            try:
                t_close = datetime.fromisoformat(close_time.replace("Z", "+00:00")).timestamp()
            except ValueError:
                continue
            t_hours = (t_close - now) / 3600
            if t_hours < min_hours or t_hours > max_days * 24:
                rej["window"] += len(strip)
                continue
            t_years = (t_close - now) / YEAR_SEC
            # anchor: a strip that implies its own forward is priced off THAT forward.
            # Strips of one underlying can settle on different contracts (weekly vs
            # monthly Brent sat $2 apart on 2026-11-10), so one forward per underlying
            # mis-prices the others by the whole basis.
            fwd_s = (implied_forward(strip) if anchor else None) or fwd
            if distrust_forward or _strip_is_stale(strip, fwd_s, sigma, t_years, stale_sd_frac):
                rej["stale_strip"] += len(strip)
                continue
            sf = fit_strip(strip, t_years) if fit else None
            if sf is not None and fits_out is not None:
                fits_out[f"{series} {close_time}"] = {**sf.summary(), "t_hours": round(t_hours, 1)}
            vol_s = (sf.sigma if sf is not None and sf.sigma else None) or sigma
            for m in strip:
                oi = float(m.get("open_interest", 0) or 0)
                if oi < min_oi:
                    _rej("low_oi")
                    continue
                use_fit = sf is not None and sf.covers(m)
                p = sf.fair_yes(m) if use_fit else _fair_yes(m, fwd_s, sigma, t_years)
                if p is None:
                    _rej("unparsable")
                    continue
                if use_fit:
                    # the fitted curve is market-consistent in the wings too, but a few
                    # cents of margin on a 5c contract is not a quote anyone should rest
                    # (a range bucket is a small probability by construction, so its
                    # floor is lower: a few cents of fair value it still has to have)
                    lo_band = 0.05 if m.get("strike_type") == "between" else fair_band[0]
                    if not lo_band <= p <= fair_band[1]:
                        _rej("wing")
                        continue
                    sens = sf.sensitivity(m) or 0.0
                else:
                    z = moneyness_z(m, fwd_s, sigma, t_years)
                    if z is not None and abs(z) > wing_z:
                        _rej("wing")   # never quote where the flat-vol model is known wrong
                        continue
                    h = 0.001
                    up = _fair_yes(m, fwd_s * math.exp(h), sigma, t_years)
                    dn = _fair_yes(m, fwd_s * math.exp(-h), sigma, t_years)
                    sens = (up - dn) / (2 * h)
                # a lumpy book fits badly, and a bid is only as good as the fair value
                # under it: fit error beyond half a cent is added to the margin
                base = margin + (max(0.0, sf.rmse - 0.005) if use_fit else model_margin_extra)
                # how far fair can move while the quote rests, in dollars of contract value
                move = abs(sens) * vol_s * math.sqrt(life_years)
                mg = max(base, move_sd * move)
                yb, ya = float(m.get("yes_bid", 0)), float(m.get("yes_ask", 1))
                n_ok = 0
                for side, fair, bid, ask, sgn in (("yes", p, yb, ya, 1.0),
                                                  ("no", 1 - p, 1 - ya, 1 - yb, -1.0)):
                    if use_fit and not (lo_band if side == "yes" else fair_band[0]) <= fair <= fair_band[1]:
                        continue   # the band applies to the side being bought
                    px = math.floor(round((fair - mg) * 100, 6)) / 100
                    px = min(px, round(ask - 0.01, 2))      # always rests, never crosses
                    if fit:
                        # v2: never outbid the market by more than a cent on the strength
                        # of a fitted or modelled fair value: if fair - margin sits well
                        # above the best bid, the likelier story is that fair is wrong
                        px = min(px, math.floor(round((bid + 0.01) * 100, 6)) / 100)
                    # Resting BELOW the current bid is allowed - that is what passive
                    # means: the quote fills when the market trades down to it, and the
                    # margin is the payment for that adverse selection. (v1 required
                    # joining the bid, which in tight books is above fair - margin, so
                    # 35 straight cycles staged zero quotes. Depth is bounded so capital
                    # never parks far off-market.)
                    if px < max(bid - max_depth, 0.02) or px > 0.97:
                        continue
                    s_side = sgn * sens
                    cands.append({"ticker": m["ticker"], "side": side, "price": round(px, 2),
                                  "fair": round(fair, 4), "oi": oi, "close_time": close_time,
                                  "mid": round((yb + ya) / 2, 4), "fwd": fwd_s, "sigma": vol_s,
                                  "book_bid": round(bid, 4), "book_ask": round(ask, 4),
                                  "t_hours": round(t_hours, 2), "underlying": underlying,
                                  "strip": f"{series} {close_time}",
                                  "fair_src": "strip" if use_fit else "model",
                                  "margin": round(mg, 4), "max_depth": max_depth,
                                  "sens": round(s_side, 3),
                                  # a 1% move worth under 0.2c is not a direction
                                  "dir": 0 if abs(s_side) * 0.01 < 0.002 else (1 if s_side > 0 else -1),
                                  "quote_ts": round(now), "life_min": life_min,
                                  "gen": 2 if (fit or both_sides or move_sd) else 1})
                    n_ok += 1
                    if not both_sides:
                        break  # v1: one side per market, YES preferred
                if n_ok == 0:
                    _rej("price_bounds")
    cands.sort(key=lambda c: -c["oi"])
    return cands if both_sides else cands[:max_quotes]


def save_signals(signals: list[Signal], out_dir: Path) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / "kalshi_scan_latest.json"
    path.write_text(json.dumps([asdict(s) for s in signals], indent=1))
    logp = out_dir / "kalshi_signals_log.jsonl"
    with logp.open("a") as f:
        for s in signals:
            f.write(json.dumps(asdict(s)) + "\n")
    return path


def render(signals: list[Signal], fwd: float, sigma: float) -> str:
    lines = [f"kalshi oil scan  (fwd {fwd:.2f}, sigma {sigma:.0%})", "-" * 78]
    if not signals:
        lines.append("no signals above the edge threshold - which is the usual, honest answer")
    clean = [s for s in signals if not s.flags]
    flagged = [s for s in signals if s.flags]
    for s in clean:
        tag = "" if s.tier == "main" else f" [{s.tier}]"
        lines.append(f"{s.ticker:>28} {s.side:>3} @{s.price:.2f}+{s.fee:.2f} fee  "
                     f"model {s.model_p:.2f}  edge {s.edge:+.2f}  {s.t_hours:7.1f}h  "
                     f"oi {s.oi:,.0f}{tag}")
    if flagged:
        lines.append(f"-- {len(flagged)} flagged (not tradable) --")
        for s in flagged[:10]:
            lines.append(f"{s.ticker:>28} {s.side:>3} edge {s.edge:+.2f}  [{s.flags}]")
    return "\n".join(lines)


# ---------------------------------------------------------------- scoring (pmx style)

def fetch_result(ticker: str, base: str = PROD_BASE) -> str | None:
    r = requests.get(f"{base}/markets/{ticker}", headers=UA, timeout=30)
    if r.status_code != 200:
        return None
    return (r.json().get("market") or {}).get("result") or None


def score(log_path: Path, base: str = PROD_BASE, *, cache_path: Path | None = None,
          summary_path: Path | None = None, now: float | None = None,
          max_fetch: int | None = None) -> str:
    """Grade every logged signal whose market has settled: realized P&L per contract,
    and Brier of the model vs Kalshi's own mid. Distinct close times = honest N.

    cache_path remembers settled results, so the hosted bot can grade every cycle and
    only ask the exchange about markets that have closed since last time. summary_path
    gets the scoreboard as JSON for the dashboard, split by tier and - for the maker's
    paper fills - by generation, so the v2 maker is judged on its own record."""
    if not log_path.exists():
        return "no signals logged yet - run kalshi-scan first"
    now = now or time.time()
    rows = [json.loads(l) for l in log_path.read_text().splitlines() if l.strip()]
    results: dict[str, str | None] = {}
    if cache_path and cache_path.exists():
        try:
            results.update(json.loads(cache_path.read_text()))
        except Exception:
            pass
    graded, pnl_sum, brier_model, brier_kalshi, events = 0, 0.0, [], [], set()
    fetched = 0
    by_tier: dict[str, list[float]] = {}
    ev_tier: dict[str, set] = {}
    for r_ in rows:
        t = r_["ticker"]
        if t not in results:
            try:   # not closed yet -> cannot have a result; do not spend a request on it
                closed = datetime.fromisoformat(
                    r_["close_time"].replace("Z", "+00:00")).timestamp() <= now
            except (KeyError, ValueError):
                closed = True
            if not closed:
                continue
            if max_fetch is not None and fetched >= max_fetch:
                continue   # the backlog is worked off over the next few cycles
            fetched += 1
            res_new = fetch_result(t, base)
            if res_new in ("yes", "no"):
                results[t] = res_new
            time.sleep(0.15)
        res = results.get(t)
        if res not in ("yes", "no"):
            continue
        won = 1.0 if res == r_["side"] else 0.0
        pnl = won - r_["price"] - r_["fee"]
        pnl_sum += pnl
        graded += 1
        events.add(r_["close_time"])
        tier = r_.get("tier", "main")
        if tier == "maker_shadow":
            tier = "maker_v2" if r_.get("gen", 1) >= 2 else "maker_v1"
        elif r_.get("flags"):
            tier = "flagged"      # logged for grading, never traded
        by_tier.setdefault(tier, []).append(pnl)
        ev_tier.setdefault(tier, set()).add(r_["close_time"])
        # Brier on the YES outcome, model vs the market mid it traded against
        yes_won = 1.0 if res == "yes" else 0.0
        p_model_yes = r_["model_p"] if r_["side"] == "yes" else 1 - r_["model_p"]
        brier_model.append((p_model_yes - yes_won) ** 2)
        if r_["kalshi_mid"] >= 0:
            brier_kalshi.append((r_["kalshi_mid"] - yes_won) ** 2)
    if cache_path:
        cache_path.write_text(json.dumps(results))
    if not graded:
        return "no logged signals have settled yet"
    bm = sum(brier_model) / len(brier_model)
    bk = sum(brier_kalshi) / len(brier_kalshi) if brier_kalshi else float("nan")
    verdict = "model beats Kalshi's price" if bm < bk else "Kalshi's price beats the model"
    if summary_path:
        summary_path.write_text(json.dumps({
            "ts": datetime.fromtimestamp(now, tz=timezone.utc).isoformat(timespec="seconds"),
            "graded": graded, "events": len(events),
            "pnl_per_contract": round(pnl_sum / graded, 4),
            "brier_model": round(bm, 4), "brier_market": None if bk != bk else round(bk, 4),
            "tiers": {t: {"n": len(v), "events": len(ev_tier[t]),
                          "mean": round(sum(v) / len(v), 4), "sum": round(sum(v), 2),
                          "wins": sum(1 for x in v if x > 0)}
                      for t, v in sorted(by_tier.items())}}, indent=1))
    tier_lines = "".join(
        f"  {t:>8}: {sum(v)/len(v):+.3f}/contract over {len(v)} signals "
        f"({len(ev_tier[t])} events)\n"
        for t, v in sorted(by_tier.items()))
    return (f"{graded} signals settled across {len(events)} distinct events\n"
            f"realized P&L: {pnl_sum / graded:+.3f} per contract (sum {pnl_sum:+.2f})\n"
            f"by tier (probe = calibration spend, graded separately on purpose):\n{tier_lines}"
            f"Brier: model {bm:.3f} vs Kalshi mid {bk:.3f} -> {verdict}\n"
            f"(distinct events is the honest sample size; dozens are needed before this means anything)")
