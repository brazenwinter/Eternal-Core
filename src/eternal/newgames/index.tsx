// Core 3.4.0 (drawings 1 to 9): the new-games pieces that live above every page, mounted once from motion/index.tsx:
// the line under the clock on launch night, the Steam Frame hand-over, the Launch with sheet, and the watchers (coming
// games and preloads hourly, series daily, PC ports in the Start menu every 10 minutes). Nothing here brings Steam forward.
import { useEffect } from "react";
import { isTauri } from "../../api";
import { watchNewGames } from "./data";
import { SteamFrameHandover } from "./Frame";
import { refreshPortFinds } from "./launch";
import { LaunchClockLine } from "./LaunchNight";
import { LaunchWithSheet } from "./Ports";

export function NewGamesLayer() {
  useEffect(() => {
    if (!isTauri) return;
    watchNewGames();
    const timer = window.setTimeout(() => void refreshPortFinds(), 60_000);
    return () => window.clearTimeout(timer);
  }, []);
  return <>
    <LaunchClockLine />
    <SteamFrameHandover />
    <LaunchWithSheet />
  </>;
}
