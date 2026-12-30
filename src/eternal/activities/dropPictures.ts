// Core 4.0.0 (his 3.5.0 tour 4, "Activities: Still bugged"; review: "the tour report also keeps five pictures of the menu
// opening and closing, on your PC, so next time we aren't guessing"). Five pictures of Core's own window while the drop opens
// (three) and closes (two), taken by WebView2 itself (Rust: tour_report.rs core_activities_picture, a DevTools screenshot of
// the main page only, never the screen or a game) and kept in Core's own Tour reports folder, where the next tour report
// zips them. Nothing is sent anywhere. One set a minute at most, so a quick open and close doesn't pay for pictures again,
// and none off his PC (no Tauri). The timings sit on the drop's own moves: the surface's 0.3 s drop and 250 ms close.
import { isTauri } from "../../api";
import { core } from "../coreApi";

import { newSet, pictureName, PICTURE_TIMES, type DropMove } from "./dropPictureRules";

let setStarted = 0;
let takingSet = false;

/** Called as the drop starts to open or close; returns the call that cancels the pictures still to come. */
export function keepDropPictures(move: DropMove): () => void {
  if (!isTauri || typeof window === "undefined") return () => undefined;
  if (move === "open") {
    const now = Date.now();
    takingSet = newSet(setStarted, now);
    if (takingSet) setStarted = now;
  }
  if (!takingSet) return () => undefined;
  if (move === "close") takingSet = false; // the close ends the set
  const scale = Math.min(1, 1280 / Math.max(1, window.innerWidth));
  const timers = PICTURE_TIMES[move].map((at, index) => window.setTimeout(() => {
    void core("core_activities_picture", { name: pictureName(move, index), width: window.innerWidth, height: window.innerHeight, scale }).catch(() => undefined);
  }, at));
  return () => timers.forEach((timer) => window.clearTimeout(timer));
}
