---
tags: [oilx, research, honesty]
---
# Evaluation and Honesty Checks

The pmx trader study found "93 skilled wallets" that evaporated under a both-tails check.
Same discipline here, before anyone gets excited about a Sharpe.

## Walk-forward weights (no hindsight in the mix)
Signal weights refit each January from each signal's **standalone gross Sharpe over the
trailing 5 years**, clipped at zero (a loser is floored at 10% weight, never sign-flipped
— flipping signs on losers is the classic overfit), normalized. Equal weights before the
first refit. The combined book therefore never uses information about which signal
"would have" worked.

## Results (net of costs, 2007-01 → 2026-12; roll-inclusive returns since 2026-12-08)

| period | ann ret | ann vol | Sharpe | NW-t | max DD |
|---|---|---|---|---|---|
| full | +2.9% | 7.0% | **0.42 ± 0.22** | 1.87 | −20.7% |
| 2007–2016 | +0.7% | 6.8% | **0.10** | 0.32 | −20.7% |
| 2017–2021 | +5.1% | 6.9% | 0.74 | 1.61 | −10.4% |
| 2022–now | +5.3% | 7.4% | 0.72 | 1.57 | −10.2% |

Holding rolled crude over the same window: Sharpe 0.00 (+0.2%/yr). Standalone (gross):
crack 0.51, cot 0.24, mom 0.22, inv_surprise 0.15, inv_level **0.01** (kept at floor
weight; see [[Signals]]).

**What changed on 2026-12-08, and why the old table was wrong.** Until then the book
traded the raw front-month continuation (Yahoo `CL=F`): Sharpe 0.31, max DD −15.4%,
buy-and-hold −0.09. That series is not a return anyone can earn. It ignores the roll
(a long holder pays the gap between contracts every month in contango), and on
2020-04-20 it shows −306% because the expiring contract settled negative - the short
book "made" 21% of NAV in a day. The instrument is now USO's total return minus T-bills
(a fund that really holds and rolls), with the negative print masked. The Sharpe went
UP, which was not the expected direction: the freak day added more variance than
return, and 2022–now flips from −0.15 to +0.72 once the roll yield of a backwardated
curve is counted. The drawdown got worse. Both are in the table.

Stress: every signal delayed one extra full day → 0.35. Only the crack signal reads
futures closes an hour after USO's close; lagging it alone a day → 0.42 (no peek).

## The luck yardstick
A circular block bootstrap (500 draws, 10-day blocks) scrambles the instrument's returns
against the *real* position series: same positions, same costs, no alignment. Null Sharpe:
−0.06 ± 0.23. The realized 0.42 beats **~98%** of luck draws: a z of about 2, still not 3.

## The strategy bench
`oilx bench` grades every traded signal and five published long-horizon strategies
standalone, in two halves of history. Promotion rule, fixed before looking: positive in
both halves AND the combined book no worse with it. As of 2026-12: carry −0.30 / −0.38,
value +0.04 / −0.36, trend 1/3/12 +0.38 / +0.23 (book 0.39 vs 0.42), 50/200 cross
+0.27 / +0.06, 55-day breakout +0.40 / +0.15. None promoted. See the build log.

## Both tails
- **Inverted book:** −0.56 Sharpe. If the inverse of a strategy doesn't lose, the
  strategy was noise; this one loses properly.
- **The bad stretch is reported:** 2022–now is negative. The honest reading: trend
  whipsawed in 2024–25, cot fought the one-way 2026 war rally ([[The 2026 Oil Shock]]),
  and the kill switch (correctly) took the book out during the worst of it. Nothing was
  re-tuned to fix this stretch — a rule, because any 19-year backtest can be made
  beautiful by tuning on its last 4 years.

## What would upgrade the evidence
1. More independent events: the inventory signal has ~1,000 weekly releases, but regimes
   are few; a decade of paper trading beats another backtest.
2. Intraday release-day data, to separate the 10:30am jump (not capturable) from the
   multi-day drift (the actual claim).
3. A real futures curve, to replace the inventory proxy with measured carry.

Related: [[Risk Layer]], [[Oilx Build Log]]
