// Core 2.1.0, the game page's buttons (Vonn's 2.0.0 tour, board T20Game: "This is a step backwards. The smaller icon
// design was perfect."). 1.4.0's row is back: Aster's own buttons, Play (or Install, Resume, a download's bar) and then
// small icons, the focused one opening out to show its name in Aster's easing. Order: Play, Achievements, Options,
// Forge, Controller. Forge and Controller are icons in that row. Mark as complete, Uninstall and Remove live in the
// Options sheet (options.tsx), which sits right above the trailers row; Close game, Cancel and Manage in Steam stay
// on the row while they apply, as in 1.4.0. Store pages (a game to buy), Game Pass's catalogue, apps and Aster mode
// keep Aster's buttons as they are.
// History: 2.0.0 drew five 168 px tiles here (CoreGameTiles); gone in 2.1.0.
// views/Details.tsx: `coreIconRow(...)` arranges its button list; Aster's own markup draws it.
import type { ReactNode } from "react";
import { t } from "../../i18n";
import { isCatalog, isStoreItem, toast } from "../../store";
import type { Game } from "../../types";
import { useCoreMarks } from "../shell/marks";
import { isSteamUtility } from "../utilities";
import { control, forge } from "./tiles";

type PageAction = { id: string; label: string; icon: ReactNode; primary?: boolean; progress?: number; armed?: boolean; busy?: boolean; run: () => void };

/** Whether this game gets Core's game page (the icon row with Forge and Controller, Options as the sheet): a game of the
 *  player's own, in Core's look. */
export function fiveTilesFor(game: Game | null | undefined, core: boolean): boolean {
  return !!game && core && game.kind !== "app" && !game.site && !isStoreItem(game) && !isCatalog(game) && !isSteamUtility(game);
}

/** The same, as a hook (the page and the Options sheet read it once per render). */
export function useFiveTiles(game: Game | null | undefined): boolean {
  return fiveTilesFor(game, useCoreMarks());
}

const ANVIL = <><path d="M3 7h12c3 0 5-1 6-3H10" /><path d="M3 7c0 3 2 4.5 6 4.5V15l-3 5h12l-3-5v-3.5c2 0 3.5-1.2 3.5-3" /></>;
const PAD = <path d="M8 7h8a4.5 4.5 0 0 1 4.3 3.2l1.2 4.5a2.1 2.1 0 0 1-3.5 2l-2.2-2.1H8.2l-2.2 2.1a2.1 2.1 0 0 1-3.5-2l1.2-4.5A4.5 4.5 0 0 1 8 7Zm0 2v4m-2-2h4m5 1h.1m2.9-2h.1" />;

const SOON = ["{part} isn't in this build.", "{part} isn't wired into this build yet."];
let soonLine = 0;

/** Rows that live in the Options sheet now, not on the page. */
const IN_OPTIONS = new Set(["uninstall", "remove", "core-complete"]);

/**
 * The page's buttons, in place (the list keeps Aster's focus handling): Mark as complete, Uninstall and Remove leave for
 * Options; Forge and Controller follow Options as small icons. Everything else Aster put there stays where it is.
 */
export function coreIconRow<A extends PageAction>(game: Game, actions: A[]) {
  const soon = (part: string) => toast(t(SOON[soonLine++ % SOON.length], { part: t(part) }), "info");
  const kept = actions.filter((action) => !IN_OPTIONS.has(action.id) && action.id !== "core-forge" && action.id !== "core-controller")
    .map((action) => action.id === "options" ? { ...action, label: t("Options") } : action);
  const at = kept.findIndex((action) => action.id === "options");
  const forgeButton = { id: "core-forge", label: t("Forge"), icon: ANVIL, run: () => {
    const open = forge.get()?.openForge;
    if (open) open(game);
    else void forge.load().then((module) => (module?.openForge ? module.openForge(game) : soon("Forge")));
  } } as A;
  const controllerButton = { id: "core-controller", label: t("Controller"), icon: PAD, run: () => {
    const open = control.get()?.openControlFor;
    if (open) open(game);
    else void control.load().then((module) => (module?.openControlFor ? module.openControlFor(game) : soon("Core Control")));
  } } as A;
  kept.splice(at < 0 ? kept.length : at + 1, 0, forgeButton, controllerButton);
  actions.splice(0, actions.length, ...kept);
}
