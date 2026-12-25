// Core 3.3.0: the second screen on the page side (src-tauri/src/eternal/two_screens.rs owns the watch). Which screen is the
// TV, which one is the lower screen (his photo: the monitor centred under the TV), and the TV's and the monitor's state for
// the Screens card (R3, board Tour32Screens; src-tauri/src/eternal/screen_controls.rs).
//
// His rule (25 Dec): "It should be well integrated into every part of core when it's there but not relied on at all In case
// it's not there." Everything here starts empty and stays empty without a monitor: no row, no card, no notice.
import { create } from "zustand";
import { isTauri } from "../../api";
import { core } from "../coreApi";
import { tvTurnedOff } from "../motion/lgtv";
import type { CoreScreen } from "./rules.ts";

export type SecondLayout = { screens: CoreScreen[]; tv: CoreScreen | null; lower: CoreScreen | null; auto: boolean; ask: boolean };
export type TvInput = { id: string; label: string; connected: boolean };
export type TvState = {
  paired: boolean; reachable: boolean; power: string | null; volume: number | null; muted: boolean | null; input: string | null;
  coreInput: string | null; inputs: TvInput[]; pictureMode: string | null; brightness: number | null; picture: boolean; outcome: string | null;
};
export type MonitorState = {
  present: boolean; name: string | null; answers: boolean | null; brightness: number | null; brightnessMax: number | null;
  input: number | null; inputs: [number, string][]; canSleep: boolean; asleep: boolean;
};

export type Trouble = { title: string; line: string; key: "retry" | "switch" | null; at: number };
export const useSecond = create<{ layout: SecondLayout | null; tv: TvState | null; monitor: MonitorState | null; busy: string | null;
  /** The dock's page in a word, for the Screens card ("Home"), while the dock shows (S3). */
  dockWord: string | null;
  /** A TV notice the TV can't show itself (off the network, on another input): the dock shows it (trouble.ts). */
  trouble: Trouble | null }>(
  () => ({ layout: null, tv: null, monitor: null, busy: null, dockWord: null, trouble: null }));

/** Whether a lower screen is on now (false until Rust has looked, and false without the app). */
export const secondPresent = () => !!useSecond.getState().layout?.lower;
export const useSecondPresent = () => useSecond((state) => !!state.layout?.lower);

export async function refreshSecond() {
  if (!isTauri) return;
  const layout = await core<SecondLayout>("core_second_screen").catch(() => null);
  if (layout) useSecond.setState({ layout });
}

let watching = false;
/** Once, from the main window: the layout now, and again whenever Rust says the lower screen came or went. */
export function watchSecond(onChange?: (present: boolean) => void) {
  if (!isTauri) return;
  if (!watching) {
    watching = true;
    void refreshSecond();
  }
  let off = () => {};
  let live = true;
  void import("@tauri-apps/api/event").then(({ listen }) => listen<{ present: boolean }>("core-second-screen", ({ payload }) => {
    void refreshSecond();
    onChange?.(!!payload?.present);
  })).then((stop) => { if (live) off = stop; else stop(); }, () => {});
  return () => { live = false; off(); };
}

export async function refreshTv() {
  if (!isTauri) return;
  const tv = await core<TvState>("core_tv_state").catch(() => null);
  if (tv) useSecond.setState({ tv });
}

export async function refreshMonitor() {
  if (!isTauri) return;
  const monitor = await core<MonitorState>("core_monitor_state").catch(() => null);
  if (monitor) useSecond.setState({ monitor });
}

/** Whether a game or a film of his plays on the monitor (openSecond.tsx says, so this file doesn't import it back). */
let monitorBusy: () => boolean = () => false;
export function setMonitorBusy(asked: () => boolean) { monitorBusy = asked; }

/** One TV action; the card shows the TV's answer. Throws the TV's word ("unreachable", "refused") when it didn't take it. */
export async function tvDo(action: string, value?: unknown): Promise<TvState> {
  useSecond.setState({ busy: `tv:${action}` });
  try {
    const tv = await core<TvState>("core_tv_do", { action, value: value ?? null });
    useSecond.setState(action === "on" ? { tv, trouble: null } : { tv });
    // His own "Turn off": without a remote, a later press brings the TV back (lgtvRules.ts).
    if (action === "off") tvTurnedOff(true, () => monitorBusy());
    else if (action === "on") tvTurnedOff(false);
    return tv;
  } finally { useSecond.setState({ busy: null }); }
}

export async function monitorDo(action: string, value?: unknown): Promise<MonitorState> {
  useSecond.setState({ busy: `monitor:${action}` });
  try {
    const monitor = await core<MonitorState>("core_monitor_do", { action, value: value ?? null });
    useSecond.setState({ monitor });
    return monitor;
  } finally { useSecond.setState({ busy: null }); }
}

/** A level sent once the stick or D-pad has rested for a moment (a held press would otherwise send every step). */
export function settleLater(key: string, run: () => void, ms = 160) {
  const timers = settleTimers;
  window.clearTimeout(timers.get(key));
  timers.set(key, window.setTimeout(() => { timers.delete(key); run(); }, ms));
}
const settleTimers = new Map<string, number>();
