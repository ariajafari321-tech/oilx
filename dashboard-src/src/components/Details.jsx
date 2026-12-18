import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChevronDown } from "lucide-react";
import { ActivityLog, Bare, Checks, Controls } from "./Shell.jsx";
import { BacktestCurve, CrackPanel, EquityCurve, PaperBook, StripChart } from "./Charts.jsx";
import { Bench, EquityDesk, Headlines, MakerBalance, OrderPanel, Scoreboard, StripVols } from "./Panels.jsx";
import { deriveChecks, money, settles, signed } from "../lib.js";

// Everything that is not one of the four numbers, as an index: a name, one figure, and the
// full thing one press away.
function rowsFor(S, live, reload) {
  const pb = S.paper?.book, sides = S.health?.maker?.sides, k = S.kalshi_score, bt = S.backtest, bn = S.bench;
  const fits = Object.values(S.health?.maker?.fits || {}).map((f) => f.sigma).filter(Boolean);
  const full = bt?.summary?.find((s) => s.period === "full") || bt?.summary?.[0];
  const crack = S.crack_series || [], pick = S.equity?.pick, tilt = S.equity?.news?.tilt;
  const checks = deriveChecks(S), bad = checks.filter((c) => c.state === "warn" || c.state === "bad").length;
  const bal = S.demo?.balance ?? S.demo?.last_known_balance;
  const lines = (S.logs || []).filter((l) => l.trim()).length;
  const sim = S.mode === "sim";
  return [
    ["Market making", [
      { id: "paper", title: "Paper book", sum: pb ? money(pb.equity) : "not on yet", body: <PaperBook S={S} /> },
      !sim && { id: "quotes", title: "Quotes and fills", sum: (S.resting || []).length + " resting", body: <OrderPanel S={S} /> },
      { id: "strip", title: "The WTI market, strike by strike", sum: S.strip?.t_hours != null ? "settles in " + settles(S.strip.t_hours) : "", body: <StripChart S={S} /> },
      { id: "balance", title: "How the quotes are balanced", sum: sides ? sides.bullish + " for a rise, " + sides.bearish + " for a fall" : "", body: <div className="max-w-[520px]"><MakerBalance S={S} /></div> },
      { id: "record", title: "Paper record", sum: k?.graded != null ? k.graded + " settled" : "", body: <Scoreboard S={S} /> },
      fits.length > 0 && { id: "vols", title: "Volatility by expiry", sum: Math.round(Math.min(...fits) * 100) + "% to " + Math.round(Math.max(...fits) * 100) + "%", body: <div className="max-w-[640px]"><StripVols S={S} /></div> },
    ]],
    ["Long-term record", [
      { id: "backtest", title: "The five signals since " + (bt ? String(bt.start).slice(0, 4) : "2007"), sum: full ? "Sharpe " + full.sharpe.toFixed(2) : "", body: <BacktestCurve S={S} /> },
      { id: "bench", title: "Strategies tested", sum: bn?.rows ? bn.rows.filter((r) => r.status === "trading").length + " trading, " + bn.rows.filter((r) => r.status !== "trading").length + " on the bench" : "", body: <Bench S={S} /> },
      !sim && { id: "account", title: "Practice account history", sum: bal != null ? money(bal) : "", body: <EquityCurve S={S} /> },
      { id: "crack", title: "Refining margin", sum: crack.length ? "$" + crack[crack.length - 1].value.toFixed(2) + " a barrel" : "", body: <CrackPanel S={S} /> },
    ]],
    ["Oil stocks", [
      { id: "stocks", title: "The stock that carries this view best", sum: pick ? (pick.action === "long" ? pick.ticker : "no pick today") : "", body: <EquityDesk S={S} /> },
      { id: "news", title: "Headlines", sum: tilt != null ? "tilt " + signed(tilt) : "", body: <Headlines S={S} /> },
    ]],
    ["The bot", [
      { id: "health", title: "Health checks", sum: bad ? bad + " of " + checks.length + " need a look" : "all " + checks.length + " healthy", warn: bad > 0, body: <Checks S={S} /> },
      { id: "log", title: "Activity log", sum: lines ? lines + " lines" : "", body: <ActivityLog S={S} /> },
      { id: "controls", title: "Controls", sum: live ? "on this computer" : "on GitHub", body: <div className="max-w-[420px]"><Controls S={S} live={live} reload={reload} /></div> },
    ]],
  ].map(([name, rows]) => [name, rows.filter(Boolean)]);
}

function Row({ row, open, toggle }) {
  const ref = useRef(null);
  return (
    <li ref={ref} id={"row-" + row.id} className="border-b border-line">
      <h3>
        <button type="button" onClick={toggle} aria-expanded={open} aria-controls={"body-" + row.id}
          className="group flex w-full items-baseline gap-4 py-4 text-left">
          <span className="text-[17px] font-medium tracking-[-0.01em] text-ink">{row.title}</span>
          <span className={"ml-auto whitespace-nowrap text-right text-[15px] " + (row.warn ? "font-medium text-attn" : "text-muted")}>{row.sum}</span>
          <ChevronDown className={"h-4 w-4 flex-none self-center text-faint transition-transform duration-300 group-hover:text-ink " + (open ? "rotate-180" : "")} aria-hidden="true" />
        </button>
      </h3>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div id={"body-" + row.id} key="body" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.34, ease: [0.2, 0.7, 0.2, 1] }} className="overflow-hidden">
            <div className="pb-9 pt-3"><Bare.Provider value={true}>{row.body}</Bare.Provider></div>
          </motion.div>)}
      </AnimatePresence>
    </li>
  );
}

export function Details({ S, live, reload, row }) {
  const [open, setOpen] = useState(() => new Set(row ? [row] : []));
  useEffect(() => {
    if (!row) return;
    setOpen((o) => new Set(o).add(row));
    const t = setTimeout(() => document.getElementById("row-" + row)?.scrollIntoView({ block: "start" }), 60);
    return () => clearTimeout(t);
  }, [row]);
  const toggle = (id) => setOpen((o) => { const n = new Set(o); n.has(id) ? n.delete(id) : n.add(id); return n; });
  return (
    <div>
      <h1 className="text-[34px] font-semibold leading-tight tracking-[-0.035em]">Details</h1>
      <p className="mt-2 text-[16px] text-muted">Everything else the bot records. Open a row to see it.</p>
      <div className="mt-10 grid gap-y-12">
        {rowsFor(S, live, reload).map(([name, rows]) => (
          <section key={name} aria-label={name} className="grid gap-x-10 lg:grid-cols-[200px_minmax(0,1fr)]">
            <h2 className="pb-3 pt-4 text-[14px] text-muted lg:border-t lg:border-line">{name}</h2>
            <ul className="border-t border-line">{rows.map((r) => <Row key={r.id} row={r} open={open.has(r.id)} toggle={() => toggle(r.id)} />)}</ul>
          </section>))}
      </div>
    </div>
  );
}
