// Core 3.0.0, the small emulation fixes beside the controllers (Vonn's emulation review, signed off 23 Dec 2026). Rust does
// the work at each launch (src-tauri/src/eternal/emu_launch.rs); these are the switches:
// - Settings › Emulation › Console startup screens (item 9) and Wii Remote in Wii games (item 17, the Nunchuk).
// - Game settings › Emulator › Hardcore achievements (item 6), one switch per game, off by default.
import { t } from "../../i18n";
import type { PanelRow } from "../../components/PanelList";
import type { Game } from "../../types";
import { eternalSettings, setEternal, useEternal } from "../settings";

type Row =
  | { kind: "toggle"; id: string; label: string; detail?: string; value: boolean; set: (value: boolean) => void }
  | { kind: "group"; label: string };

/** The two Emulation switches, after the shortcuts and sources. */
export function emuFixRows(): Row[] {
  const prefs = eternalSettings();
  return [
    { kind: "group", label: t("Consoles") },
    { kind: "toggle", id: "core-emu-intros", label: t("Console startup screens"),
      detail: prefs.consoleIntros
        ? t("PS2's startup screen before each game, and GameCube's when your own IPL.bin is in Dolphin's GC folder")
        : t("Games start straight away"),
      value: prefs.consoleIntros, set: (consoleIntros) => void setEternal({ consoleIntros }) },
    { kind: "toggle", id: "core-emu-wii-remote", label: t("Wii Remote in Wii games"),
      detail: prefs.wiiRealRemote
        ? t("A Wii Remote that's on through the DolphinBar (mode 4) plays as the real thing, Nunchuk included. A controller takes over when no remote is on")
        : t("A controller always plays as the Wii Remote"),
      value: prefs.wiiRealRemote, set: (wiiRealRemote) => void setEternal({ wiiRealRemote }) },
  ];
}

/** Whether a game's hardcore switch is on, and the change that turns it on or off (kept as a list of game ids). */
export function hardcoreList(list: readonly string[], id: string, on: boolean): string[] {
  const rest = list.filter((entry) => entry !== id);
  return on ? [...rest, id] : rest;
}

const toggle = (on: boolean) => <span aria-hidden="true" className={`switch${on ? " on" : ""}`}><span /></span>;

/** Game settings › Emulator: the game's hardcore achievements switch (only emulators that count RetroAchievements use it). */
export function useHardcoreRows(game: Game, rom: boolean): PanelRow[] {
  const list = useEternal("hardcoreGames");
  if (!rom) return [];
  const on = list.includes(game.id);
  return [{
    id: "hardcore", label: t("Hardcore achievements"),
    detail: on ? t("Full RetroAchievements points. Save states and rewind are off for this game") : t("Off: save states and rewind work. Turn on for full points"),
    checked: on, value: toggle(on),
    run: () => void setEternal({ hardcoreGames: hardcoreList(eternalSettings().hardcoreGames, game.id, !on) }),
  }];
}
