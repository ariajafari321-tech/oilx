import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Circle, ExternalLink, Play, Power, RotateCcw, X, XCircle } from "lucide-react";
import { QUIET_MIN, TONE, deriveChecks, isoSec, post } from "../lib.js";

/* ---------- a section: a rule, a heading, the thing. Inside a Details row the row
   already supplies the rule and the heading, so the panel renders bare. ---------- */
export const Bare = createContext(false);
export function Panel({ className = "", title, aside, children, label }) {
  const bare = useContext(Bare);
  if (bare) return (
    <div className={"min-w-0 " + className}>
      {aside && <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">{aside}</div>}
      {children}
    </div>
  );
  return (
    <section aria-label={label || title} className={"panel min-w-0 " + className}>
      {(title || aside) && (
        <header className="mb-5 flex min-h-[30px] flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {title && <h2 className="panel-title">{title}</h2>}
          {aside}
        </header>
      )}
      {children}
    </section>
  );
}

export const Empty = ({ children, h = 220 }) => (
  <div className="grid place-items-center rounded-lg border border-dashed border-line text-center text-[14px] text-muted" style={{ height: h }}>
    <p className="max-w-[36ch] px-4">{children}</p>
  </div>
);

/* ---------- first load ---------- */
export function Boot({ failed }) {
  return (
    <main className="grid min-h-screen place-items-center p-6">
      <div className="w-full max-w-md" role="status" aria-live="polite">
        <Wordmark />
        <h1 className="mt-6 text-[30px] font-semibold leading-tight tracking-[-0.03em]">{failed ? "Can't reach the bot yet" : "Reading the bot's last report"}</h1>
        <p className="note mt-3">
          {failed
            ? <>No reply so far. If you are on the laptop, start the dashboard with <span className="font-mono text-[13px] text-ink">scripts\10_dashboard.bat</span>. This page keeps retrying on its own.</>
            : "One moment."}
        </p>
      </div>
    </main>
  );
}

export function Wordmark() {
  return <span className="text-[18px] font-semibold tracking-[-0.03em]">OILx</span>;
}

/* ---------- when the bot actually ran: one tick per cycle over two days ---------- */
export function Heartbeat({ S }) {
  // a paper session is minutes old: its ruler covers two hours, the bot's covers two days
  const sim = S.mode === "sim";
  const SPAN = (sim ? 2 : 48) * 3600, quiet = (sim ? 12 : QUIET_MIN) * 60;
  const now = Date.now() / 1000, t0 = now - SPAN;
  const beats = (S.health_log || []).map((r) => ({ t: isoSec(r.ts), ok: r.ok !== false && !r.schema_suspect })).filter((b) => b.t >= t0).sort((a, b) => a.t - b.t);
  const x = (t) => ((t - t0) / SPAN) * 100;
  // any stretch longer than `quiet` with no cycle is a gap worth seeing (a session's
  // ruler only starts counting at its first cycle)
  const edges = [sim && beats.length ? beats[0].t : t0, ...beats.map((b) => b.t), now], gaps = [];
  for (let i = 1; i < edges.length; i++) if (edges[i] - edges[i - 1] > quiet) gaps.push([edges[i - 1], edges[i]]);
  const longest = gaps.reduce((a, g) => Math.max(a, g[1] - g[0]), 0);
  const dur = (sec) => (sec >= 5400 ? Math.round(sec / 3600) + "h" : Math.round(sec / 60) + "m");
  const marks = sim ? [[120, "2h ago"], [90, "90m"], [60, "1h"], [30, "30m"]] : [[2880, "48h ago"], [2160, "36h"], [1440, "24h"], [720, "12h"]];
  return (
    <div>
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-4 text-[13.5px]">
        <span className="font-medium text-ink">{sim ? "Cycles this session" : "Cycles in the last two days"}</span>
        <span className="text-muted">
          {beats.length} ran{gaps.length ? <>, <span className="text-attn">longest silence {dur(longest)}</span></> : ", none skipped"}
        </span>
      </div>
      <div className="relative h-7 overflow-hidden rounded bg-sunk" role="img"
        aria-label={`${beats.length} cycles ran` + (gaps.length ? `, with ${gaps.length} silent stretches, the longest about ${dur(longest)}` : ", none skipped")}>
        {gaps.map(([a, b], i) => <span key={i} className="absolute inset-y-0 bg-attn/[0.13]" style={{ left: x(a) + "%", width: x(b) - x(a) + "%" }} />)}
        {beats.map((b, i) => <span key={i} className={"absolute inset-y-1 w-[2px] rounded-full " + (b.ok ? "bg-data" : "bg-down")} style={{ left: `min(calc(${x(b.t)}% - 1px), calc(100% - 2px))` }} />)}
      </div>
      <div className="mt-1 flex justify-between text-[12px] text-faint" aria-hidden="true">
        {marks.map(([, label]) => <span key={label}>{label}</span>)}
        <span>now</span>
      </div>
    </div>
  );
}

/* ---------- every check the bot runs on itself, in plain words ---------- */
const CHECK_ICON = {
  good: <Check className="h-3.5 w-3.5" aria-hidden="true" />, warn: <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />,
  bad: <XCircle className="h-3.5 w-3.5" aria-hidden="true" />, idle: <Circle className="h-3.5 w-3.5" aria-hidden="true" />,
};
const toneOf = (s) => TONE[s === "good" ? "good" : s === "warn" ? "warn" : s === "bad" ? "bad" : "idle"];
export function Checks({ S, className }) {
  const checks = deriveChecks(S);
  return (
    <Panel className={className} title="Health checks">
      <ul className="grid gap-x-10 gap-y-3 md:grid-cols-2">
        {checks.map((c) => (
          <li key={c.name} className="flex gap-2.5 text-[14px] leading-relaxed text-muted">
            <span className={"mt-[5px] flex-none " + toneOf(c.state).text}>{CHECK_ICON[c.state]}</span>
            <span><span className="font-medium text-ink">{c.name}.</span> {c.detail}</span>
          </li>
        ))}
      </ul>
      <div className="mt-6 max-w-[560px]"><Heartbeat S={S} /></div>
    </Panel>
  );
}

/* ---------- controls ---------- */
export function Controls({ S, live, reload, className }) {
  const [toast, setToast] = useState("");
  const [ask, setAsk] = useState(null);
  const dlg = useRef(null);
  useEffect(() => { if (ask) dlg.current?.showModal(); }, [ask]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(""), 6000); return () => clearTimeout(t); }, [toast]);
  const run = async (url, body) => { setToast(await post(url, body)); reload(); };
  const repo = S.repo ? "https://github.com/" + S.repo : null;

  if (!live) {
    return (
      <Panel className={className} title="Controls">
        <p className="note">This page shows what the cloud bot published after its last cycle. Running, stopping and resuming happen on GitHub.</p>
        {repo && (
          <div className="mt-4 grid gap-2">
            <a className="btn !justify-start" href={repo + "/actions/workflows/cycle.yml"} rel="noopener"><Play className="h-4 w-4 text-data" aria-hidden="true" />Run a cycle on GitHub<ExternalLink className="ml-auto h-4 w-4 text-faint" aria-hidden="true" /></a>
            <a className="btn !justify-start" href={repo + "/actions/workflows/control.yml"} rel="noopener"><Power className="h-4 w-4 text-down" aria-hidden="true" />Stop, resume or close positions<ExternalLink className="ml-auto h-4 w-4 text-faint" aria-hidden="true" /></a>
          </div>
        )}
      </Panel>
    );
  }
  return (
    <Panel className={className} title="Controls">
      <button type="button" role="switch" aria-checked={!!S.autotrade} onClick={() => run("api/autotrade", { on: !S.autotrade })}
        className="btn w-full !justify-between">
        Trade automatically every hour
        <span className={"relative h-5 w-9 flex-none rounded-full transition-colors " + (S.autotrade ? "bg-data" : "bg-line")}>
          <span className={"absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-ground transition-transform " + (S.autotrade ? "translate-x-4" : "")} />
        </span>
      </button>
      <div className="mt-2 grid gap-2">
        <button type="button" className="btn" disabled={S.cycle_running || S.killed} onClick={() => run("api/cycle", {})}>
          <Play className="h-4 w-4 text-data" aria-hidden="true" />{S.cycle_running ? "Cycle running" : "Run a cycle now"}
        </button>
        <button type="button" className="btn" onClick={() => setAsk({ title: "Close all positions?", body: "Cancels every resting quote and sells every open contract at the market, on the practice account.", yes: "Close all positions", go: () => run("api/flatten", {}) })}>
          <X className="h-4 w-4" aria-hidden="true" />Close all positions
        </button>
        {S.killed
          ? <button type="button" className="btn !border-up/50 !text-up" onClick={() => run("api/kill", { on: false })}><RotateCcw className="h-4 w-4" aria-hidden="true" />Resume trading</button>
          : <button type="button" className="btn !border-down/50 !text-down" onClick={() => setAsk({ title: "Stop everything?", body: "Turns off the schedule, cancels resting quotes, closes open positions and blocks all trading until you press Resume trading.", yes: "Stop everything", go: () => run("api/kill", { on: true }) })}><Power className="h-4 w-4" aria-hidden="true" />Stop everything</button>}
      </div>
      <dialog ref={dlg} onClose={() => setAsk(null)} className="max-w-sm rounded-xl border border-line bg-surface p-6 text-ink backdrop:bg-black/60">
        {ask && (<>
          <h2 className="text-[20px] font-semibold">{ask.title}</h2>
          <p className="note mt-2">{ask.body}</p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className="btn" onClick={() => dlg.current.close()}>Cancel</button>
            <button type="button" className="btn !border-down/50 !text-down" onClick={() => { dlg.current.close(); ask.go(); }}>{ask.yes}</button>
          </div>
        </>)}
      </dialog>
      {toast && <div role="status" className="fixed bottom-5 left-1/2 z-50 max-w-[80vw] -translate-x-1/2 rounded-lg border border-line bg-surface px-4 py-2.5 text-[14px] shadow-lg">{toast}</div>}
    </Panel>
  );
}

/* ---------- activity log: the bot's own words, so set like a terminal ---------- */
function lineTone(l) {
  if (/FAILED|Traceback|Error\b|error|refusing|KILL/.test(l)) return "text-down";
  if (/^=====|^---|^\$ oilx|^-{5,}/.test(l)) return "text-faint";
  if (/placed|resting |shadow fill|maker: \d|PICK:/.test(l)) return "text-data";
  if (/forward check|WARNING|skipped|unavailable|flagged|standing aside/.test(l)) return "text-attn";
  return "text-muted";
}
export function ActivityLog({ S, className }) {
  const box = useRef(null);
  const lines = (S.logs || []).filter((l, i, a) => l.trim() !== "" || (a[i - 1] || "").trim() !== "");
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [lines.length, S.ts]);
  return (
    <Panel className={className} title="Activity log" aside={<span className="text-[13px] text-faint">{lines.length} lines, newest last</span>}>
      <div ref={box} tabIndex={0} role="log" aria-label="Bot activity" className="h-[420px] overflow-auto rounded-lg bg-sunk p-4 font-mono text-[12.5px] leading-[1.7]">
        {lines.length ? lines.map((l, i) => <div key={i} className={"whitespace-pre-wrap break-words " + lineTone(l)}>{l}</div>)
          : <div className="text-faint">Nothing logged yet. Lines appear after the first cycle.</div>}
      </div>
    </Panel>
  );
}
