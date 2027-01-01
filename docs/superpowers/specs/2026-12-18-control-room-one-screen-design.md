# Control room, one-screen redesign

Approved by Aria on 2026-12-18.

## Why
The control room read as noisy: a three-line headline, six numbers, a checks list and a
timeline all competed at the top, the practice balance and the resting bids were each shown
twice, nearly every chart carried a paragraph, and there were five tabs. Aria wants to open
the page and read a few simple numbers.

## Goals
- One screen answers: is it running, how is the money, what is oil doing.
- Four large numbers above everything else: practice account, paper book, WTI, signal.
- Each number has one small line of context. Colour means up or down and nothing else.
- A plain warning line appears only when something is wrong.
- Everything that was on the old page still exists, one click away, collapsed.
- Clean Swiss-style layout (his references: Linear, Stripe, Swiss editorial), with motion and
  one thing to play with.

## Non-goals
- No change to what the bot computes or publishes. `state.json` stays as it is.
- No new data sources.

## Anti-goals
- Explanatory paragraphs under charts. A caption is one line at most.
- Decoration that does not carry information.
- Motion that runs on its own after the page has loaded.

## Approaches considered
1. Trim the existing five tabs. Quickest, but keeps the structure that makes the page busy.
2. One glance screen plus a Details page of collapsed sections. Chosen: it puts the four
   numbers alone at the top and still loses nothing.
3. Rebuild on another framework. No benefit; the Vite + React + Tailwind single-file build
   already works from `oilx serve`, GitHub Pages and offline.

## Design
Two views, routed on the hash: `#today` (default) and `#details`. Old links
(`#overview`, `#market-making`, `#long-term`, `#stocks`, `#log`) still land somewhere sensible.

Today, top to bottom:
1. Header: wordmark, Today / Details, status ("Running, last cycle 12m ago"), theme switch.
2. Warning line, only when the bot is stopped, cut off, blind or behind schedule.
3. Four numbers in a row (two by two on a phone).
4. Holding now: one sentence; opens to a short list of positions and resting bids.
5. WTI price chart with a 3M / 6M / 1Y switch.
6. The signal scale: a balance beam. Each of the five signals hangs from the beam at its
   reading (bearish left, bullish right) with a size set by its weight, so the tilt is the
   combined lean. It swings with real pendulum physics. Dragging a weight shows what the lean
   would be if that signal read differently; Reset puts it back.

Details: an index of collapsed rows, grouped as Market making, Long-term record, Oil stocks
and The bot. Each row shows its name and one summary figure and opens in place.

## Calls made by the builder
- Typeface: Geist Variable for everything, tabular figures.
- Motion library: `motion` for the opening and closing of rows. The scale's physics is our own
  small integrator, kept in a pure module with a test.
- The signal tile shows the number (+0.08) large with the words ("No real lean") under it.
- With reduced motion set, nothing animates; the scale is drawn at rest and still drags.

## Addendum, 2026-12-30: the Lab
Aria asked for more interactive pieces in the spirit of the scale, with more risk taken.
A third view (`#lab`) was added so Today stays four numbers. It holds a market-making game,
a pricing curve with two draggable inputs, a position-sizing dial, and a tray of settled
trades as physical discs.
Each has a pure, tested module. The one filled container on the site (`.stage`) marks
something playable.


## Addendum, 2026-12-31: two real games
Aria found the first market-making game "almost for show" and asked for a proper one in the
style of the interview games on Tradermath. "Make the market" is now that card game: hidden
cards, a sum to quote, turns as maker and as taker against three traders who know different
amounts, settlement, and a P&L sum to do yourself. "Call the odds" is a forecasting game on
real WTI history graded by Brier score. The earlier real-time game stays as "Keep the quotes
fresh", now scored against a rival bot on the same market.
