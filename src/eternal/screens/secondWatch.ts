// Core 3.3.0: the main window's watch on the second screen. Rust says when the lower screen comes and goes
// (two_screens.rs); here the page side follows. Each piece that puts something on the monitor registers what to do when it
// goes, and takes its things back to the TV by itself (his rule: "not relied on at all In case it's not there").
import { coreLog } from "../downloads/log";
import { watchTwoScreens } from "./LowerScreen";
import { watchSecondOpen } from "./openSecond";
import { watchControllerScreens } from "./controllerScreen";
import { watchSecond } from "./second";

type Back = (present: boolean) => void;
const listeners = new Set<Back>();

/** A piece of the second screen hears when the lower screen comes (true) or goes (false). */
export function onSecondScreen(listener: Back): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let started = false;
export function watchSecondScreen() {
  if (started) return;
  started = true;
  watchTwoScreens(); // S1: the quiet notices and Now Playing's Swap screens row
  watchSecondOpen(); // S2: a game or a film opened on the monitor
  watchControllerScreens(); // each controller on one screen; all back to the TV when the monitor goes
  watchSecond((present) => {
    coreLog("info", `[core:second] the page heard: lower screen ${present ? "on" : "gone"}`);
    for (const listener of listeners) {
      try { listener(present); } catch (error) { coreLog("warn", `[core:second] a piece couldn't follow: ${String(error)}`); }
    }
  });
}
