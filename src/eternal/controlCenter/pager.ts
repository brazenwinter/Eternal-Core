// The right stick on the Control Center (Core 2.0.0, Vonn's scheme, 1.4.0 tour): it turns only the focused
// widget's own pages, left and right, and nothing else. L1/R1 change the Control Center's pages.
//
// A Core widget with pages (the Player card's Speed dial, the Performance widget's overlay levels) registers
// a pager here while its card is on screen; QuickMenu.tsx asks it to turn when the stick moves on that card.
// News and Your games keep Aster's own dots (QuickMenu.tsx).
import { useEffect, useRef } from "react";
import { create } from "zustand";

type Turn = (direction: -1 | 1) => boolean;

const turns = new Map<string, { current: Turn }>();
const usePagers = create<{ ids: string[] }>(() => ({ ids: [] }));

/** Registers `id`'s pages while `on`. `turn` answers false at the first or last page. */
export function useWidgetPager(id: string, on: boolean, turn: Turn) {
  const latest = useRef(turn);
  latest.current = turn;
  useEffect(() => {
    if (!on) return;
    turns.set(id, latest);
    usePagers.setState((state) => state.ids.includes(id) ? state : { ids: [...state.ids, id] });
    return () => {
      if (turns.get(id) !== latest) return;
      turns.delete(id);
      usePagers.setState((state) => ({ ids: state.ids.filter((entry) => entry !== id) }));
    };
  }, [id, on]);
}

/** Whether the widget `id` has pages the right stick can turn. */
export const useWidgetHasPages = (id: string | undefined) => usePagers((state) => !!id && state.ids.includes(id));

/** Turns `id`'s page; undefined when it has none. */
export function turnWidgetPage(id: string | undefined, direction: -1 | 1): boolean | undefined {
  const turn = id ? turns.get(id) : undefined;
  return turn ? turn.current(direction) : undefined;
}
