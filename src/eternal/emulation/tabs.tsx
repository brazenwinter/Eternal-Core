// Core 1.4.0, the Emulation tab's tabs (board T14Emulation, signed off 20 Dec): Favorites always there, a new
// Installed tab (only games on this PC, so RomM's tiles stay out), and an order the player chooses. Moving a tab
// works like Manage tabs: Sort and filter (X) › Move this tab picks the current tab up, L1 and R1 (or left and
// right) slide it one place, A keeps it there and B puts it back. While it moves the games wait behind, dimmed.
// Written for any tab set (Library.tsx passes "emulation"); the order is kept per set in Core's settings.
import { useEffect, useLayoutEffect, useRef } from "react";
import { create } from "zustand";
import { useHints } from "../../components/Hints";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import type { Game } from "../../types";
import { isRommServerGame } from "../romm/rommLibrary";
import { eternalSettings, setEternal } from "../settings";
import "./emulation.css";
import { DUR, EASE } from "../look/motion";
import { consolePick } from "./consolePage"; // Core 3.1.0
import { noteArcade } from "./arcade";
import { hasShadPs4 } from "./readiness";

type TabSet = "emulation";
type Tab = { id: string; label: string; games: Game[]; signIn: never[] | string[]; console?: string };

type MoveState = { set: TabSet | null; moving: string | null; draft: string[] | null; shown: Partial<Record<TabSet, string[]>> };
export const useTabMove = create<MoveState>(() => ({ set: null, moving: null, draft: null, shown: {} }));

const savedOrder = (set: TabSet): string[] => eternalSettings().tabOrders[set] ?? [];

/** `natural` in the saved order; a tab the saved order doesn't know (a new console) keeps its place after its
 *  natural neighbour. */
export function orderTabs(natural: readonly string[], saved: readonly string[]): string[] {
  const known = new Set(natural);
  const ordered = saved.filter((id, at) => known.has(id) && saved.indexOf(id) === at);
  natural.forEach((id, at) => {
    if (ordered.includes(id)) return;
    let before = at - 1;
    while (before >= 0 && !ordered.includes(natural[before])) before--;
    ordered.splice(before < 0 ? 0 : ordered.indexOf(natural[before]) + 1, 0, id);
  });
  return ordered;
}

function arrange<T extends { id: string }>(list: T[], order: readonly string[]): T[] {
  const by = new Map(list.map((entry) => [entry.id, entry]));
  return order.flatMap((id) => by.get(id) ?? []);
}

/** The Emulation tab's collections: Aster's All games and consoles, Favorites always, Installed after it, in
 *  the saved order (or the draft while a tab moves). */
export function coreEmulationCollections<T extends Tab>(asters: T[], every: Game[], draft: readonly string[] | null): T[] {
  // Core 3.3.0 (board T25Systems): a game both MAME and FinalBurn Neo have shows once, in every tab.
  const { hidden } = noteArcade(every);
  const once = (games: Game[]) => hidden.size ? games.filter((game) => !hidden.has(game.id)) : games;
  const emulated = once(every);
  const list = hidden.size ? asters.map((entry) => ({ ...entry, games: once(entry.games) })) : asters;
  const all = list.find((entry) => entry.id === "emulation:all");
  const favorites = list.find((entry) => entry.id === "emulation:fav")
    ?? { ...(all ?? list[0]), id: "emulation:fav", label: "Favorites", games: emulated.filter((game) => game.favorite), signIn: [] } as unknown as T;
  const installed = { ...(all ?? list[0]), id: "emulation:installed", label: "Installed",
    games: emulated.filter((game) => !isRommServerGame(game)), signIn: [] } as unknown as T;
  // Core 3.1.0 (board M31Console): each console's tab shows what its page's chip picked (consolePage.tsx), and PS4
  // has its tab, with its page's setup card, once shadPS4 is set up and before Core finds its first game.
  const rest = list.filter((entry) => entry.id !== "emulation:all" && entry.id !== "emulation:fav")
    .map((entry) => entry.console ? { ...entry, games: consolePick(entry.console, entry.games) } : entry);
  if (!rest.some((entry) => entry.console === "ps4") && hasShadPs4())
    rest.push({ ...(all ?? list[0]), id: "emulation:ps4", label: "Sony PlayStation 4", console: "ps4", games: consolePick("ps4", []), signIn: [] } as unknown as T);
  const natural = [...(all ? [all] : []), favorites, installed, ...rest];
  return arrange(natural, draft ?? orderTabs(natural.map((entry) => entry.id), savedOrder("emulation")));
}

/** The draft order while one of this set's tabs moves, for the collections' memo. */
export function useCoreTabDraft(set: TabSet | null): string[] | null {
  return useTabMove((state) => set && state.set === set ? state.draft : null);
}

/** Sort and filter › Move this tab: picks up the tab `id` of its set. */
export function startTabMove(id: string) {
  const set: TabSet | null = id.startsWith("emulation:") ? "emulation" : null;
  const shown = set ? useTabMove.getState().shown[set] : undefined;
  if (!set || !shown?.includes(id) || shown.length < 2) return false;
  useTabMove.setState({ set, moving: id, draft: [...shown] });
  return true;
}

const tabElement = (id: string) => document.querySelector<HTMLElement>(`.section-ribbon-outlet .filter[data-filter-tab="${CSS.escape(id)}"]`);

/**
 * The move itself, for the tab set's view: remembers which tabs it shows (so Move this tab starts from what's
 * on screen), takes the pad while a tab moves, lifts the moving tab and slides the others past it.
 */
export function useCoreTabMover(set: TabSet | null, ids: readonly string[], active: boolean) {
  const key = ids.join("|");
  useEffect(() => {
    if (set) useTabMove.setState((state) => ({ shown: { ...state.shown, [set]: [...ids] } }));
  }, [set, key]); // eslint-disable-line react-hooks/exhaustive-deps -- the ids by value
  const moving = useTabMove((state) => set && state.set === set ? state.moving : null);
  const draft = useTabMove((state) => set && state.set === set ? state.draft : null);
  const live = !!set && active && !!moving && !!draft;
  // Leaving the tab (another view, a pop-up over it) puts the tab back where it was.
  useEffect(() => { if (set && !active && moving) useTabMove.setState({ set: null, moving: null, draft: null }); }, [set, active, moving]);

  // Where each tab was drawn before a step, to slide it from there (0.2 s, as in Manage tabs).
  const drawn = useRef<Map<string, number> | null>(null);
  const measure = () => new Map(ids.map((id) => [id, tabElement(id)?.getBoundingClientRect().left ?? 0]));
  useLayoutEffect(() => {
    if (!set) return;
    document.documentElement.toggleAttribute("data-core-tab-moving", live);
    for (const id of ids) {
      const element = tabElement(id);
      if (!element) continue;
      // An attribute React doesn't own, so the ribbon's own class changes leave it alone.
      element.toggleAttribute("data-core-tab-lifted", live && id === moving);
    }
    const before = drawn.current;
    drawn.current = null;
    if (!before || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const id of ids) {
      const element = tabElement(id);
      const was = before.get(id);
      if (!element || was == null) continue;
      const shift = was - element.getBoundingClientRect().left;
      if (Math.abs(shift) > .5) element.animate([{ translate: `${shift}px 0` }, { translate: "0 0" }], { duration: DUR.base, easing: EASE.std });
    }
  });
  useEffect(() => () => { if (set) document.documentElement.removeAttribute("data-core-tab-moving"); }, [set]);

  const finish = (keep: boolean) => {
    const state = useTabMove.getState();
    if (keep && state.draft && set) void setEternal({ tabOrders: { ...eternalSettings().tabOrders, [set]: state.draft } });
    useTabMove.setState({ set: null, moving: null, draft: null });
  };
  const step = (by: number) => {
    const state = useTabMove.getState();
    if (!state.draft || !state.moving) return "edge" as const;
    const at = state.draft.indexOf(state.moving);
    const to = at + by;
    if (at < 0 || to < 0 || to >= state.draft.length) return "edge" as const;
    const next = state.draft.slice();
    [next[at], next[to]] = [next[to], next[at]];
    drawn.current = measure();
    useTabMove.setState({ draft: next });
  };
  useInput((action, repeat) => {
    // Core 2.3.0 (the 22 Dec control rules): the D-pad moves what's picked up (L1/R1 stay the tabs' own buttons).
    if (action === "left") return step(-1);
    if (action === "right") return step(1);
    if (action === "a") return repeat ? "silent" : finish(true);
    if (action === "b") return finish(false);
    return "silent";
  }, Layer.modal, live);
  useHints([["dpadx", "Move"], ["a", "Keep here"], ["b", "Put back"]], Layer.modal, live);
}

/** Sort and filter's first row on a tab that can move. */
export function moveTabRow(id: string, close: () => void) {
  const set = id.startsWith("emulation:") ? "emulation" : null;
  const shown = set ? useTabMove.getState().shown[set] ?? [] : [];
  if (!set || shown.length < 2 || !shown.includes(id)) return null;
  return {
    id: "core-move-tab", label: t("Move this tab"), value: t("The D-pad moves it"), detail: t("Pick it up, then slide it along"),
    run: () => { close(); window.setTimeout(() => startTabMove(id), 0); },
  };
}
