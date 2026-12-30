// Core 3.3.0 (S1, board Tour32TwoScreens): Settings › Video's "Two-screen games" rows, the in-game Swap screens, and the
// quiet notices. Rust does the work (src-tauri/src/eternal/two_screen_games.rs); this file only shows and saves his choices.
//
// His rule (25 Dec): well integrated when the monitor is there, not relied on at all when it isn't. So the rows show only
// while a second screen is on (or he picked one), and the notice only when a monitor he uses is off.
import { create } from "zustand";
import { isTauri } from "../../api";
import { t } from "../../i18n";
import { toast } from "../../store";
import { core } from "../coreApi";
import { notify } from "../../notifications";
import { eternalSettings, setEternal } from "../settings";
import { screenNames } from "./rules.ts";
import { SHEET_ICONS } from "../ui/OptionsSheet";
import { useSecond } from "./second";
import { lowerChoices, twoScreenRowsShow } from "./secondRules.ts";

type Row = { kind: "toggle"; id: string; label: string; detail?: string; value: boolean; set: (value: boolean) => void }
  | { kind: "button"; id: string; label: string; description: string; run: () => void;
      choices: { selected: string; options: { id: string; label: string }[]; choose: (value: string) => void; display?: string } }
  | { kind: "button"; id: string; label: string; detail?: string; value?: string; run: () => void }
  | { kind: "group"; label: string };

/** Core 4.0.0 (room slice, boards M40Setup and M40Light): Settings › Video › Screens, only while the monitor is there. The
 *  set-up again, dark during films, and dimming together with the TV in the evening. */
export function monitorRoomRows(): Row[] {
  if (!useSecond.getState().layout?.lower) return [];
  const settings = eternalSettings();
  const save = (change: Parameters<typeof setEternal>[0]) => void setEternal(change).catch(() => toast(t("Couldn't save that"), "warn"));
  const sides: Record<string, string> = { below: "Below the TV", left: "On the left", right: "On the right" };
  return [
    { kind: "group", label: t("Monitor") },
    { kind: "button", id: "core-monitor-setup", label: t("Set up the monitor"), detail: t("Where it is, how big the words are, and the rest by itself"),
      value: t(sides[settings.monitorSide] ?? "Below the TV"), run: () => void import("./setup/MonitorSetup").then(({ openMonitorSetup }) => openMonitorSetup()) },
    { kind: "toggle", id: "core-monitor-film-dark", label: t("Dark during films"), detail: t("Off: the film's page stays there, as before"),
      value: settings.monitorFilmDark, set: (monitorFilmDark) => save({ monitorFilmDark }) },
    { kind: "toggle", id: "core-monitor-evening", label: t("Dims in the evening"), detail: t("Together with the TV, in small steps"),
      value: settings.monitorEvening, set: (monitorEvening) => save({ monitorEvening }) },
  ];
}

/** Under the picture in Settings › Video. Nothing without a second screen. */
export function lowerScreenRows(): Row[] {
  const layout = useSecond.getState().layout;
  const settings = eternalSettings();
  if (!twoScreenRowsShow(layout, settings.lowerScreen)) return monitorRoomRows();
  const names = screenNames(layout?.screens ?? []);
  const choices = lowerChoices(layout, settings.lowerScreen, names);
  const on = settings.twoScreens;
  const save = (change: Parameters<typeof setEternal>[0]) => void setEternal(change).catch(() => toast(t("Couldn't save that"), "warn"));
  return [
    { kind: "group", label: t("Two-screen games") },
    { kind: "toggle", id: "core-two-screens", label: t("Two-screen games"),
      detail: t("DS, 3DS and Wii U games put their second screen on the monitor"), value: on, set: (twoScreens) => save({ twoScreens }) },
    { kind: "button", id: "core-lower-screen", label: t("Lower screen"), description: t(choices.line), run: () => {},
      choices: { selected: choices.selected, display: t(choices.display), options: choices.options,
        choose: (id) => save({ lowerScreen: id === "auto" ? "" : id }) } },
    ...(on ? [
      { kind: "toggle" as const, id: "core-two-screens-ds", label: t("Nintendo DS"), detail: t("Plays with melonDS to use two screens"),
        value: settings.twoScreensDs, set: (twoScreensDs: boolean) => save({ twoScreensDs }) },
      { kind: "toggle" as const, id: "core-two-screens-3ds", label: t("Nintendo 3DS"), detail: t("Azahar, both windows full screen"),
        value: settings.twoScreens3ds, set: (twoScreens3ds: boolean) => save({ twoScreens3ds }) },
      { kind: "toggle" as const, id: "core-two-screens-wiiu", label: t("Wii U"), detail: t("The GamePad's screen on the monitor"),
        value: settings.twoScreensWiiU, set: (twoScreensWiiU: boolean) => save({ twoScreensWiiU }) },
      { kind: "toggle" as const, id: "core-two-screens-swap", label: t("Swap screens"),
        detail: t("Which screen goes on the TV. Wii U always keeps the GamePad below"),
        value: settings.twoScreensSwap, set: (twoScreensSwap: boolean) => save({ twoScreensSwap }) },
    ] : []),
    ...monitorRoomRows(), // Core 4.0.0 (room slice)
  ];
}

export type TwoScreenSession = { active: boolean; system: string | null; gameId: string | null; swapped: boolean };
/** The two-screen game running now (Rust says when one starts and ends), for Now Playing's Swap screens row. */
export const useTwoScreenGame = create<{ session: TwoScreenSession | null }>(() => ({ session: null }));

type Leave = (action: () => void, restore?: boolean, showMain?: boolean) => void;
type SheetRow = { id: string; title: string; sub?: string; icon?: React.ReactNode; value?: string; disabled?: boolean; press: () => void };
/** Now Playing's options (X): Swap screens while this game plays on two screens. Nothing otherwise. */
export function swapScreenRows(gameId: string, leave: Leave): SheetRow[] {
  const session = useTwoScreenGame.getState().session;
  if (!session?.active || (session.gameId && session.gameId !== gameId)) return [];
  return [{ id: "swap-screens", title: t("Swap screens"), icon: SHEET_ICONS.image,
    value: t(session.swapped ? "Swapped" : "As set"),
    sub: session.system === "Wii U" ? t("The TV picture and the GamePad change places") : t("Which screen goes on the TV"),
    press: () => leave(() => void swapScreensNow(), true) }];
}

/** The in-game menu's row while a two-screen game runs; null otherwise (the row isn't there). */
export async function twoScreenSession(): Promise<TwoScreenSession | null> {
  if (!isTauri) return null;
  const state = await core<TwoScreenSession>("core_two_screens").catch(() => null);
  return state?.active ? state : null;
}

/** Swap screens now (the in-game menu, or its shortcut). */
export async function swapScreensNow() {
  try {
    const state = await core<TwoScreenSession>("core_two_screens_swap");
    useTwoScreenGame.setState({ session: state });
    toast(state.swapped ? t("Lower screen on the TV") : t("Screens back as they were"));
  } catch (error) {
    toast(t(String(error)), "warn");
  }
}

/** A game's own choice, from its Options: on, off, or back to the switches (undefined). */
export function setGameTwoScreens(gameId: string, value: boolean | undefined) {
  const games = { ...eternalSettings().twoScreensGames };
  if (value === undefined) delete games[gameId]; else games[gameId] = value;
  return setEternal({ twoScreensGames: games });
}

let watching = false;
/** Once, from the main window: Rust's quiet notices ("The monitor is off", "The monitor went away"). */
export function watchTwoScreens() {
  if (!isTauri || watching) return;
  watching = true;
  void import("@tauri-apps/api/event").then(({ listen }) => listen<{ kind: string; system?: string }>("core-two-screens", ({ payload }) => {
    if (payload?.kind === "started" || payload?.kind === "ended") {
      void twoScreenSession().then((session) => useTwoScreenGame.setState({ session }));
    } else if (payload?.kind === "off") {
      notify(t("The monitor is off"), "info", "system", false, { detail: t("{system} games play on one screen today", { system: payload.system ?? "" }), overGame: true });
    } else if (payload?.kind === "save") {
      notify(t("One screen for this game"), "info", "system", false, { detail: t("Its save can't go to melonDS safely, so it stays with RetroArch"), overGame: true });
    } else if (payload?.kind === "save-waits") {
      notify(t("The game's save isn't back yet"), "warn", "system", false, { detail: t("melonDS still has the one from two screens. Close it and start the game again"), overGame: true });
    } else if (payload?.kind === "gone") {
      notify(t("The monitor went away"), "info", "system", false, { detail: t("The game's second screen is on the TV now"), overGame: true });
      void twoScreenSession().then((session) => useTwoScreenGame.setState({ session }));
    }
  })).catch(() => {});
}
