"""A simulated book on real prices: the bot's own paper account.

The demo exchange proves the order plumbing, but its books are nearly empty, so what
fills there says nothing about the strategy. This is the other half: a paper account
that "trades" against the PRODUCTION book, cycle by cycle, with cash, positions and a
marked-to-market equity curve. No order is ever sent anywhere.

Each cycle, in order:
1. Fills. A resting paper bid counts as filled only if the real best ask on that side
   has come down to or through it since it was posted, and only while the quote was
   still alive (the same conservative rule as kalshi.shadow_fills). Makers pay no fee.
2. Takes. A clean taker signal from the scan is bought at the displayed ask plus the
   taker fee - small size, as the demo trader would.
3. Settlement. A held contract whose market has closed pays $1 or $0 once the exchange
   reports the result.
4. Marks. Everything still open is valued at the current mid.
5. Quotes. Fresh bids are chosen from the scan's candidates against the paper book's
   OWN inventory (kalshi.select_quotes), so its limits bind on what it actually holds.

Honest limits: fills are judged at cycle boundaries (a fill and a recovery inside one
cycle are both missed), queue position is ignored, and size is small enough that
moving the market is not a concern. It is a scoreboard, not a claim.
"""
from __future__ import annotations

import csv
import json
import time
from datetime import datetime, timezone
from pathlib import Path

from . import kalshi

STATE, TRADES, EQUITY = "paper_book.json", "paper_trades.jsonl", "paper_equity.csv"


def _iso(now: float) -> str:
    return datetime.fromtimestamp(now, tz=timezone.utc).isoformat(timespec="seconds")


def _closed(close_time: str, now: float) -> bool:
    try:
        return datetime.fromisoformat(close_time.replace("Z", "+00:00")).timestamp() <= now
    except (AttributeError, ValueError):
        return False


def load(out_dir: Path, start_cash: float = 1000.0) -> dict:
    p = out_dir / STATE
    if p.exists():
        try:
            return json.loads(p.read_text())
        except Exception:
            pass
    return {"start": start_cash, "cash": start_cash, "realized": 0.0, "positions": [],
            "resting": [], "fills": 0, "settled": 0, "since": None}


def step(out_dir: Path, cands: list[dict], signals: list[dict], markets: list[dict], *,
         now: float | None = None, paper: dict | None = None, maker: dict | None = None,
         results_fn=None, blackout: str | None = None) -> dict:
    """Advance the paper book one cycle and write its files. Returns the new state."""
    now = now or time.time()
    paper, maker = paper or {}, maker or {}
    size = int(paper.get("contracts_per_order", maker.get("contracts_per_order", 5)))
    probe_size = int(paper.get("probe_contracts", 2))
    max_open = int(paper.get("max_open_contracts", 100))
    out_dir.mkdir(parents=True, exist_ok=True)
    bk = load(out_dir, float(paper.get("start_cash", 1000.0)))
    bk["since"] = bk.get("since") or _iso(now)
    by = {m.get("ticker"): m for m in markets}
    trades: list[dict] = []

    def held(ticker, side):
        return next((p for p in bk["positions"] if p["ticker"] == ticker and p["side"] == side), None)

    def buy(kind, ticker, side, count, price, fee, meta):
        cost = count * (price + fee)
        if count <= 0 or cost > bk["cash"] + 1e-9:
            return False
        if sum(p["count"] for p in bk["positions"]) + count > max_open:
            return False
        bk["cash"] = round(bk["cash"] - cost, 4)
        p = held(ticker, side)
        if p:
            p["cost"] = round((p["cost"] * p["count"] + cost) / (p["count"] + count), 4)
            p["count"] += count
        else:
            bk["positions"].append({"ticker": ticker, "side": side, "count": count,
                                    "cost": round(price + fee, 4), "mark": price,
                                    "close_time": meta.get("close_time", ""),
                                    "underlying": meta.get("underlying", "WTI"),
                                    "dir": meta.get("dir"), "opened": _iso(now), "how": kind})
        bk["fills"] = bk.get("fills", 0) + 1
        trades.append({"ts": _iso(now), "kind": kind, "ticker": ticker, "side": side,
                       "count": count, "price": price, "fee": fee,
                       "fair": meta.get("fair"), "age_min": meta.get("age_min")})
        return True

    # 1. fills on last cycle's resting bids
    for f in kalshi.shadow_fills(bk.get("resting", []), markets, _iso(now), now=now):
        q = next((r for r in bk["resting"] if r["ticker"] == f["ticker"] and r["side"] == f["side"]), {})
        buy("maker fill", f["ticker"], f["side"], int(q.get("count", size)), f["price"], 0.0,
            {**q, "fair": f["model_p"], "age_min": f.get("age_min")})

    # 2. clean taker signals, small size, at the displayed ask plus the fee
    if paper.get("take_signals", True):
        for s in signals:
            if s.get("flags") or s["ticker"] in {p["ticker"] for p in bk["positions"]}:
                continue
            n = size if s.get("tier", "main") == "main" else probe_size
            buy("taker" if s.get("tier", "main") == "main" else "test buy", s["ticker"], s["side"],
                n, s["price"], s.get("fee", 0.0),
                {"close_time": s.get("close_time", ""), "underlying": s.get("underlying", "WTI"),
                 "fair": s.get("model_p"),
                 "dir": int(kalshi.position_direction(s["ticker"], 1 if s["side"] == "yes" else -1))})

    # 3. settlement, 4. marks
    keep = []
    for p in bk["positions"]:
        res = None
        if _closed(p.get("close_time", ""), now) and results_fn is not None:
            try:
                res = results_fn(p["ticker"])
            except Exception:
                res = None
        if res in ("yes", "no"):
            pay = p["count"] * (1.0 if res == p["side"] else 0.0)
            pnl = round(pay - p["count"] * p["cost"], 4)
            bk["cash"] = round(bk["cash"] + pay, 4)
            bk["realized"] = round(bk.get("realized", 0.0) + pnl, 4)
            bk["settled"] = bk.get("settled", 0) + 1
            trades.append({"ts": _iso(now), "kind": "settled", "ticker": p["ticker"],
                           "side": p["side"], "count": p["count"], "price": 1.0 if res == p["side"] else 0.0,
                           "fee": 0.0, "pnl": pnl})
            continue
        m = by.get(p["ticker"])
        if m is not None:
            yb, ya = float(m.get("yes_bid", 0) or 0), float(m.get("yes_ask", 1) or 1)
            if yb > 0 and ya < 1:
                mid = (yb + ya) / 2
                p["mark"] = round(mid if p["side"] == "yes" else 1 - mid, 4)
        keep.append(p)
    bk["positions"] = keep

    # 5. fresh bids against the paper book's own inventory
    inv = kalshi.net_inventory([{"ticker": p["ticker"],
                                 "position": p["count"] if p["side"] == "yes" else -p["count"]}
                                for p in bk["positions"]])
    room = max_open - sum(p["count"] for p in bk["positions"])
    quotes = [] if blackout else kalshi.select_quotes(
        cands, inv, held={p["ticker"] for p in bk["positions"]}, size=size,
        max_quotes=min(int(maker.get("max_resting_orders", 6)), max(room // max(size, 1), 0)),
        max_net=float(maker.get("max_net_contracts", 10)),
        skew=float(maker.get("inventory_skew", 0.002)),
        min_margin=float(maker.get("min_margin", 0.01)))
    bk["resting"] = [{**q, "count": size, "quote_ts": round(now)} for q in quotes]
    bk["inventory"] = inv
    bk["blackout"] = blackout

    value = sum(p["count"] * p.get("mark", p["cost"]) for p in bk["positions"])
    bk["equity"] = round(bk["cash"] + value, 2)
    bk["pnl"] = round(bk["equity"] - bk["start"], 2)
    bk["open_contracts"] = sum(p["count"] for p in bk["positions"])
    bk["ts"] = _iso(now)
    bk["cycles"] = bk.get("cycles", 0) + 1

    (out_dir / STATE).write_text(json.dumps(bk, indent=1))
    if trades:
        with (out_dir / TRADES).open("a") as f:
            for t in trades:
                f.write(json.dumps(t) + "\n")
    ep = out_dir / EQUITY
    new = not ep.exists()
    with ep.open("a", newline="") as f:
        w = csv.writer(f)
        if new:
            w.writerow(["ts", "equity", "cash", "open_contracts", "resting"])
        w.writerow([_iso(now), bk["equity"], round(bk["cash"], 2), bk["open_contracts"], len(bk["resting"])])
    bk["new_trades"] = trades
    return bk


def render(bk: dict) -> str:
    lines = [f"paper book: equity ${bk['equity']:,.2f} ({bk['pnl']:+.2f}), cash ${bk['cash']:,.2f}, "
             f"{bk['open_contracts']} contracts held, {len(bk['resting'])} bids resting"]
    for t in bk.get("new_trades", []):
        if t["kind"] == "settled":
            lines.append(f"  paper settled: {t['count']} {t['side']} {t['ticker']} paid "
                         f"${t['price']:.0f} each ({t['pnl']:+.2f})")
        else:
            lines.append(f"  paper {t['kind']}: bought {t['count']} {t['side']} {t['ticker']} @{t['price']:.2f}")
    return "\n".join(lines)
