// Core 3.2.0 (P1 with M2): a page that shows a player of its own keeps the top bar's music chip away while it does, so the
// music never shows twice. The Music tab is already left out by name (chipRules.ts MUSIC_VIEWS); this hook is for the rest:
// the Music page's pinned bar (the media slice's M2) calls `usePlayerChipAwayWhile("music-bar", shown)`, and so can any later
// page with its own player card. Holders are named, so two pages can't release each other's hold.
import { useEffect } from "react";
import { create } from "zustand";

export const usePlayerChipAway = create<{ holders: readonly string[] }>(() => ({ holders: [] }));

/** Keeps the chip away until the returned function is called. */
export function holdPlayerChipAway(who: string): () => void {
  usePlayerChipAway.setState((state) => ({ holders: state.holders.includes(who) ? state.holders : [...state.holders, who] }));
  return () => usePlayerChipAway.setState((state) => ({ holders: state.holders.filter((holder) => holder !== who) }));
}

/** The hook form: the chip stays away while `on` is true and this component is mounted. */
export function usePlayerChipAwayWhile(who: string, on: boolean) {
  useEffect(() => on ? holdPlayerChipAway(who) : undefined, [who, on]);
}
