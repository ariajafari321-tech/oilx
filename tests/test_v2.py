"""Tests for the 2026-12-08 changes: roll-inclusive returns, one shared live view, the
strategy bench, the maker's market-fitted fair value, inventory-aware quote selection,
expiring orders, the release blackout and cached grading."""
from __future__ import annotations

import dataclasses
import json
import math
from datetime import datetime, timezone

import numpy as np
import pandas as pd
import pytest

from oilx import backtest, kalshi, panel as panel_mod, signals
from oilx.kalshi_demo import DemoClient
from tests.test_oilx import make_cfg, _synthetic_world

NOW = 1792060000.0  # 2026-10-15 ~10:26 ET
CLOSE = "2026-10-20T18:30:00Z"
T_YEARS = (pd.Timestamp(CLOSE).timestamp() - NOW) / kalshi.YEAR_SEC


# ---------------------------------------------------------------- the tradable instrument

def _raw_files(tmp_path, n=900, contango=0.0004):
    """A world where the front price goes nowhere but the rolled position bleeds
    `contango` a day - the roll cost a front-month price series cannot see."""
    idx = pd.bdate_range("2015-01-01", periods=n)
    rng = np.random.default_rng(2)
    r = rng.normal(0, 0.015, n)
    cl = 60 * np.exp(np.cumsum(r - r.mean()))
    uso = 40 * np.exp(np.cumsum(r - r.mean() - contango))
    cl[400] = -37.63                       # the April 2020 print
    def w(name, col, v, dates=idx):
        pd.DataFrame({"date": dates, col: v}).to_csv(tmp_path / name, index=False)
    w("cl_front_daily.csv", "cl_close", cl)
    w("uso_adj_daily.csv", "uso_adjclose", uso)
    w("rbob_front_daily.csv", "rbob_close_usd_gal", np.full(n, 2.0))
    w("heatoil_front_daily.csv", "ho_close_usd_gal", np.full(n, 2.5))
    w("irx_daily.csv", "tbill13w_yield_pct", np.zeros(n))
    w("ovx_daily.csv", "ovx", np.full(n, 40.0))
    pd.DataFrame({"timestamp": idx, "value": cl}).to_csv(tmp_path / "wti_spot_daily.csv", index=False)
    pd.DataFrame({"timestamp": idx, "value": cl + 3}).to_csv(tmp_path / "brent_spot_daily.csv", index=False)
    weeks = pd.date_range("2014-01-03", periods=260, freq="W-FRI")
    w("eia_crude_stocks_weekly.csv", "crude_stocks_kbbl", 400000 + rng.normal(0, 3000, 260).cumsum(), weeks)
    tue = pd.date_range("2014-01-07", periods=260, freq="W-TUE")
    pd.DataFrame({"date": tue, "code": "067651", "noncomm_long": 300000.0, "noncomm_short": 100000.0,
                  "comm_long": 5e5, "comm_short": 6e5, "oi": 2e6}).to_csv(
        tmp_path / "cftc_cot_wti_weekly.csv", index=False)
    return idx


def test_tradable_return_includes_the_roll_and_survives_a_negative_price(tmp_path):
    _raw_files(tmp_path)
    cfg = make_cfg(tmp_path, start="2015-01-01", backtest_start="2016-01-04")
    p = panel_mod.build(cfg)
    # the negative print is masked, so no return is ever computed through it
    assert p["ret"].abs().max() < 0.2 and p["ret_front"].abs().max() < 0.2
    assert (p["cl"].dropna() > 0).all() and (p["cl_raw"] < 0).any()
    # the rolled position bleeds ~10%/yr that the front price never shows: the tradable
    # series carries it, day by day
    assert (p["ret"] - p["ret_front"]).mean() * 252 == pytest.approx(-0.0004 * 252, abs=0.02)
    # and the measured roll yield is that same bleed, annualized
    assert p["roll_yield"].dropna().mean() == pytest.approx(-0.0004 * 252, abs=0.02)
    # the raw continuation is still there on request
    p_front = panel_mod.build(dataclasses.replace(cfg, tradable="cl_front"))
    assert p_front["ret"].equals(p_front["ret_front"])


# ---------------------------------------------------------------- one live view, and the bench

def test_current_view_is_the_last_row_of_the_backtest(tmp_path):
    cfg = make_cfg(tmp_path, active=["crack", "cot"], backtest_start="2011-01-03")
    pnl = _synthetic_world()
    v = backtest.current_view(pnl, cfg)
    res = backtest.run(pnl, cfg)
    last = res.daily.iloc[-1]
    assert v["asof"] == str(res.daily.index[-1].date())
    assert v["target_pos"] == pytest.approx(last["position"], abs=1e-3)
    assert v["score"] == pytest.approx(last["score"], abs=1e-3)
    assert sum(v["weights"].values()) == pytest.approx(1.0, abs=0.01)
    # contributions are score x weight, signal by signal
    for k in v["signals"]:
        assert v["contrib"][k] == pytest.approx(v["signals"][k] * v["weights"][k], abs=2e-3)


def _bench_world():
    pnl = _synthetic_world()
    n = len(pnl)
    pnl["roll_yield"] = np.random.default_rng(4).normal(0, 0.2, n)      # carry: pure noise
    pnl["value_gap"] = np.random.default_rng(5).normal(0, 0.3, n).cumsum() / 20
    return pnl


def test_bench_grades_every_candidate_by_the_promotion_rule(tmp_path):
    cfg = make_cfg(tmp_path, active=["crack"], backtest_start="2011-01-03")
    b = backtest.bench(_bench_world(), cfg)
    names = {r["name"]: r for r in b["rows"]}
    assert set(signals.CANDIDATES) <= set(names) and names["crack"]["status"] == "trading"
    for c in signals.CANDIDATES:
        assert names[c]["status"] in ("benched", "passes") and names[c]["why"]
        # the promotion rule is exactly: both halves positive AND the book no worse
        ok = (names[c]["first_half"] > 0 and names[c]["second_half"] > 0
              and names[c]["book_with"] >= b["book_sharpe"])
        assert (names[c]["status"] == "passes") == ok


def test_a_promoted_candidate_trades_like_any_signal(tmp_path):
    cfg = make_cfg(tmp_path, active=["crack", "trend_1_3_12"], backtest_start="2011-01-03")
    s = signals.compute_all(_bench_world(), cfg)
    assert list(s.columns) == ["crack", "trend_1_3_12"] and s.abs().max().max() <= 1.0 + 1e-9


# ---------------------------------------------------------------- the market's own curve

def strip_from(fwd, vol, ks, *, skew=0.0, spread=0.02, oi=900.0, close=CLOSE, series="KXWTI"):
    out = []
    for k in ks:
        p = kalshi.digital_above(fwd, k, vol * (1 + skew * math.log(k / fwd)), T_YEARS)
        out.append({"ticker": f"{series}-26OCT2014-T{k:.2f}", "strike_type": "greater",
                    "floor_strike": k, "yes_bid": round(p - spread / 2, 4),
                    "yes_ask": round(p + spread / 2, 4), "open_interest": oi,
                    "close_time": close})
    return out


def test_fit_recovers_the_strips_own_forward_and_vol():
    strip = strip_from(94.0, 0.62, np.arange(88, 101, 1.0))
    f = kalshi.fit_strip(strip, T_YEARS)
    assert f is not None and f.kind == "thresholds" and f.rmse < 0.005
    assert f.sigma == pytest.approx(0.62, rel=0.05)      # NOT whatever OVX says
    assert f.fwd == pytest.approx(94.0, abs=0.35)        # the 50c strike (just under the forward)
    for m in strip:
        if f.covers(m):
            assert f.fair_yes(m) == pytest.approx((m["yes_bid"] + m["yes_ask"]) / 2, abs=0.012)


def test_fit_follows_a_skew_the_flat_model_cannot():
    strip = strip_from(94.0, 0.6, np.arange(86, 103, 1.0), skew=-3.0)
    f = kalshi.fit_strip(strip, T_YEARS)
    flat_err = fit_err = 0.0
    for m in strip:
        if not f.covers(m):
            continue
        mid = (m["yes_bid"] + m["yes_ask"]) / 2
        fit_err = max(fit_err, abs(f.fair_yes(m) - mid))
        flat_err = max(flat_err, abs(kalshi.digital_above(f.fwd, m["floor_strike"], 0.6, T_YEARS) - mid))
    assert fit_err < 0.015 < flat_err


def test_fit_refuses_thin_or_flat_strips():
    assert kalshi.fit_strip(strip_from(94.0, 0.6, [93.0, 94.0, 95.0]), T_YEARS) is None   # 3 strikes
    flat = strip_from(94.0, 0.6, np.arange(93.5, 94.6, 0.25))                              # no spread of prices
    assert kalshi.fit_strip(flat, T_YEARS) is None
    wide = strip_from(94.0, 0.6, np.arange(88, 101, 1.0), spread=0.3)                       # unquoted
    assert kalshi.fit_strip(wide, T_YEARS) is None


def test_fit_prices_range_only_strips():
    sd = 0.6 * math.sqrt(T_YEARS)
    bk = []
    for lo in np.arange(88.0, 100.0, 1.0):
        p = kalshi.norm_cdf(math.log(94.0 / lo) / sd) - kalshi.norm_cdf(math.log(94.0 / (lo + 1)) / sd)
        bk.append({"ticker": f"KXWTIW-26OCT2014-B{lo + 0.5:.2f}", "strike_type": "between",
                   "floor_strike": lo, "cap_strike": lo + 1, "yes_bid": round(p - 0.01, 4),
                   "yes_ask": round(p + 0.01, 4), "open_interest": 900.0, "close_time": CLOSE})
    f = kalshi.fit_strip(bk, T_YEARS)
    assert f is not None and f.kind == "ranges"
    assert f.sigma == pytest.approx(0.6, rel=0.1) and f.fwd == pytest.approx(94.0, abs=0.3)
    assert f.fair_yes(bk[5]) == pytest.approx((bk[5]["yes_bid"] + bk[5]["yes_ask"]) / 2, abs=0.01)


# ---------------------------------------------------------------- maker v2

V2 = dict(now=NOW, min_oi=300, anchor=True, fit=True, both_sides=True, move_sd=1.0, life_min=25)


def test_v2_quotes_around_the_market_not_the_model():
    """The strip trades at 62 vol; the caller's index vol says 40. v1 prices off 40 and
    so disagrees with every strike; v2 reads the strip and takes no such view."""
    strip = strip_from(94.0, 0.62, np.arange(88, 101, 1.0))
    c = kalshi.maker_quotes({"KXWTI": strip}, 94.0, 0.40, **V2)
    assert c and all(q["fair_src"] == "strip" and q["gen"] == 2 for q in c)
    for q in c:
        mid_side = q["mid"] if q["side"] == "yes" else 1 - q["mid"]
        assert q["fair"] == pytest.approx(mid_side, abs=0.012)
        assert q["price"] <= q["fair"] - q["margin"] + 1e-9 and q["price"] < q["book_ask"]
    # both sides of the same market are candidates, with opposite directions
    by = {}
    for q in c:
        by.setdefault(q["ticker"], {})[q["side"]] = q["dir"]
    both = [d for d in by.values() if len(d) == 2]
    assert both and all(d["yes"] == 1 and d["no"] == -1 for d in both)


def test_v2_margin_grows_with_how_fast_fair_can_move():
    near = strip_from(94.0, 0.6, np.arange(88, 101, 1.0))                  # 5 days out
    far_close = "2026-11-25T18:30:00Z"
    t_far = (pd.Timestamp(far_close).timestamp() - NOW) / kalshi.YEAR_SEC
    far = []
    for k in np.arange(80, 109, 2.0):
        p = kalshi.digital_above(94.0, k, 0.6, t_far)
        far.append({"ticker": f"KXWTIMONTHLY-26NOV25-T{k:.2f}", "strike_type": "greater",
                    "floor_strike": k, "yes_bid": round(p - 0.01, 4), "yes_ask": round(p + 0.01, 4),
                    "open_interest": 900.0, "close_time": far_close})
    cn = kalshi.maker_quotes({"KXWTI": near}, 94.0, 0.6, **V2)
    cf = kalshi.maker_quotes({"KXWTIMONTHLY": far}, 94.0, 0.6, **V2)
    atm = lambda cs: max(cs, key=lambda q: abs(q["sens"]))
    assert atm(cn)["margin"] > atm(cf)["margin"] >= 0.02
    # and the formula is what the docstring says
    q = atm(cn)
    assert q["margin"] == pytest.approx(
        max(0.02, abs(q["sens"]) * q["sigma"] * math.sqrt(25 * 60 / kalshi.YEAR_SEC)), abs=2e-4)
    # move_sd = 0 turns the scaling off
    flat = kalshi.maker_quotes({"KXWTI": near}, 94.0, 0.6, **{**V2, "move_sd": 0.0})
    assert {q["margin"] for q in flat} == {0.02}


def test_v2_wings_are_left_alone():
    strip = strip_from(94.0, 0.6, np.arange(86, 103, 1.0))
    c = kalshi.maker_quotes({"KXWTI": strip}, 94.0, 0.6, fair_band=(0.15, 0.85), **V2)
    assert c and all(0.15 <= q["fair"] <= 0.85 for q in c)


def test_v2_falls_back_to_the_model_when_a_strip_has_no_fit():
    thin = strip_from(94.0, 0.6, [93.0, 94.0, 95.0])
    c = kalshi.maker_quotes({"KXWTI": thin}, 94.0, 0.6, model_margin_extra=0.02, **V2)
    assert c and all(q["fair_src"] == "model" and q["margin"] >= 0.04 for q in c)


def cand(ticker, side, d, *, price=0.40, fair=0.43, bid=0.40, ask=0.44, oi=900.0, u="WTI",
         strip="KXWTI A", margin=0.02):
    return {"ticker": ticker, "side": side, "price": price, "fair": fair, "book_bid": bid,
            "book_ask": ask, "oi": oi, "underlying": u, "strip": strip, "dir": d,
            "margin": margin, "max_depth": 0.06, "close_time": "x"}


def test_selection_takes_one_bullish_and_one_bearish_per_strip():
    cs = [cand(f"A-T{k}", "yes", 1, oi=1000 - k) for k in range(5)] \
        + [cand("A-T9", "no", -1)] + [cand("B-T1", "yes", 1, strip="KXWTIW B")]
    q = kalshi.select_quotes(cs, {}, size=5, max_quotes=6, max_net=10)
    assert sorted((x["strip"], x["dir"]) for x in q) == [("KXWTI A", -1), ("KXWTI A", 1), ("KXWTIW B", 1)]


def test_selection_respects_the_inventory_limit():
    cs = [cand(f"A-T{k}", "yes", 1, strip=f"S{k}") for k in range(4)] \
        + [cand(f"B-T{k}", "no", -1, strip=f"S{k}") for k in range(4)]
    rej = {}
    q = kalshi.select_quotes(cs, {"WTI": 0}, size=5, max_net=10, reject_counts=rej)
    assert sum(1 for x in q if x["dir"] == 1) == 2 and sum(1 for x in q if x["dir"] == -1) == 2
    # already long 10: no more bullish bids at all, bearish ones still rest
    q = kalshi.select_quotes(cs, {"WTI": 10}, size=5, max_net=10, reject_counts=rej)
    assert q and all(x["dir"] == -1 for x in q) and rej["inventory"] > 0
    # the limit is per underlying: Brent inventory does not block WTI
    q = kalshi.select_quotes(cs, {"BRENT": 10}, size=5, max_net=10)
    assert any(x["dir"] == 1 for x in q)


def test_selection_skews_prices_toward_getting_flat():
    cs = [cand("A-T1", "yes", 1, bid=0.38), cand("A-T2", "no", -1, bid=0.38)]
    flat = {x["ticker"]: x["price"] for x in kalshi.select_quotes(cs, {}, max_net=30, skew=0.002)}
    long5 = {x["ticker"]: x["price"] for x in kalshi.select_quotes(cs, {"WTI": 5}, max_net=30, skew=0.002)}
    assert flat == {"A-T1": 0.41, "A-T2": 0.41}
    assert long5["A-T1"] == 0.40 and long5["A-T2"] == 0.42     # buy less eagerly, sell more
    # however long, a bid never gets closer to fair than min_margin, and never crosses
    long50 = kalshi.select_quotes(cs, {"WTI": 50}, max_net=1e9, skew=0.002, min_margin=0.01)
    assert [x["price"] for x in long50 if x["dir"] == -1] == [0.42]
    assert all(x["price"] < x["book_ask"] for x in long50)


def test_selection_never_requotes_a_held_market():
    cs = [cand("A-T1", "yes", 1), cand("A-T2", "no", -1)]
    assert [x["ticker"] for x in kalshi.select_quotes(cs, {}, held={"A-T1"})] == ["A-T2"]


def test_net_inventory_counts_direction_not_contracts():
    pos = [{"ticker": "KXWTI-26DEC0714-T82.49", "position": 5},      # YES above: bullish
           {"ticker": "KXWTI-26DEC0714-T84.49", "position": -3},     # NO above: bearish
           {"ticker": "KXWTIW-26DEC1114-B83.50", "position": 5},     # a range: no direction
           {"ticker": "KXBRENTW-26DEC1117-T88.99", "position": -5}]
    assert kalshi.net_inventory(pos) == {"WTI": 2.0, "BRENT": -5.0}


# ---------------------------------------------------------------- expiry, staleness, blackout

def test_expiring_order_body():
    b = DemoClient.order_body("KXWTI-X", "no", 5, 0.40, post_only=True, expires_at=1800000000.7)
    assert b["expiration_time"] == 1800000000 and b["time_in_force"] == "good_till_canceled"
    assert "expiration_time" not in DemoClient.order_body("KXWTI-X", "yes", 5, 0.40)
    with pytest.raises(ValueError):
        DemoClient.order_body("KXWTI-X", "yes", 5, 0.40, tif="immediate_or_cancel", expires_at=1.8e9)


def test_an_expired_quote_cannot_be_paper_filled():
    q = {"ticker": "A", "side": "yes", "price": 0.40, "fair": 0.43, "quote_ts": NOW, "life_min": 25, "gen": 2}
    book = [{"ticker": "A", "yes_bid": 0.30, "yes_ask": 0.35}]        # the ask came through
    fresh = kalshi.shadow_fills([q], book, "ts", now=NOW + 20 * 60)
    assert len(fresh) == 1 and fresh[0]["age_min"] == 20.0 and fresh[0]["gen"] == 2
    assert kalshi.shadow_fills([q], book, "ts", now=NOW + 13 * 3600) == []   # the order was dead
    # quotes from before lifetimes existed are judged the old way
    old = {k: v for k, v in q.items() if k not in ("quote_ts", "life_min", "gen")}
    assert kalshi.shadow_fills([old], book, "ts", now=NOW + 13 * 3600)[0]["gen"] == 1


def test_release_blackout_window():
    ev = ["WED 10:30", "THU 11:00"]
    at = lambda s: datetime.fromisoformat(s).replace(tzinfo=timezone.utc)
    # 2026-12-09 is a Wednesday; New York is UTC-5 in December
    assert kalshi.event_blackout(ev, now=at("2026-12-09T15:25:00")) == "WED 10:30"
    assert kalshi.event_blackout(ev, now=at("2026-12-09T15:34:00")) == "WED 10:30"
    assert kalshi.event_blackout(ev, now=at("2026-12-09T15:15:00")) is None
    assert kalshi.event_blackout(ev, now=at("2026-12-09T15:40:00")) is None
    assert kalshi.event_blackout(ev, now=at("2026-12-08T15:30:00")) is None      # Tuesday
    # daylight time: 10:30 New York is 14:30 UTC in July
    assert kalshi.event_blackout(ev, now=at("2026-07-08T14:30:00")) == "WED 10:30"
    assert kalshi.event_blackout(["nonsense", ""], now=at("2026-12-09T15:30:00")) is None


# ---------------------------------------------------------------- grading

def test_score_caches_results_and_splits_maker_generations(tmp_path, monkeypatch):
    rows = [
        {"ticker": "A", "close_time": "2026-10-10T18:30:00Z", "side": "yes", "price": 0.40, "fee": 0.0,
         "model_p": 0.45, "kalshi_mid": 0.42, "tier": "maker_shadow"},
        {"ticker": "B", "close_time": "2026-10-11T18:30:00Z", "side": "no", "price": 0.30, "fee": 0.0,
         "model_p": 0.35, "kalshi_mid": 0.66, "tier": "maker_shadow", "gen": 2},
        {"ticker": "C", "close_time": "2099-01-01T00:00:00Z", "side": "yes", "price": 0.5, "fee": 0.02,
         "model_p": 0.6, "kalshi_mid": 0.5, "tier": "main"},
        {"ticker": "D", "close_time": "2026-10-11T18:30:00Z", "side": "yes", "price": 0.5, "fee": 0.02,
         "model_p": 0.6, "kalshi_mid": 0.5, "tier": "main", "flags": "wing"},
    ]
    logp = tmp_path / "log.jsonl"
    logp.write_text("\n".join(json.dumps(r) for r in rows))
    calls = []

    def fake(ticker, base=None):
        calls.append(ticker)
        return {"A": "yes", "B": "yes", "D": "no"}[ticker]

    monkeypatch.setattr(kalshi, "fetch_result", fake)
    monkeypatch.setattr(kalshi.time, "sleep", lambda s: None)
    kw = dict(cache_path=tmp_path / "res.json", summary_path=tmp_path / "score.json", now=NOW)
    kalshi.score(logp, **kw)
    assert sorted(calls) == ["A", "B", "D"]            # C has not closed: never asked about
    s = json.loads((tmp_path / "score.json").read_text())
    assert s["tiers"]["maker_v1"] == {"n": 1, "events": 1, "mean": 0.6, "sum": 0.6, "wins": 1}
    assert s["tiers"]["maker_v2"]["mean"] == -0.3 and s["tiers"]["flagged"]["n"] == 1
    calls.clear()
    kalshi.score(logp, **kw)
    assert calls == []                                  # second pass costs no requests


def test_flat_topped_range_strip_is_not_called_stale():
    """Four buckets tie for the highest price; the old read took the first of them,
    $1.50 from the true centre, and could flag the whole strip."""
    mids = [0.05, 0.07, 0.08, 0.09, 0.09, 0.09, 0.09, 0.08, 0.06, 0.05, 0.04]   # 76-77 ... 86-87
    bk = [{"ticker": f"KXWTIW-26OCT2014-B{76.5 + i:.2f}", "strike_type": "between",
           "floor_strike": 76.0 + i, "cap_strike": 77.0 + i, "yes_bid": round(p - 0.01, 2),
           "yes_ask": round(p + 0.01, 2), "open_interest": 900.0, "close_time": CLOSE}
          for i, p in enumerate(mids)]
    assert kalshi.implied_forward_from_ranges(bk)[0] == 79.5          # the ambiguous read
    assert abs(kalshi.fit_strip(bk, T_YEARS).fwd - 81.0) < 0.4        # the fit uses every bucket
    assert not kalshi._strip_is_stale(bk, 81.13, 0.415, T_YEARS, 0.1)
    assert kalshi._strip_is_stale(bk, 86.5, 0.415, T_YEARS, 0.1)      # a real mismatch still trips it
    c = kalshi.maker_quotes({"KXWTIW": bk}, 81.13, 0.415, **V2)
    assert c and all(q["fair_src"] == "strip" and 0.05 <= q["fair"] for q in c if q["side"] == "yes")
