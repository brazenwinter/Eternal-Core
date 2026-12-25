// Core 3.0.0, the small emulation fixes beside the controllers (Vonn's emulation review, signed off 23 Dec 2026). Rust does
// the work at each launch (src-tauri/src/eternal/emu_launch.rs); these are the switches:
// - Settings › Emulation › Console startup screens (item 9) and Wii Remote in Wii games (item 17, the Nunchuk).
// - Game settings › Emulator › Hardcore achievements (item 6), one switch per game, off by default.
import { useMemo } from "react";
import { errorText, t } from "../../i18n";
import type { PanelRow } from "../../components/PanelList";
import type { Game } from "../../types";
import { toast, useStore } from "../../store";
import { core } from "../coreApi";
import { eternalSettings, setEternal, useEternal } from "../settings";

type Row =
  | { kind: "toggle"; id: string; label: string; detail?: string; value: boolean; set: (value: boolean) => void }
  | { kind: "button"; id: string; label: string; detail?: string; run: () => void }
  | { kind: "group"; label: string };

/** Core 3.3.0: the emulators whose patch lists Core can bring up to date (its own copies only). */
const PATCHED = ["pcsx2", "rpcs3", "xenia"];
/** The switch also covers the patches picked for each original Xbox game (xbased, aster_guards.rs). */
const SWITCHED = [...PATCHED, "xbased"];

/** The newest patch lists, at his press (emu_patches_now): nothing in them is turned on. */
async function patchesNow() {
  toast(t("Getting the newest game patches"), "info");
  try {
    const { done, failed } = await core<{ done: string[]; failed: string[] }>("emu_patches_now");
    if (failed.length) toast(t("{names} couldn't be reached. Try again later", { names: failed.join(", ") }), "warn");
    else toast(done.length ? t("{names} have the newest patches", { names: done.join(", ") }) : t("None of Core's own emulators here use patch lists"), done.length ? "good" : "info");
  } catch (error) { toast(errorText(error), "warn"); }
}

function patchRows(on: boolean): Row[] {
  const has = (presets: string[]) => !!useStore.getState().settings?.aster?.emulatorProfiles?.some((profile) => presets.includes(profile.preset));
  if (!has(SWITCHED)) return [];
  return [
    { kind: "toggle", id: "core-emu-patches", label: t("Game patches by themselves"),
      detail: on ? t("PCSX2, RPCS3 and Xenia get new widescreen and fix lists in the background, and the ones that sharpen the picture start on. Original Xbox games get the widescreen, 720p and 60 or 120 FPS patches that fit your screen")
        : t("Off: patch lists come only when you ask, and an original Xbox game gets only the patches you turn on. Cheats are never turned on for you"),
      value: on, set: (emuPatches) => void setEternal({ emuPatches }) },
    ...(has(PATCHED) ? [{ kind: "button" as const, id: "core-emu-patches-now", label: t("Get the newest game patches now"),
      detail: t("PCSX2, RPCS3 and Xenia. You choose which are on, on each game's Forge page"), run: () => void patchesNow() }] : []),
  ];
}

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
    ...patchRows(prefs.emuPatches),
  ];
}

/** Whether a game's hardcore switch is on, and the change that turns it on or off (kept as a list of game ids). */
export function hardcoreList(list: readonly string[], id: string, on: boolean): string[] {
  const rest = list.filter((entry) => entry !== id);
  return on ? [...rest, id] : rest;
}

const toggle = (on: boolean) => <span aria-hidden="true" className={`switch${on ? " on" : ""}`}><span /></span>;

/** Core 3.3.0: the games that really play with hardcore: their switch is on and none of their cheats is (emu_launch.rs). */
export function useHardcoreGames(): string[] {
  const list = useEternal("hardcoreGames");
  const cheats = useEternal("cheatGames");
  return useMemo(() => list.filter((id) => !cheats.includes(id)), [list, cheats]);
}

/** Game settings › Emulator: the game's hardcore achievements switch (only emulators that count RetroAchievements use it). */
export function useHardcoreRows(game: Game, rom: boolean): PanelRow[] {
  const list = useEternal("hardcoreGames");
  const cheats = useEternal("cheatGames");
  if (!rom) return [];
  // Core 3.3.0 (board T25Cheats): hardcore and cheats exclude each other, with one line why.
  if (cheats.includes(game.id)) {
    const why = t("Off while this game has a cheat on. Turn its cheats off in Forge and hardcore can come back");
    return [{ id: "hardcore", label: t("Hardcore achievements"), detail: why, checked: false, value: toggle(false), run: () => toast(why, "info") }];
  }
  const on = list.includes(game.id);
  return [{
    id: "hardcore", label: t("Hardcore achievements"),
    detail: on ? t("Full RetroAchievements points. Save states and rewind are off for this game") : t("Off: save states and rewind work. Turn on for full points"),
    checked: on, value: toggle(on),
    run: () => void setEternal({ hardcoreGames: hardcoreList(eternalSettings().hardcoreGames, game.id, !on) }),
  }];
}
