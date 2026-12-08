import React from "react";
import { deriveStatus, ago, useBotState, useRoom, useTick } from "./lib.js";
import { ActivityLog, Boot, Controls, Header, Now, RoomNav } from "./components/Shell.jsx";
import { BacktestCurve, CrackPanel, EquityCurve, PaperBook, PriceChart, StripChart } from "./components/Charts.jsx";
import { Bench, EquityDesk, Headlines, MakerBalance, OrderPanel, Scoreboard, SignalCenter, StripVols } from "./components/Panels.jsx";

// Five rooms instead of one wall: each answers one question.
const ROOMS = [
  { id: "overview", name: "Overview" },
  { id: "market-making", name: "Market making" },
  { id: "long-term", name: "Long-term record" },
  { id: "stocks", name: "Oil stocks" },
  { id: "log", name: "Log and controls" },
];

export default function App() {
  const { state: S, live, failed, lastGood, reload } = useBotState();
  const [room, setRoom] = useRoom(ROOMS.map((r) => r.id));
  // a live paper session opens on the room where it is happening
  const simStart = React.useRef(false);
  React.useEffect(() => { if (S?.mode === "sim" && !simStart.current && !location.hash) { simStart.current = true; setRoom("market-making"); } }, [S?.mode]);
  useTick();
  if (!S) return <Boot failed={failed} />;
  const status = deriveStatus(S);
  const lost = failed && Date.now() - lastGood > 60000;
  const grid = "grid grid-cols-1 gap-x-10 gap-y-10 lg:grid-cols-12";
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-surface focus:px-3 focus:py-2">Skip to the dashboard</a>
      <Header S={S} status={status} live={live} />
      <main id="main" className="mx-auto max-w-page px-4 pb-20 pt-6 sm:px-6">
        {lost && <p role="alert" className="mb-4 rounded-lg border border-attn/50 bg-attn/10 px-4 py-2.5 text-[14px] text-attn">Lost contact with the bot {ago(lastGood / 1000)}. Showing the last state received.</p>}
        <Now S={S} status={status} />
        <div className="mt-8 border-b border-line"><RoomNav rooms={ROOMS} room={room} setRoom={setRoom} /></div>

        <div role="tabpanel" id={"room-" + room} aria-labelledby={"tab-" + room} className="pt-8">
          {room === "overview" && (
            <div className={grid}>
              <PriceChart S={S} className="lg:col-span-7" />
              <SignalCenter S={S} className="lg:col-span-5" />
              <EquityCurve S={S} className="lg:col-span-6" />
              <CrackPanel S={S} className="lg:col-span-6" />
            </div>)}
          {room === "market-making" && (
            <div className={grid}>
              <PaperBook S={S} className="lg:col-span-12" />
              <StripChart S={S} className="lg:col-span-8" />
              <MakerBalance S={S} className="lg:col-span-4" />
              {S.mode !== "sim" && <OrderPanel S={S} className="lg:col-span-12" />}
              <Scoreboard S={S} className="lg:col-span-7" />
              <StripVols S={S} className="lg:col-span-5" />
            </div>)}
          {room === "long-term" && (
            <div className={grid}>
              <BacktestCurve S={S} className="lg:col-span-12" />
              <Bench S={S} className="lg:col-span-12" />
            </div>)}
          {room === "stocks" && (
            <div className={grid}>
              <EquityDesk S={S} className="lg:col-span-7" />
              <Headlines S={S} className="lg:col-span-5" />
            </div>)}
          {room === "log" && (
            <div className={grid}>
              <ActivityLog S={S} className="lg:col-span-8" />
              <Controls S={S} live={live} reload={reload} className="lg:col-span-4" />
            </div>)}
        </div>

        <footer className="mt-14 flex flex-wrap justify-between gap-2 border-t border-line pt-4 text-[13px] text-faint">
          <span>{live ? "Live from this computer" : S.mode === "sim" ? "Paper session on the live Kalshi book" : "Published by the cloud bot"}, updated {ago(S.ts)}.</span>
          <span>Practice money only. Nothing here is a real order.</span>
        </footer>
      </main>
    </>
  );
}
