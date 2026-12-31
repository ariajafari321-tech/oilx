// Shared formatting, data fetching and the logic that turns raw bot state into
// plain statements about what the machine is doing.
import { useEffect, useRef, useState } from "react";

export const money = (v) =>
  v == null ? "–" : "$" + Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const signed = (v, d = 2) => (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(d);
export const signedMoney = (v) => (v >= 0 ? "+" : "−") + "$" + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const cents = (p) => (p == null ? "–" : Math.round(p * 100) + "¢");
export const cents1 = (p) => (p == null ? "–" : (p * 100).toFixed(1) + "¢");
export const isoSec = (iso) => (iso ? Date.parse(iso) / 1000 : 0);

export function ago(tsSec) {
  if (!tsSec) return "never";
  const m = Math.max(0, (Date.now() / 1000 - tsSec) / 60);
  if (m < 1.5) return "just now";
  if (m < 90) return Math.round(m) + "m ago";
  if (m < 36 * 60) return Math.round(m / 60) + "h ago";
  return Math.round(m / 1440) + "d ago";
}

/* KXWTI-26NOV1014-T86.49 -> { u: "WTI", text: "above $86.49", date: "Nov 10" } */
export function market(ticker) {
  const m = /^KX(WTI|BRENT)\w*-(\d{2})([A-Z]{3})(\d{2})\d*-([TB])([\d.]+)$/.exec(ticker || "");
  if (!m) return { u: "", text: ticker || "", date: "" };
  const mon = m[3][0] + m[3].slice(1).toLowerCase();
  return { u: m[1] === "WTI" ? "WTI" : "Brent", text: (m[5] === "T" ? "above $" : "near $") + m[6], date: mon + " " + Number(m[4]) };
}

/* ---------- data ---------- */
const onThisComputer = ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
async function grab(url) {
  try {
    const r = await fetch(url, { cache: "no-store" });
    if (r.ok) return await r.json();
  } catch (e) {}
  return null;
}

/** Polls the bot. Served by the bot itself -> live API; anywhere else -> the snapshot. */
export function useBotState() {
  const [state, setState] = useState(null);
  const [live, setLive] = useState(false);
  const [failed, setFailed] = useState(false);
  const [lastGood, setLastGood] = useState(0);
  const timer = useRef(null);
  const load = useRef(null);

  load.current = async () => {
    let got = onThisComputer ? await grab("api/state") : null;
    let isLive = !!got;
    if (!got) got = await grab("state.json?" + Date.now());   // the query string defeats the host's page cache
    if (!got) got = await grab("state.json");
    if (!got && window.__OILX_STATE__) got = window.__OILX_STATE__;   // a page published with its state inside it
    if (got && !got.error) {
      setState(got); setLive(isLive); setFailed(false); setLastGood(Date.now());
    } else setFailed(true);
    clearTimeout(timer.current);
    // a live paper session republishes every few minutes: check often enough to feel live
    timer.current = setTimeout(() => load.current(), isLive ? 10000 : got?.mode === "sim" ? 15000 : 60000);
  };
  useEffect(() => {
    const t = setTimeout(() => load.current(), 900); // let the boot sequence breathe once
    return () => { clearTimeout(t); clearTimeout(timer.current); };
  }, []);
  return { state, live, failed, lastGood, reload: () => load.current() };
}

export async function post(url, body) {
  try {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json();
    return j.ok ? j.message || "Done" : "That didn't work: " + (j.error || r.status);
  } catch (e) {
    return "Couldn't reach the bot on this computer. Is the dashboard window still open?";
  }
}

/* ---------- animated numbers ---------- */
export function useCountUp(value, ms = 700) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    if (value == null || Number.isNaN(value)) { setShown(value); return; }
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const start = from.current ?? value, t0 = performance.now();
    if (reduce || start === value) { setShown(value); from.current = value; return; }
    let raf;
    const tick = (t) => {
      const k = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - k, 3);
      setShown(start + (value - start) * e);
      if (k < 1) raf = requestAnimationFrame(tick); else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return shown;
}

/* re-render on a clock so "3m ago" stays true between polls */
export function useTick(ms = 30000) {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set((n) => n + 1), ms); return () => clearInterval(t); }, [ms]);
}

/* ---------- the state of the machine ---------- */
export const QUIET_MIN = 75;   // three missed 20-minute cycles and the page says so
export function deriveStatus(S) {
  const h = S.health, age = h ? (Date.now() / 1000 - isoSec(h.ts)) / 60 : Infinity;
  const nMk = h?.series ? Object.values(h.series).reduce((a, s) => a + s.markets, 0) : 0;
  const staged = h?.maker ? h.maker.staged : 0;
  const sig = h?.signals ? h.signals.main + h.signals.probe : 0;
  if (S.mode === "sim" && S.paper?.book) {
    const b = S.paper.book, n = (b.resting || []).length;
    return { word: "Paper session", tone: "bull", line: "The simulated book is trading on live Kalshi prices: " + n + (n === 1 ? " bid" : " bids") + " resting, "
      + (b.open_contracts || 0) + " contracts held, " + (b.fills || 0) + (b.fills === 1 ? " fill" : " fills") + " so far." };
  }
  if (S.killed) return { word: "Stopped", tone: "bear", alert: true, line: "The kill switch is on. Nothing trades until you resume." };
  if (!h) return { word: "Waiting", tone: "idle", line: "No cycle has reported in yet." };
  if (h.schema_suspect) return { word: "Blind", tone: "bear", alert: true, line: "Market data is arriving in a shape the parser can't read. Any “no signals” right now means nothing." };
  if (h.ok === false) return { word: "Cut off", tone: "bear", alert: true, line: "The last cycle couldn't reach the exchange. That is usually the network it ran on." };
  if (age > QUIET_MIN) return { word: "Behind schedule", tone: "warn", alert: true, line: "The bot last ran " + ago(isoSec(h.ts)) + ". It should run every 20 minutes." };
  if (h.maker?.blackout) return { word: "Standing aside", tone: S.autotrade ? "bull" : "idle", line: "The weekly inventory report is due, so the bot has pulled its quotes. It re-posts a few minutes after the number." };
  return {
    word: S.autotrade ? "Running" : "Paused", tone: S.autotrade ? "bull" : "idle",
    line: "The last cycle read " + nMk + " markets, " + (sig ? "found " + sig + (sig === 1 ? " signal" : " signals") : "found no mispricing")
      + " and wants " + staged + (staged === 1 ? " quote" : " quotes") + " resting." + (S.autotrade ? "" : " Auto-trade is off."),
  };
}

const WHY = { low_oi: "too thinly traded", wing: "too far from the current price to quote sensibly", stale_strip: "failed the price check",
  inventory: "on the side the bot already holds enough of",
  window: "too close to or far from expiry", price_bounds: "without a sensible price", unparsable: "of an unknown type" };

export function deriveChecks(S) {
  const h = S.health, out = [];
  const add = (name, state, detail) => out.push({ name, state, detail });
  if (!h) add("Heartbeat", "idle", "No cycle has written a health report yet.");
  else {
    const age = (Date.now() / 1000 - isoSec(h.ts)) / 60;
    add("Heartbeat", age > QUIET_MIN ? "warn" : "good", "Last cycle " + ago(isoSec(h.ts)) + (S.mode === "cloud" ? ", on the cloud runner." : ", on this computer."));
    const ser = h.series ? Object.values(h.series) : [];
    const mk = ser.reduce((a, s) => a + s.markets, 0), two = ser.reduce((a, s) => a + s.two_sided, 0);
    if (h.ok === false && !mk) add("Market data", "bad", h.reason || "Nothing came back from the exchange.");
    else add("Market data", mk ? "good" : "warn", mk + " markets read, " + two + " with a live two-sided quote.");
    add("Data format", h.schema_suspect ? "bad" : mk ? "good" : "idle",
      h.schema_suspect ? "Markets look empty: the exchange changed its field names again." : "Quotes and open interest parse correctly.");
    const stand = Object.values(h.sources || {}).filter((v) => /unavailable/.test(v)), ne = (h.network_errors || []).length;
    if (S.mode === "sim") add("Price feed", "good", "Priced off the live Kalshi book itself; no outside quote is needed for a paper session.");
    else if (stand.length) add("Price feed", "warn", "The live quote source didn't answer, so this cycle used a stand-in: " + stand[0].replace(" (live quote unavailable)", "") + ".");
    else add("Price feed", ne ? "warn" : "good", ne ? ne + " request" + (ne > 1 ? "s" : "") + " failed last cycle (" + h.network_errors[0] + ")." : "Live WTI, Brent and volatility quotes all arrived.");
    for (const [nm, fc] of Object.entries(h.fwd_check || {})) {
      // newer bots report the gap in percent; older snapshots reported it in sd
      const off = fc.gap_pct != null ? fc.gap_pct > fc.limit_pct : fc.gap_sd > fc.limit_sd;
      add(nm === "WTI" ? "WTI price check" : "Brent price check", off ? "warn" : "good", off
        ? "An outside quote says $" + fc.quote.toFixed(2) + " but the market's own prices imply $" + fc.implied.toFixed(2) + ". Too far apart to be a delay, so these markets are left alone."
        : "Priced off the market's own $" + fc.implied.toFixed(2) + "; the outside quote ($" + fc.quote.toFixed(2) + ") is close enough to be a normal delay.");
    }
    if (h.maker) {
      const rj = Object.entries(h.maker.rejects || {}).filter(([, v]) => v).sort((a, b) => b[1] - a[1]);
      add("Quoting", h.maker.staged ? "good" : "warn", h.maker.staged
        ? h.maker.staged + " quotes chosen" + (h.maker.sides ? " (" + h.maker.sides.bullish + " that gain if oil rises, " + h.maker.sides.bearish + " if it falls, " + h.maker.sides.neutral + " neutral)." : ".") + (rj.length ? " Most skipped markets were " + (WHY[rj[0][0]] || rj[0][0]) + " (" + rj[0][1] + ")." : "")
        : h.maker.blackout ? "Quotes pulled for the scheduled inventory report (" + h.maker.blackout + " New York)."
        : "No quotes chosen." + (rj.length ? " Most markets were " + (WHY[rj[0][0]] || rj[0][0]) + " (" + rj[0][1] + ")." : ""));
    }
  }
  if (S.signal_asof) {
    const days = (Date.now() - Date.parse(S.signal_asof)) / 864e5;
    add("Signal inputs", days > 5 ? "warn" : "good", days > 5
      ? "The reports behind the five signals were last refreshed " + S.signal_asof + ", so the signals are reading old data."
      : "Data through " + S.signal_asof + ".");
  } else if (S.signal_error) add("Signal inputs", "bad", S.signal_error);
  if (S.paper?.book) add("Paper book", "good", "Equity " + money(S.paper.book.equity) + " after " + (S.paper.book.cycles || 0) + " cycles on real prices.");
  const d = S.demo || {};
  if (S.mode !== "sim") add("Practice account", d.error ? "bad" : "good", d.error
    ? S.creds && (S.creds.key_id !== "present" || S.creds.private_key !== "present")
      ? "GitHub isn't handing the bot its keys: KALSHI_DEMO_KEY_ID is " + S.creds.key_id + ", KALSHI_DEMO_PRIVATE_KEY is " + S.creds.private_key + ". They must be repository secrets (not variables) with exactly those names."
      : /credentials not found/.test(d.error) ? "The exchange keys aren't set where this bot runs, so it can read markets but can't place orders." : "Couldn't sign in: " + String(d.error).slice(0, 110)
    : "Signed in" + (S.api_latency_ms ? " in " + S.api_latency_ms + " ms." : "."));
  return out;
}

export const SIG_NAME = { mom: "Price trend", crack: "Refining margin", inv_level: "Inventory level", inv_surprise: "Inventory surprise", cot: "Crowd positioning" };
export const SIG_HINT = {
  mom: "Oil trends, because supply takes years to adjust.",
  crack: "Fat refinery margins pull more crude through.",
  inv_level: "Stocks against their seasonal norm.",
  inv_surprise: "This week's report against what is typical.",
  cot: "Leans against extreme speculator positioning.",
};

export const TONE = {
  bull: { text: "text-up", bg: "bg-up", wash: "bg-up/10" },
  good: { text: "text-up", bg: "bg-up", wash: "bg-up/10" },
  bear: { text: "text-down", bg: "bg-down", wash: "bg-down/10" },
  bad: { text: "text-down", bg: "bg-down", wash: "bg-down/10" },
  warn: { text: "text-attn", bg: "bg-attn", wash: "bg-attn/10" },
  idle: { text: "text-muted", bg: "bg-faint", wash: "bg-sunk" },
};

/* ---------- theme ---------- */
export function useTheme() {
  const read = () => document.documentElement.dataset.theme
    || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
  const [theme, setTheme] = useState(read);
  const toggle = () => {
    const next = read() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("oilx-theme", next); } catch (e) {}
    setTheme(next);
  };
  return [theme, toggle];
}

/* which of the two views is open; kept in the address so a link lands on it. Links to
   the rooms of the earlier page still land somewhere sensible. */
const OLD = { overview: ["today"], "market-making": ["details", "paper"], "long-term": ["details", "backtest"], stocks: ["details", "stocks"], log: ["details", "health"] };
export function useView() {
  const read = () => { const h = location.hash.slice(1); return h === "details" || h === "lab" ? [h] : OLD[h] || ["today"]; };
  const [view, set] = useState(read);
  useEffect(() => { const f = () => set(read()); addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  const go = (v, row) => { try { history.replaceState(null, "", "#" + v); } catch (e) {} set(row ? [v, row] : [v]); scrollTo({ top: 0 }); };
  return [view[0], view[1], go];
}

/* ---------- the four headline numbers ---------- */
/** Change in the practice balance over the last seven days of its record. */
export function weekChange(hist) {
  const rows = (hist || []).map((r) => ({ t: Date.parse(r.ts), v: Number(r.balance) })).filter((r) => r.t && Number.isFinite(r.v)).sort((a, b) => a.t - b.t);
  if (rows.length < 2) return null;
  const last = rows[rows.length - 1], cut = last.t - 7 * 864e5;
  let base = rows[0];
  for (const r of rows) { if (r.t <= cut) base = r; else break; }
  return last.v - base.v;
}
/** The freshest WTI price and how far it is from the daily close before it. */
export function wtiNow(S) {
  const ps = S.price_series || [], n = ps.length;
  const close = n ? ps[n - 1].value : null;
  if (S.cl_live != null) return { price: S.cl_live, pct: close ? (S.cl_live / close - 1) * 100 : null, vs: "since the last close" };
  if (close == null) return { price: S.cl_last ?? null, pct: null, vs: "" };
  const prev = n > 1 ? ps[n - 2].value : null;
  return { price: close, pct: prev ? (close / prev - 1) * 100 : null, vs: "on the last trading day" };
}
export const leanWords = (sc) => (sc == null ? "" : Math.abs(sc) < 0.1 ? "No real lean" : (Math.abs(sc) < 0.35 ? "Leaning " : "Clearly ") + (sc > 0 ? "bullish" : "bearish"));

export const pct = (v, d = 0) => (v == null ? "–" : (v * 100).toFixed(d) + "%");
export const settles = (h) => (h == null ? "" : h < 48 ? Math.round(h) + "h" : Math.round(h / 24) + "d");
