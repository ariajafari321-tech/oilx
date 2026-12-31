import React from "react";
import { MakeMarket } from "./MakeMarket.jsx";
import { Curve } from "./Curve.jsx";
import { Sizer } from "./Sizer.jsx";
import { Jar } from "./Jar.jsx";

// The Lab: four pieces of how the bot thinks, built to be pushed around. Today stays four
// numbers; this is where the playing happens.
export function Lab({ S }) {
  return (
    <div>
      <h1 className="text-[40px] font-semibold leading-[1.02] tracking-[-0.045em] sm:text-[56px]">Push things around.</h1>
      <p className="mt-4 max-w-[54ch] text-[17px] leading-relaxed text-muted">Four pieces of how the bot thinks, built so you can break them. Nothing here touches the real account.</p>
      <div className="mt-14 grid gap-y-20 sm:mt-16">
        <MakeMarket S={S} />
        <Curve S={S} />
        <Sizer S={S} />
        <Jar S={S} />
      </div>
    </div>
  );
}
