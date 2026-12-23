// Core 1.4.0: the game page's rows in Settings (added by one line each in src/eternal/settingsRows.ts).
// Library: skip launchers that are only a menu. Emulation: save before closing, and box art (style and region).
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../../api";
import { errorText, t } from "../../i18n";
import { toast, useStore } from "../../store";
import { useCoreSecrets } from "../coreApi";
import { STEAMGRID_FLOW } from "./steamGridKey";
import { gamePref, setGamePrefs, type GamePrefs } from "./prefs";
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed

type Row =
  | { kind: "toggle"; id: string; label: string; detail?: string; value: boolean; set: (value: boolean) => void }
  | { kind: "button"; id: string; label: string; detail?: string; value?: string; run: () => void;
      choices?: { selected: string; options: { id: string; label: string }[]; choose: (value: string) => void } }
  | { kind: "group"; label: string };

const save = (change: Partial<GamePrefs>) => void setGamePrefs(change).catch((error) => toast(errorText(error), "warn"));

export function gameLibraryRows(): Row[] {
  return [{
    // 2.1.0 (2.0.0 tour): one switch for every game; the launchers that can't be skipped stay hidden under Warp.
    kind: "toggle", id: "core-skip-launchers", label: t("Skip launchers before the game starts (when possible)"),
    detail: t("Goes straight to the game wherever its launcher is only a menu. The ones a game needs (EA, Ubisoft, Rockstar, Battle.net, anti-cheat) still open, out of sight under Warp until the game appears."),
    value: gamePref("skipLaunchers"), set: (skipLaunchers) => save({ skipLaunchers }),
  }];
}

const STYLES = [["clean", "Core's banner over clean art"], ["scan", "Box scans as they are"]] as const;
const REGIONS = [["na", "North America"], ["eu", "Europe"], ["jp", "Japan"], ["world", "World"]] as const;

/** Sends the region to the library scan (src-tauri/src/eternal/boxart.rs), which reads it at its next run. */
export function syncBoxArtRegion() {
  if (!isTauri) return;
  void invoke("plugin:eternal|boxart_region_set", { region: gamePref("boxArtRegion") }).catch(quiet("settings", "the box art region didn't reach Rust"));
}

export function gameEmulationRows(setFlow?: (flow: string) => void): Row[] {
  // 2.5.0: his own SteamGridDB key, kept in Windows' Credential Manager (game/steamGridKey.tsx). Artwork's key still counts.
  const coreKey = useCoreSecrets.getState().set.includes("steamgriddb-key");
  const artworkKey = !!useStore.getState().settings?.steamgriddbKey?.trim();
  return [
    { kind: "group", label: t("Box art") },
    { kind: "button", id: "core-boxart-style", label: t("Box art"), detail: t("Clean art, with no rating marks, needs a SteamGridDB key (below). Without one, each game shows its whole box, with its own banner."),
      run: () => {}, choices: { selected: gamePref("boxArtStyle"), options: STYLES.map(([id, label]) => ({ id, label: t(label) })),
        choose: (value) => save({ boxArtStyle: value === "scan" ? "scan" : "clean" }) } },
    { kind: "button", id: "core-boxart-region", label: t("Box art region"), detail: t("One region for every box. New covers arrive with the next library scan."),
      run: () => {}, choices: { selected: gamePref("boxArtRegion"), options: REGIONS.map(([id, label]) => ({ id, label: t(label) })),
        choose: (value) => {
          const region = REGIONS.find(([id]) => id === value)?.[0];
          if (!region) return;
          void setGamePrefs({ boxArtRegion: region }).then(syncBoxArtRegion, (error) => toast(errorText(error), "warn"));
        } } },
    ...(setFlow ? [{ kind: "button" as const, id: "core-boxart-key", label: t("SteamGridDB key"),
      value: coreKey ? t("Saved") : artworkKey ? t("Artwork's key") : undefined,
      detail: t("Your own free key. With it, clean art replaces box scans wherever SteamGridDB has it. Kept in Windows' Credential Manager."),
      run: () => setFlow(STEAMGRID_FLOW) }] : []),
    { kind: "group", label: t("Closing a game") },
    { kind: "toggle", id: "core-save-before-close", label: t("Save before closing"),
      detail: t("Takes a save state first when you close an emulator from Core (RetroArch, Dolphin, PCSX2, DuckStation, PPSSPP, mGBA)."),
      value: gamePref("saveBeforeClose"), set: (saveBeforeClose) => save({ saveBeforeClose }) },
  ];
}
