import React, { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, ChevronDown, Moon, Sun } from "lucide-react";
import { Empty, Panel, Wordmark } from "./Shell.jsx";
import { Series } from "./Charts.jsx";
import { TONE, ago, cents, cents1, deriveChecks, isoSec, leanWords, market, money, signed, signedMoney, useCountUp, useTheme, weekChange, wtiNow } from "../lib.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso) => { const [, m, d] = String(iso).split("-"); return MONTHS[+m - 1] + " " + +d; };
const toneText = (v, eps = 0.005) => (v > eps ? "text-up" : v < -eps ? "text-down" : "text-muted");

/* ---------- top bar: name, the two views, whether it is running ---------- */
export function TopBar({ S, status, live, view, go }) {
  const tone = TONE[status.tone], h = S.health;
  const [theme, toggle] = useTheme();
  const where = live ? "on this computer" : S.mode === "sim" ? "paper session" : "";
  const tab = (id, name) => (
    <a href={"#" + id} onClick={(e) => { e.preventDefault(); go(id); }} aria-current={view === id ? "page" : undefined}
      className={"rounded px-1 py-1 text-[15px] font-medium transition-colors " + (view === id ? "text-ink" : "text-faint hover:text-ink")}>{name}</a>
  );
  return (
    <header className="mx-auto flex max-w-page flex-wrap items-center gap-x-7 gap-y-2 px-5 pb-2 pt-6 sm:px-8">
      <Wordmark />
      <nav aria-label="Views" className="flex items-center gap-4">{tab("today", "Today")}{tab("lab", "Lab")}{tab("details", "Details")}</nav>
      <div className="ml-auto flex items-center gap-4">
        <p className="flex items-center gap-2 text-[14px]" role="status">
          <span className={"h-2 w-2 flex-none rounded-full " + tone.bg} aria-hidden="true" />
          <span className={"font-medium " + (status.tone === "bull" || status.tone === "good" ? "text-ink" : tone.text)}>{status.word}</span>
          <span className="hidden text-muted sm:inline">last cycle {h ? ago(isoSec(h.ts)) : "not yet"}{where ? ", " + where : ""}</span>
        </p>
        <button type="button" onClick={toggle} className="grid h-9 w-9 place-items-center rounded-md text-muted transition-colors hover:bg-sunk hover:text-ink"
          aria-label={theme === "dark" ? "Switch to the light theme" : "Switch to the dark theme"}>
          {theme === "dark" ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
        </button>
      </div>
    </header>
  );
}

/* ---------- one plain line, only when something is wrong ---------- */
export function Alert({ S, status, go }) {
  const failing = deriveChecks(S).filter((c) => (c.state === "warn" || c.state === "bad") && c.name !== "Heartbeat");
  if (!status.alert && !failing.length) return null;
  const line = status.alert ? status.line : failing[0].name + ": " + failing[0].detail;
  const more = status.alert ? failing.length : failing.length - 1;
  return (
    <p role="alert" className="flex items-start gap-2.5 rounded-lg bg-attn/10 px-4 py-3 text-[14.5px] leading-snug text-attn">
      <AlertTriangle className="mt-[3px] h-4 w-4 flex-none" aria-hidden="true" />
      <span>
        <span className="font-medium">{line}</span>{" "}
        <a href="#details" onClick={(e) => { e.preventDefault(); go("details", "health"); }} className="underline decoration-attn/40 underline-offset-4 hover:decoration-attn">
          {more > 0 ? more + " more " + (more === 1 ? "check needs" : "checks need") + " a look" : "See the checks"}
        </a>
      </span>
    </p>
  );
}

/* ---------- the four numbers ---------- */
function Tile({ i, label, value, format, context, tone = "text-muted" }) {
  const shown = useCountUp(value, 900);
  return (
    <motion.div className="border-t border-line pt-4" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay: 0.06 * i, ease: [0.2, 0.7, 0.2, 1] }}>
      <dt className="text-[14px] text-muted">{label}</dt>
      <dd className="hero-fig mt-3" aria-label={value == null ? "not available" : format(value)}>{value == null ? "–" : format(shown)}</dd>
      <dd className={"mt-2.5 text-[14px] " + tone}>{context}</dd>
    </motion.div>
  );
}
export function Numbers({ S }) {
  const d = S.demo || {}, pb = S.paper?.book, sim = S.mode === "sim";
  const bal = d.balance ?? d.last_known_balance ?? null;
  const wk = weekChange(S.balance_history);
  const w = wtiNow(S), sc = S.score ?? null;
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-9 sm:gap-x-10 lg:grid-cols-4">
      <Tile i={0} label="Practice account" value={sim ? null : bal} format={money}
        context={sim ? "not used in a paper session" : wk == null ? "play money on Kalshi's practice exchange" : Math.abs(wk) < 0.005 ? "no change this week" : signedMoney(wk) + " this week"}
        tone={sim || wk == null ? "text-muted" : toneText(wk)} />
      <Tile i={1} label="Paper book" value={pb ? pb.equity : null} format={money}
        context={!pb ? "not switched on yet" : signedMoney(pb.pnl || 0) + (pb.fills ? ", " + pb.fills + (pb.fills === 1 ? " fill" : " fills") : ", no fills yet")}
        tone={pb ? toneText(pb.pnl || 0) : "text-muted"} />
      <Tile i={2} label="WTI crude" value={w.price} format={(v) => "$" + Number(v).toFixed(2)}
        context={w.pct == null ? (S.raw_asof ? "close of " + day(S.raw_asof) : "no price yet") : signed(w.pct, 1) + "% " + w.vs}
        tone={w.pct == null ? "text-muted" : toneText(w.pct, 0.05)} />
      <Tile i={3} label="Signal" value={sc} format={(v) => signed(v)}
        context={sc == null ? "appears after the first data refresh" : leanWords(sc) + ", on a scale of −1 to +1"}
        tone={sc == null || Math.abs(sc) < 0.1 ? "text-muted" : toneText(sc)} />
    </dl>
  );
}

/* ---------- what the bot holds, in a sentence; the list is one press away ---------- */
const DIRW = { 1: "gains if oil rises", "-1": "gains if oil falls", 0: "neutral" };
const contracts = (n) => (n ? n + (n === 1 ? " contract held" : " contracts held") : "nothing held");
const bids = (n) => (n ? n + (n === 1 ? " bid resting" : " bids resting") : "no bids resting");
export function Holding({ S }) {
  const [open, setOpen] = useState(false);
  const d = S.demo || {}, pb = S.paper?.book, sim = S.mode === "sim";
  const demoHeld = (d.positions || []).reduce((a, p) => a + Math.abs(p.position || 0), 0);
  const rest = pb?.resting?.length ? pb.resting : S.maker_quotes || [];
  const pos = pb?.positions || [];
  const lines = [];
  if (!sim) lines.push(["Practice account", contracts(demoHeld), bids((S.resting || []).length)]);
  if (pb) lines.push(["Paper book", contracts(pb.open_contracts || 0), bids((pb.resting || []).length)]);
  const any = rest.length || pos.length || (d.positions || []).length;
  return (
    <Panel title="Holding now" aside={any ? (
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls="holding-list"
        className="inline-flex items-center gap-1.5 rounded px-1 text-[14px] font-medium text-data">
        {open ? "Hide the list" : "Show the list"}
        <ChevronDown className={"h-4 w-4 transition-transform duration-300 " + (open ? "rotate-180" : "")} aria-hidden="true" />
      </button>) : null}>
      {lines.length ? (
        <dl className="grid gap-y-2 text-[16px] sm:grid-cols-[200px_1fr]">
          {lines.map(([who, held, resting]) => (
            <React.Fragment key={who}>
              <dt className="text-muted">{who}</dt>
              <dd className="text-ink">{held}, {resting}</dd>
            </React.Fragment>))}
        </dl>
      ) : <p className="note">Nothing to show until the first cycle reports.</p>}
      <AnimatePresence initial={false}>
        {open && (
          <motion.div id="holding-list" key="list" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.32, ease: [0.2, 0.7, 0.2, 1] }} className="overflow-hidden">
            <div className="pt-6">
              {pos.length > 0 && (
                <div className="mb-6 overflow-x-auto"><table className="w-full border-collapse text-[14.5px]">
                  <caption className="mb-1 text-left text-[13.5px] font-medium text-ink">Paper positions</caption>
                  <thead><tr><th scope="col" className="th">Market</th><th scope="col" className="th">Side</th><th scope="col" className="th pl-3 !text-right">Paid</th><th scope="col" className="th pl-3 !text-right">Worth now</th><th scope="col" className="th pl-3 !text-right">Gain</th></tr></thead>
                  <tbody>{pos.map((p) => { const mk = market(p.ticker), g = p.count * ((p.mark ?? p.cost) - p.cost); return (
                    <tr key={p.ticker + p.side}>
                      <td className="td pr-3">{mk.u} {mk.text}<span className="ml-2 whitespace-nowrap text-[13px] text-faint">{mk.date}</span></td>
                      <td className="td whitespace-nowrap pr-3 text-muted">{p.count} {p.side}</td>
                      <td className="td whitespace-nowrap pl-3 text-right text-muted">{cents1(p.cost)}</td>
                      <td className="td whitespace-nowrap pl-3 text-right">{cents1(p.mark ?? p.cost)}</td>
                      <td className={"td whitespace-nowrap pl-3 text-right font-medium " + toneText(g)}>{signedMoney(g)}</td>
                    </tr>); })}</tbody>
                </table></div>)}
              {(d.positions || []).length > 0 && (
                <ul className="mb-6 space-y-1 text-[14.5px]">
                  <li className="text-[13.5px] font-medium text-ink">Practice positions</li>
                  {d.positions.map((p) => { const mk = market(p.ticker); return <li key={p.ticker} className="text-muted">{Math.abs(p.position)} {p.position > 0 ? "yes" : "no"}, {mk.u} {mk.text} {mk.date}</li>; })}
                </ul>)}
              {rest.length > 0 && (
                <div className="overflow-x-auto"><table className="w-full border-collapse text-[14.5px]">
                  <caption className="mb-1 text-left text-[13.5px] font-medium text-ink">Bids resting</caption>
                  <thead><tr><th scope="col" className="th">Market</th><th scope="col" className="th">Side</th><th scope="col" className="th pl-3 !text-right">Bid</th><th scope="col" className="th pl-3 !text-right">Fair value</th><th scope="col" className="th hidden pl-6 sm:table-cell">If filled</th></tr></thead>
                  <tbody>{rest.map((q) => { const mk = market(q.ticker); return (
                    <tr key={q.ticker + q.side}>
                      <td className="td pr-3">{mk.u} {mk.text}<span className="ml-2 whitespace-nowrap text-[13px] text-faint">{mk.date}</span></td>
                      <td className="td whitespace-nowrap pr-3 text-muted">{q.count ? q.count + " " : ""}{q.side}</td>
                      <td className="td whitespace-nowrap pl-3 text-right font-medium">{cents(q.price)}</td>
                      <td className="td whitespace-nowrap pl-3 text-right text-muted">{cents1(q.fair)}</td>
                      <td className="td hidden pl-6 text-muted sm:table-cell">{DIRW[q.dir] ?? "–"}</td>
                    </tr>); })}</tbody>
                </table></div>)}
            </div>
          </motion.div>)}
      </AnimatePresence>
    </Panel>
  );
}

/* ---------- one chart: the price of crude ---------- */
const RANGES = [["3M", 63], ["6M", 126], ["1Y", 9999]];
export function Crude({ S }) {
  const [range, setRange] = useState("6M");
  const all = S.price_series || [];
  const n = RANGES.find((r) => r[0] === range)[1];
  const data = useMemo(() => all.slice(-n).map((p) => ({ t: p.time, value: p.value })), [all, n]);
  const last = S.cl_live ?? (all.length ? all[all.length - 1].value : null), first = data.length ? data[0].value : null;
  const chg = last != null && first ? (last / first - 1) * 100 : null;
  const stale = S.raw_asof && (Date.now() - Date.parse(S.raw_asof)) / 864e5 > 5;
  return (
    <Panel title="WTI crude" aside={
      <div className="flex items-center gap-4">
        {chg != null && <span className={"text-[14px] font-medium " + toneText(chg, 0.05)}>{signed(chg, 1)}% over {range === "1Y" ? "a year" : range === "6M" ? "six months" : "three months"}</span>}
        <div className="seg" role="tablist" aria-label="Chart range">{RANGES.map(([r]) => (
          <button key={r} type="button" role="tab" aria-selected={range === r} onClick={() => setRange(r)}>{r}</button>))}</div>
      </div>}>
      {data.length > 1
        ? <Series data={data} id="g-wti" height={360} fmt={(v) => "$" + Number(v).toFixed(0)} title={(p) => day(p.t)} xFmt={day}
            refY={stale && S.cl_live ? S.cl_live : null} refLabel={S.cl_live ? "last cycle $" + S.cl_live.toFixed(2) : ""} />
        : <Empty h={360}>The price history appears after the first data refresh.</Empty>}
      {stale && <p className="mt-2 text-[13.5px] text-attn">The daily history stops at {day(S.raw_asof)}. The dashed line is the price the last cycle saw.</p>}
    </Panel>
  );
}
