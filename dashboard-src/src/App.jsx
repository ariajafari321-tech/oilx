import React from "react";
import { MotionConfig } from "motion/react";
import { deriveStatus, ago, useBotState, useTick, useView } from "./lib.js";
import { Boot } from "./components/Shell.jsx";
import { Alert, Crude, Holding, Numbers, TopBar } from "./components/Today.jsx";
import { Scale } from "./components/Scale.jsx";
import { Details } from "./components/Details.jsx";
import { Board } from "./components/Board.jsx";
import { Lab } from "./components/Lab.jsx";

// Three views. Today answers "is it running, how is the money, what is oil doing" in four
// numbers; the Lab is for playing with how the bot thinks; Details keeps everything else, folded away.
export default function App() {
  const { state: S, live, failed, lastGood, reload } = useBotState();
  const [view, row, go] = useView();
  useTick();
  if (!S) return <Boot failed={failed} />;
  const status = deriveStatus(S);
  const lost = failed && Date.now() - lastGood > 60000;
  return (
    <MotionConfig reducedMotion="user">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-surface focus:px-3 focus:py-2">Skip to the numbers</a>
      <TopBar S={S} status={status} live={live} view={view} go={go} />
      <main id="main" className="mx-auto max-w-page px-5 pb-24 pt-8 sm:px-8 sm:pt-12">
        {lost && <p role="alert" className="mb-6 rounded-lg bg-attn/10 px-4 py-3 text-[14.5px] text-attn">Lost contact with the bot {ago(lastGood / 1000)}. Showing the last state received.</p>}
        {view === "today" && (
          <div className="grid gap-y-16 sm:gap-y-20">
            <div className="grid gap-y-8 sm:gap-y-10">
              <Alert S={S} status={status} go={go} />
              <Numbers S={S} />
            </div>
            <Holding S={S} />
            <Crude S={S} />
            <Scale S={S} />
            <Board S={S} />
            <p className="-mt-6 text-[15px] text-muted sm:-mt-8">There is more to push around in the <a href="#lab" onClick={(e) => { e.preventDefault(); go("lab"); }} className="link">Lab</a>.</p>
          </div>)}
        {view === "lab" && <Lab S={S} />}
        {view === "details" && <Details S={S} live={live} reload={reload} row={row} />}
        <footer className="mt-20 flex flex-wrap justify-between gap-2 border-t border-line pt-5 text-[13px] text-faint">
          <span>{live ? "Live from this computer" : S.mode === "sim" ? "Paper session on the live Kalshi book" : "Published by the cloud bot"}, updated {ago(S.ts)}.</span>
          <span>Practice money only. Nothing here is a real order.</span>
        </footer>
      </main>
    </MotionConfig>
  );
}
