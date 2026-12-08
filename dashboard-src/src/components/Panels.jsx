import React, { useState } from "react";
import { Panel } from "./Shell.jsx";
import { Spark } from "./Charts.jsx";
import { SIG_HINT, SIG_NAME, ago, cents, cents1, isoSec, market, settles, signed } from "../lib.js";

/* ---------- a diverging bar: bearish left of centre, bullish right ---------- */
function Diverge({ v, scale = 1, neutral }) {
  const w = Math.min(50, (Math.abs(v) / scale) * 50);
  return (
    <span className="relative block h-2 rounded-full bg-sunk">
      <span className="absolute left-1/2 top-[-3px] h-[calc(100%+6px)] w-px bg-faint/70" aria-hidden="true" />
      <span className={"absolute top-0 h-full " + (v >= 0 ? "left-1/2 rounded-r-full " : "right-1/2 rounded-l-full ") + (neutral ? "bg-data" : v >= 0 ? "bg-up" : "bg-down")} style={{ width: w + "%" }} />
    </span>
  );
}
const tone = (v, eps = 0.02) => (v > eps ? "text-up" : v < -eps ? "text-down" : "text-muted");

/* ---------- what the five signals say ---------- */
export function SignalCenter({ S, className }) {
  const s = S.signals;
  if (!s) return <Panel className={className} title="What the signals say about crude">
    <p className="note">{S.signal_error ? "The signals couldn't be computed: " + S.signal_error : "Signals appear after the first data refresh."}</p></Panel>;
  const sc = S.score ?? 0, tp = S.target_pos ?? 0, w = S.weights || {}, c = S.contrib || {};
  const lean = Math.abs(sc) < 0.1 ? "No real lean" : (Math.abs(sc) < 0.35 ? "Leaning " : "Clearly ") + (sc > 0 ? "bullish" : "bearish");
  const killed = S.kill_state != null && S.kill_state < 1;
  const maxPull = Math.max(0.05, ...Object.values(c).map(Math.abs));
  return (
    <Panel className={className} title="What the signals say about crude"
      aside={S.signal_asof && <span className="text-[13px] text-faint">data to {S.signal_asof}</span>}>
      <div role="img" aria-label={`Combined signal ${signed(sc)} on a scale from minus one, fully bearish, to plus one, fully bullish`}>
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-[22px] font-semibold" style={{ fontStretch: "82%" }}>{lean}</span>
          <span className={"fig text-[30px] leading-none " + tone(sc, 0.1)}>{signed(sc)}</span>
        </div>
        <div className="relative mt-3 h-2.5 rounded-full bg-sunk">
          <span className="absolute left-1/2 top-[-4px] h-[calc(100%+8px)] w-px bg-faint" />
          <span className={"absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-ground " + (sc > 0.1 ? "bg-up" : sc < -0.1 ? "bg-down" : "bg-ink")}
            style={{ left: 50 + Math.max(-1, Math.min(1, sc)) * 50 + "%" }} />
        </div>
        <div className="mt-1.5 flex justify-between text-[12.5px] text-faint"><span>bearish −1</span><span>+1 bullish</span></div>
      </div>
      <p className="note mt-3">
        {killed ? (S.kill_state === 0 ? "The drawdown switch has the book flat for now." : "Coming back from a drawdown stop at reduced size.")
          : Math.abs(tp) < 0.02 ? "Too weak to be worth a position."
          : <>Sized as <span className="font-medium text-ink">{tp > 0 ? "long" : "short"} {Math.abs(tp).toFixed(2)}×</span> the account, at {Math.round((S.inst_vol || 0) * 100)}% volatility.</>}
      </p>

      <table className="mt-5 w-full border-collapse text-[14px]">
        <caption className="sr-only">Each signal's reading, the weight it carries and what it adds to the combined view</caption>
        <thead><tr>
          <th scope="col" className="th">Signal</th>
          <th scope="col" className="th pl-3 !text-right">Reading</th>
          <th scope="col" className="th hidden pl-4 !text-right sm:table-cell">Weight</th>
          <th scope="col" className="th w-[30%] pl-4">Pull on the view</th>
        </tr></thead>
        <tbody>
          {Object.entries(s).map(([k, v]) => (
            <tr key={k} title={SIG_HINT[k]}>
              <td className="td pr-3">
                <div className="text-ink">{SIG_NAME[k] || k}</div>
                <div className="hidden text-[12.5px] text-faint xl:block">{SIG_HINT[k]}</div>
              </td>
              <td className={"td whitespace-nowrap pl-3 text-right font-medium " + tone(v)}>{signed(v)}</td>
              <td className="td hidden pl-4 text-right text-muted sm:table-cell">{w[k] != null ? Math.round(w[k] * 100) + "%" : "–"}</td>
              <td className="td pl-4"><Diverge v={c[k] ?? v} scale={c[k] != null ? maxPull : 1} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="note mt-3">Weights are reset once a year from how each signal did over the previous five, the same rule the backtest uses.</p>
    </Panel>
  );
}

/* ---------- quotes, fills, order book ---------- */
const Tag = ({ children, strong }) => (
  <span className={"inline-block whitespace-nowrap rounded px-1.5 py-px text-[12.5px] font-medium " + (strong ? "bg-data/15 text-data" : "bg-sunk text-muted")}>{children}</span>
);
const TH = ({ children, right, wide }) => <th scope="col" className={"th " + (right ? "pl-3 !text-right" : "pr-3") + (wide ? " hidden md:table-cell" : "")}>{children}</th>;

function Book({ S }) {
  const sv = S.strip;
  if (!sv?.rows?.length) return <p className="note">The book appears after the next cycle reads a full strip of WTI markets.</p>;
  const mine = {};
  for (const q of [...(S.maker_quotes || []), ...(S.resting || [])]) { const m = /-T([\d.]+)$/.exec(q.ticker || ""); if (m && /^KXWTI-/.test(q.ticker)) mine[Number(m[1]).toFixed(2)] = q; }
  const rows = sv.rows.filter((r) => Math.abs(r.z) <= 1.6 && (r.bid > 0 || r.ask < 1)).slice().reverse();
  const maxOi = Math.max(1, ...rows.map((r) => r.oi));
  return (
    <div className="max-h-[520px] overflow-auto">
      <table className="w-full border-collapse text-[14px]">
        <caption className="sr-only">Kalshi WTI order book near the current price, with the smoothed curve's value for each strike</caption>
        <thead className="sticky top-0 bg-ground"><tr><TH>WTI above</TH><TH right>Bid</TH><TH right>Ask</TH><TH right>Curve</TH><TH right wide>Off the curve</TH><TH right wide>Open interest</TH><TH right>Our quote</TH></tr></thead>
        <tbody>
          {rows.map((r) => {
            const mid = (r.bid + r.ask) / 2, ref = r.fit ?? r.fair, gap = mid - ref, q = mine[r.k.toFixed(2)];
            return (
              <tr key={r.k}>
                <td className="td pr-3 text-ink">${r.k.toFixed(2)}</td>
                <td className="td whitespace-nowrap pl-3 text-right text-ink">{cents(r.bid)}</td>
                <td className="td whitespace-nowrap pl-3 text-right text-ink">{cents(r.ask)}</td>
                <td className="td whitespace-nowrap pl-3 text-right text-data">{cents1(ref)}</td>
                <td className={"td hidden pl-3 text-right md:table-cell " + (Math.abs(gap) < 0.01 ? "text-faint" : "text-ink")}>{signed(gap * 100, 1)}¢</td>
                <td className="td relative hidden pl-3 text-right text-muted md:table-cell">
                  <span className="absolute inset-y-1.5 right-0 rounded-sm bg-sunk" style={{ width: (r.oi / maxOi) * 72 + "%" }} aria-hidden="true" />
                  <span className="relative">{Math.round(r.oi).toLocaleString()}</span>
                </td>
                <td className="td whitespace-nowrap pl-3 text-right">{q ? <span className="font-medium text-data">{q.side} {cents(q.price)}</span> : <span className="text-faint">–</span>}</td>
              </tr>);
          })}
        </tbody>
      </table>
    </div>
  );
}

const DIR = { 1: "gains if oil rises", "-1": "gains if oil falls", 0: "neutral" };
function Executions({ S }) {
  const rows = [];
  const byTicker = Object.fromEntries((S.maker_quotes || []).map((q) => [q.ticker + q.side, q]));
  for (const q of S.resting || []) { const mq = byTicker[q.ticker + q.side] || {}; rows.push({ k: "Resting", live: true, t: 9e12, tk: q.ticker, side: q.side, px: q.price, fair: q.fair, n: q.count, dir: mq.dir, bid: mq.book_bid, ask: mq.book_ask }); }
  if (!(S.resting || []).length) for (const q of S.maker_quotes || []) rows.push({ k: "Wanted", t: 8e12, tk: q.ticker, side: q.side, px: q.price, fair: q.fair, bid: q.book_bid, ask: q.book_ask, dir: q.dir });
  for (const f of S.shadow_fills || []) rows.push({ k: "Paper fill", live: true, t: isoSec(f.ts), tk: f.ticker, side: f.side, px: f.price, fair: f.model_p, when: f.ts, age: f.age_min });
  for (const o of S.orders || []) rows.push({ k: o.tier === "maker" ? "Quote sent" : "Order sent", t: isoSec(o.ts), tk: o.ticker, side: o.side, px: o.price, fair: o.price + (o.edge || 0), n: o.count, when: o.ts, dir: o.dir });
  rows.sort((a, b) => b.t - a.t);
  if (!rows.length) return <p className="note max-w-[60ch]">Nothing yet. Quotes appear when the bot finds a price it would be happy to be filled at, and fills appear when the market trades down to one.</p>;
  return (
    <div className="max-h-[520px] overflow-auto">
      <table className="w-full border-collapse text-[14px]">
        <caption className="sr-only">Quotes, orders and fills, newest first</caption>
        <thead className="sticky top-0 bg-ground"><tr><TH>What</TH><TH>Market</TH><TH>Side</TH><TH right>Price</TH><TH right>Fair</TH><TH right wide>Margin</TH><th scope="col" className="th hidden pl-6 md:table-cell">Direction</th><TH right>When</TH></tr></thead>
        <tbody>
          {rows.slice(0, 40).map((r, i) => {
            const mk = market(r.tk), edge = r.fair != null ? r.fair - r.px : null;
            return (
              <tr key={i}>
                <td className="td pr-3"><Tag strong={r.live}>{r.k}</Tag></td>
                <td className="td pr-3 text-ink">{mk.u} {mk.text}<span className="ml-2 whitespace-nowrap text-[12.5px] text-faint">{mk.date}</span></td>
                <td className="td pr-3 text-muted">{r.n ? r.n + " " : ""}{r.side}</td>
                <td className="td whitespace-nowrap pl-3 text-right font-medium text-ink">{cents(r.px)}</td>
                <td className="td whitespace-nowrap pl-3 text-right text-muted">{r.fair ? cents1(r.fair) : "–"}</td>
                <td className="td hidden pl-3 text-right text-muted md:table-cell">{edge != null ? (edge * 100).toFixed(1) + "¢" : "–"}</td>
                <td className="td hidden pl-6 pr-3 text-muted md:table-cell">{r.dir != null ? DIR[r.dir] : r.age != null ? "quote was " + Math.round(r.age) + "m old" : "–"}</td>
                <td className="td whitespace-nowrap pl-3 text-right text-faint">{r.when ? ago(isoSec(r.when)) : "now"}</td>
              </tr>);
          })}
        </tbody>
      </table>
    </div>
  );
}

export function OrderPanel({ S, className }) {
  const [tab, setTab] = useState("exec");
  return (
    <Panel className={className} title="Quotes and fills"
      aside={<div className="seg" role="tablist" aria-label="Order view">
        <button type="button" role="tab" aria-selected={tab === "exec"} onClick={() => setTab("exec")}>Quotes and fills</button>
        <button type="button" role="tab" aria-selected={tab === "book"} onClick={() => setTab("book")}>Order book</button></div>}>
      {tab === "exec" ? <Executions S={S} /> : <Book S={S} />}
    </Panel>
  );
}

/* ---------- how the maker is positioned, and how its paper fills have done ---------- */
export function MakerBalance({ S, className }) {
  const mk = S.health?.maker || {}, sides = mk.sides, inv = mk.inventory || {};
  const qs = S.maker_quotes || [];
  const v2 = qs.some((q) => q.gen >= 2);
  const total = sides ? sides.bullish + sides.bearish + sides.neutral : 0;
  const life = qs.find((q) => q.life_min)?.life_min;
  return (
    <Panel className={className} title="How the quotes are balanced">
      {mk.blackout ? <p className="note"><span className="font-medium text-ink">Standing aside.</span> The weekly inventory report is due ({mk.blackout} New York), so no quotes are resting. They come back a few minutes after the number.</p>
        : !sides || !total ? <p className="note">No quotes chosen this cycle.</p> : (
        <>
          <div className="flex h-3 overflow-hidden rounded-full bg-sunk" role="img" aria-label={`${sides.bullish} quotes gain if oil rises, ${sides.bearish} if it falls, ${sides.neutral} are neutral`}>
            <span className="bg-up" style={{ width: (sides.bullish / total) * 100 + "%" }} />
            <span className="bg-faint/50" style={{ width: (sides.neutral / total) * 100 + "%" }} />
            <span className="bg-down" style={{ width: (sides.bearish / total) * 100 + "%" }} />
          </div>
          <dl className="mt-3 grid grid-cols-3 gap-3 text-[13.5px]">
            <div><dt className="text-muted">Gain if oil rises</dt><dd className="fig text-[22px] text-up">{sides.bullish}</dd></div>
            <div><dt className="text-muted">Neutral</dt><dd className="fig text-[22px]">{sides.neutral}</dd></div>
            <div><dt className="text-muted">Gain if oil falls</dt><dd className="fig text-[22px] text-down">{sides.bearish}</dd></div>
          </dl>
        </>)}
      <dl className="mt-4 space-y-2 border-t border-line/60 pt-3 text-[14px]">
        {["WTI", "BRENT"].map((u) => (
          <div key={u} className="flex items-baseline justify-between gap-3">
            <dt className="text-muted">{u === "WTI" ? "WTI" : "Brent"} already held</dt>
            <dd className={"font-medium " + tone(inv[u] || 0, 0.5)}>{!inv[u] ? "flat" : Math.abs(inv[u]) + " contracts " + (inv[u] > 0 ? "long" : "short")}</dd>
          </div>))}
        {life && <div className="flex items-baseline justify-between gap-3"><dt className="text-muted">Each quote expires after</dt><dd className="font-medium">{life} minutes</dd></div>}
      </dl>
      <p className="note mt-3">{v2
        ? "The bot bids on both sides and will not hold more than ten contracts one way per commodity. What it already owns shades its next prices toward getting flat."
        : "These quotes are from the earlier maker, which bid on the yes side first. The balanced maker takes over at the next cycle."}</p>
    </Panel>
  );
}

const TIER = {
  maker_v2: ["Paper fills, balanced maker", "Since Dec 8: both sides, market-curve pricing, expiring quotes"],
  maker_v1: ["Paper fills, first maker", "Nov 10 to Dec 7: yes side first, flat-volatility pricing"],
  main: ["Taker signals", "The displayed price looked wrong by 5¢ or more after fees"],
  probe: ["Small test signals", "3¢ to 5¢ edges, bought at tiny size to measure them"],
  flagged: ["Set aside", "Logged but never traded: far strikes and failed price checks"],
};
export function Scoreboard({ S, className }) {
  const k = S.kalshi_score;
  if (!k?.tiers) return <Panel className={className} title="The paper record"><p className="note">Appears once the first logged quotes and signals have settled and been graded.</p></Panel>;
  const order = ["maker_v2", "maker_v1", "main", "probe", "flagged"].filter((t) => k.tiers[t]);
  return (
    <Panel className={className} title="The paper record" aside={<span className="text-[13px] text-faint">graded at settlement, on real exchange prices</span>}>
      <table className="w-full border-collapse text-[14px]">
        <caption className="sr-only">Settled results by kind of trade</caption>
        <thead><tr><TH>Kind</TH><TH right>Settled</TH><TH right wide>Separate days</TH><TH right wide>Won</TH><TH right>Average a contract</TH></tr></thead>
        <tbody>
          {!k.tiers.maker_v2 && <tr><td className="td pr-3"><div className="text-ink">{TIER.maker_v2[0]}</div><div className="text-[12.5px] text-faint">{TIER.maker_v2[1]}</div></td><td className="td whitespace-nowrap pl-3 text-right text-faint" colSpan={4}>nothing settled yet</td></tr>}
          {order.map((t) => { const r = k.tiers[t]; return (
            <tr key={t}>
              <td className="td pr-3"><div className="text-ink">{TIER[t][0]}</div><div className="text-[12.5px] text-faint">{TIER[t][1]}</div></td>
              <td className="td whitespace-nowrap pl-3 text-right text-ink">{r.n}</td>
              <td className="td hidden pl-3 text-right text-muted md:table-cell">{r.events}</td>
              <td className="td hidden pl-3 text-right text-muted md:table-cell">{Math.round((r.wins / r.n) * 100)}%</td>
              <td className={"td whitespace-nowrap pl-3 text-right font-medium " + tone(r.mean, 0.005)}>{signed(r.mean * 100, 1)}¢</td>
            </tr>); })}
        </tbody>
      </table>
      <p className="note mt-3 max-w-[78ch]">
        Fills on one settlement day rise and fall together, so the number of separate days is the honest sample size, and a few dozen are needed before an average means much.
        {k.brier_market != null && <> Forecast error so far: the model {k.brier_model.toFixed(3)}, the market's own price {k.brier_market.toFixed(3)} (lower is better).</>}
      </p>
    </Panel>
  );
}

export function StripVols({ S, className }) {
  const fits = Object.entries(S.health?.maker?.fits || {});
  if (!fits.length) return null;
  const ovx = (S.health?.sigma || 0) * 100;
  const NAME = { KXWTI: "WTI daily", KXWTIW: "WTI weekly", KXWTIMONTHLY: "WTI monthly", KXBRENTW: "Brent weekly", KXBRENTMON: "Brent monthly" };
  fits.sort((a, b) => a[1].t_hours - b[1].t_hours);
  return (
    <Panel className={className} title="Volatility the market is pricing, by expiry">
      <table className="w-full border-collapse text-[14px]">
        <caption className="sr-only">Implied volatility read from each strip's own prices</caption>
        <thead><tr><TH>Strip</TH><TH right>Settles in</TH><TH right>Implied</TH><TH right wide>Fit error</TH></tr></thead>
        <tbody>
          {fits.map(([key, f]) => (
            <tr key={key}>
              <td className="td pr-3 text-ink">{NAME[key.split(" ")[0]] || key.split(" ")[0]}</td>
              <td className="td whitespace-nowrap pl-3 text-right text-muted">{settles(f.t_hours)}</td>
              <td className="td whitespace-nowrap pl-3 text-right font-medium text-ink">{f.sigma ? Math.round(f.sigma * 100) + "%" : "–"}</td>
              <td className="td hidden pl-3 text-right text-muted md:table-cell">{(f.rmse * 100).toFixed(1)}¢</td>
            </tr>))}
        </tbody>
      </table>
      <p className="note mt-3">Read from each strip's own prices. The 30-day index (OVX) says {Math.round(ovx)}%; the first maker used that one number for every expiry.</p>
    </Panel>
  );
}

/* ---------- the strategy bench ---------- */
const STATUS = { trading: ["Trading", "bg-data/15 text-data"], passes: ["Passed, not yet trading", "bg-up/15 text-up"], benched: ["On the bench", "bg-sunk text-muted"] };
export function Bench({ S, className }) {
  const b = S.bench;
  if (!b?.rows?.length) return <Panel className={className} title="Strategies tested"><p className="note">The table appears after the first daily run of the bench.</p></Panel>;
  const mx = Math.max(0.5, ...b.rows.flatMap((r) => [Math.abs(r.first_half), Math.abs(r.second_half)]));
  const y0 = String(b.start).slice(2, 4), y1 = String(b.split).slice(2, 4);
  const badge = (r) => <span className={"inline-block whitespace-nowrap rounded px-1.5 py-px text-[12.5px] font-medium " + STATUS[r.status][1]}>{STATUS[r.status][0]}</span>;
  return (
    <Panel className={className} title="Strategies tested" aside={<span className="text-[13px] text-faint">standalone Sharpe, before costs</span>}>
      <table className="w-full table-fixed border-collapse text-[14px]">
        <caption className="sr-only">Every traded signal and every well-known candidate strategy, graded on two halves of history</caption>
        <colgroup><col /><col className="hidden w-[150px] lg:table-column" /><col className="w-[58px] sm:w-[150px]" /><col className="w-[58px] sm:w-[150px]" /><col className="w-[52px] sm:w-[70px]" /></colgroup>
        <thead><tr>
          <th scope="col" className="th pr-3">Strategy</th>
          <th scope="col" className="th hidden pr-3 lg:table-cell">Status</th>
          <th scope="col" className="th pl-2 !text-right sm:!text-left">{"'" + y0}–{"'" + y1}</th>
          <th scope="col" className="th pl-2 !text-right sm:!text-left">{"'" + y1}–now</th>
          <th scope="col" className="th pl-2 !text-right">All</th>
        </tr></thead>
        <tbody>
          {b.rows.map((r) => (
            <tr key={r.name}>
              <td className="td pr-3">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-ink">{r.label}<span className="lg:hidden">{badge(r)}</span></div>
                <div className="mt-0.5 text-[12.5px] text-faint">{r.blurb}{r.why && r.status !== "trading" ? " Verdict: " + r.why + "." : ""}</div>
              </td>
              <td className="td hidden pr-3 align-top lg:table-cell">{badge(r)}</td>
              {[r.first_half, r.second_half].map((v, i) => (
                <td key={i} className="td pl-2 align-top"><div className="flex items-center justify-end gap-2"><span className="hidden flex-1 sm:block"><Diverge v={v} scale={mx} /></span><span className={"w-11 flex-none text-right " + tone(v)}>{signed(v)}</span></div></td>))}
              <td className={"td pl-2 text-right align-top font-medium " + tone(r.sharpe)}>{signed(r.sharpe)}</td>
            </tr>))}
        </tbody>
      </table>
      <p className="note mt-3 max-w-[78ch]">
        Columns are the two halves of the record ({String(b.start).slice(0, 4)} to {String(b.split).slice(0, 4)}, then to now) and the whole of it.
        The rule, fixed before looking: a strategy trades only if it made money in both halves and the combined book is no worse with it.
        Carry and value are famous across baskets of commodities; timing one market with them lost money here, so they stay on the bench. The table is regraded as new data arrives.
      </p>
    </Panel>
  );
}

/* ---------- oil stocks ---------- */
export function EquityDesk({ S, className }) {
  const e = S.equity;
  if (!e) return <Panel className={className} title="Which oil stock carries this view best"><p className="note">The ranking appears after the first cycle that runs the stock picker.</p></Panel>;
  const p = e.pick || {}, top = e.ranked || [], mx = Math.max(0.01, ...top.map((r) => Math.abs(r.score)));
  const hist = S.equity_scores || {};
  return (
    <Panel className={className} title="Which oil stock carries this view best" aside={<span className="text-[13px] text-faint">paper picks, no orders</span>}>
      {p.action === "long" ? (
        <div className="mb-5 rounded-lg bg-surface p-4">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <span className="fig text-[28px] leading-none">{p.ticker}</span>
            <span className="text-[14px] text-muted">{p.name}, {p.bucket}</span>
          </div>
          <dl className="mt-3 grid gap-1.5 text-[14px] leading-relaxed">
            <div className="grid grid-cols-[80px_1fr] gap-2"><dt className="text-up">Strength</dt><dd className="text-muted">{p.strengths}</dd></div>
            <div className="grid grid-cols-[80px_1fr] gap-2"><dt className="text-down">Weakness</dt><dd className="text-muted">{p.weaknesses}</dd></div>
          </dl>
        </div>
      ) : <p className="note mb-5 max-w-[70ch]"><span className="font-medium text-ink">No pick today.</span> {p.reason}</p>}
      <table className="w-full border-collapse text-[14px]">
        <caption className="sr-only">How each name scores for the current view</caption>
        <thead><tr><TH>Ticker</TH><th scope="col" className="th hidden pr-3 sm:table-cell">Type</th><TH>Recent scores</TH><th scope="col" className="th w-[30%]">Fit to the view</th><TH right>Score</TH></tr></thead>
        <tbody>
          {top.map((r) => (
            <tr key={r.ticker} title={r.why}>
              <td className="td pr-3 font-medium text-ink">{r.ticker}<div className="text-[12.5px] font-normal text-faint sm:hidden">{r.bucket}</div></td>
              <td className="td hidden pr-3 text-muted sm:table-cell">{r.bucket}</td>
              <td className="td pr-3"><Spark values={hist[r.ticker]} /></td>
              <td className="td pr-3"><Diverge v={r.score} scale={mx} /></td>
              <td className={"td whitespace-nowrap pl-3 text-right font-medium " + tone(r.score)}>{signed(r.score)}</td>
            </tr>))}
        </tbody>
      </table>
    </Panel>
  );
}

export function Headlines({ S, className }) {
  const n = S.equity?.news || {}, ms = (n.matches || []).slice(0, 8);
  return (
    <Panel className={className} title="Headlines behind the news tilt" aside={<span className={"text-[14px] font-medium " + tone(n.tilt || 0)}>tilt {signed(n.tilt || 0)}</span>}>
      {ms.length ? (
        <ul className="space-y-2.5 text-[14px] leading-snug">
          {ms.map((m, i) => (
            <li key={i} className="grid grid-cols-[62px_1fr] gap-2">
              <span className={"text-[12.5px] font-medium leading-[1.55] " + (m.weight > 0 ? "text-up" : "text-down")}>{m.weight > 0 ? "Bullish" : "Bearish"}</span>
              <span className="text-muted">{m.headline}</span>
            </li>))}
        </ul>
      ) : <p className="note">No headline matched in the last scan ({n.n_headlines || 0} read).</p>}
      <p className="note mt-4">Scored by a fixed keyword list. It only nudges the stock ranking and never touches a Kalshi order.</p>
    </Panel>
  );
}
