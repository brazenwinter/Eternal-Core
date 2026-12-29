// Core 3.0.0 (review R3): bringing Forge Legacy's mods over, from Forge's first-open question or from Settings ›
// Library › "Bring over Forge Legacy's mods again". Rust (src-tauri/src/eternal/forge/legacy.rs) reads the newest copy of
// Forge Legacy's list (only its `installed` records; the Nexus key is never parsed, held, logged or copied), matches by
// install folder, known games, Forge Legacy's own name rules and the files themselves, and logs the games it couldn't
// match by name. Those come back here and open the "pick the game" sheet (LegacyLeftovers.tsx).
import { useEffect } from "react";
import { create } from "zustand";
import { isTauri } from "../../api";
import { t } from "../../i18n";
import { toast, useStore } from "../../store";
import type { Game } from "../../types";
import { reportProblem } from "../notices/problem";
import { forge, refreshOverview, type LegacyGame, type LegacyLeftover } from "./api";

/** The library as the import sees it: installed games with a folder, never apps. */
export function legacyLibrary(games: Game[] = useStore.getState().games): LegacyGame[] {
  return games.filter((entry) => entry.installed && entry.installDir && entry.kind !== "app")
    .map((entry) => ({ id: entry.id, name: entry.name, dir: entry.installDir ?? null,
      appid: entry.steamAppId ?? (entry.source === "steam" ? Number(entry.sourceId) || null : null) }));
}

type LegacyState = {
  /** Forge Legacy's list is on this PC (null: not asked yet). */
  found: boolean | null;
  busy: boolean;
  /** The games still to pick for, while the sheet is open. */
  leftovers: LegacyLeftover[];
  open: boolean;
};

export const useForgeLegacy = create<LegacyState>(() => ({ found: null, busy: false, leftovers: [], open: false }));

/** Asks Rust once whether Forge Legacy's list is on this PC (for the Settings row). */
export function checkForgeLegacy() {
  if (!isTauri || useForgeLegacy.getState().found !== null) return;
  useForgeLegacy.setState({ found: false });
  void forge.legacy().then((state) => useForgeLegacy.setState({ found: state.found }),
    (error) => reportProblem({ area: "forge", what: t("Couldn't look for Forge Legacy's mods"), why: t("Core's Forge didn't answer"), error }));
}

export function openLegacyLeftovers(leftovers: LegacyLeftover[]) {
  if (leftovers.length) useForgeLegacy.setState({ leftovers, open: true });
}

/** Runs the import and says what happened; the games it couldn't match open the pick sheet. */
export async function runLegacyImport(again: boolean): Promise<boolean> {
  if (useForgeLegacy.getState().busy) return false;
  useForgeLegacy.setState({ busy: true });
  try {
    const result = await forge.legacyImport(legacyLibrary());
    const leftovers = result.leftovers ?? result.unmatched.map((domain) => ({ domain, mods: 0 }));
    const brought = result.mods
      ? t("Brought over {mods} mods for {games} games from Forge Legacy.", { mods: result.mods, games: result.games })
      : again ? t("Nothing new to bring over from Forge Legacy.") : t("Forge Legacy had no placed mods for games in your library.");
    const left = leftovers.length === 1 ? t("One game needs you to pick it.") : leftovers.length ? t("{n} games need you to pick them.", { n: leftovers.length }) : "";
    toast(`${brought}${left ? ` ${left}` : ""}`, leftovers.length ? "info" : "good");
    openLegacyLeftovers(leftovers);
    // Core 3.4.0 (code check note): the tiles learn of the new mods, so launch checks and sessions see them at once.
    void refreshOverview();
    return true;
  } catch (error) {
    reportProblem({ area: "forge", what: t("Forge Legacy's mods weren't brought over"),
      why: t("Core couldn't read Forge Legacy's list of placed mods"), action: { label: t("Try again"), run: () => runLegacyImport(again) }, error });
    return false;
  } finally {
    useForgeLegacy.setState({ busy: false });
  }
}

/** A readable name for a Nexus game slug ("baldursgate3" stays as it is; "stardew-valley" → "stardew valley"). */
export function slugName(domain: string): string {
  return domain.replace(/[-_]+/g, " ").trim();
}

/** Library games, best guesses for a slug first (its letters in the name), then A to Z. */
export function pickOrder(domain: string, games: LegacyGame[]): LegacyGame[] {
  const key = domain.toLowerCase().replace(/[^a-z0-9]/g, "");
  const norm = (name: string) => name.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");
  const score = (game: LegacyGame) => {
    const name = norm(game.name);
    if (!name || !key) return 0;
    if (name === key) return 3;
    if (name.includes(key) || key.includes(name)) return 2;
    return name.slice(0, 4) === key.slice(0, 4) ? 1 : 0;
  };
  return [...games].sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name));
}

/** The pick sheet's choice: brings that game's mods over and takes it off the list. */
export async function assignLeftover(domain: string, game: LegacyGame): Promise<void> {
  try {
    const taken = await forge.legacyAssign(domain, game);
    toast(taken === 1 ? t("Brought over 1 mod for {game}.", { game: game.name }) : t("Brought over {n} mods for {game}.", { n: taken, game: game.name }), "good");
    const leftovers = useForgeLegacy.getState().leftovers.filter((left) => left.domain !== domain);
    useForgeLegacy.setState({ leftovers, open: leftovers.length > 0 });
    void refreshOverview();
  } catch (error) {
    reportProblem({ area: "forge", what: t("{game}'s mods weren't brought over", { game: game.name }),
      why: t("Forge Legacy's list or the game's folder couldn't be read"), action: { label: t("Try again"), run: () => assignLeftover(domain, game) }, error });
  }
}

/** Settings › Library: "Bring over Forge Legacy's mods again", shown once Rust says Forge Legacy's list is on this PC. */
export function forgeLegacyRows() {
  const { found, busy, leftovers } = useForgeLegacy.getState();
  if (!found) return [];
  return [{ kind: "group" as const, label: t("Forge Legacy") }, {
    kind: "button" as const, id: "core-forge-legacy-again", label: t("Bring over Forge Legacy's mods again"),
    detail: t("Reads only its list of placed mods, never its Nexus key. Mods already here stay; games Core can't tell apart ask you to pick."),
    value: busy ? t("Bringing them over") : leftovers.length ? t("{n} to pick", { n: leftovers.length }) : undefined,
    run: () => { if (useForgeLegacy.getState().leftovers.length && !busy) openLegacyLeftovers(useForgeLegacy.getState().leftovers); else void runLegacyImport(true); },
  }];
}

/** Settings' watch (devices/controllers.tsx useCoreDevices): re-render on the import's state, look for the list on open. */
export function useForgeLegacySettings(active: boolean, category: string) {
  useForgeLegacy((state) => state.found);
  useForgeLegacy((state) => state.busy);
  useForgeLegacy((state) => state.leftovers);
  useEffect(() => { if (active && category === "library") checkForgeLegacy(); }, [active, category]);
}
