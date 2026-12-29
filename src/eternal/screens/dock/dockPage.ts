// Core 3.4.0 (board M34Bar, "With the monitor on, only the cover"): which page the dock draws now, for the top bar's music
// indicator (music/chip/PlayerChip.tsx). DockFeed.tsx sets it each time it builds the feed; null while the dock draws nothing.
import { create } from "zustand";
import type { DockPage } from "./rules.ts";

export const useDockPage = create<{ page: DockPage | null }>(() => ({ page: null }));

/** Core 3.5.0 (tour 3, board T34Dock): the controllers on the monitor now (their player numbers), from Rust's
 *  "core-controller-screen" (controllerScreen.ts). With one there the dock shows at once, beside a game too. */
export const useDockHands = create<{ players: number[] }>(() => ({ players: [] }));

/** Pure: the players on the monitor after one move Rust reported. */
export function playersAfter(players: readonly number[], moved: { player: number; screen: string; stays?: boolean; all?: boolean }): number[] {
  if (moved.all) return [];
  const others = players.filter((player) => player !== moved.player);
  return moved.screen === "monitor" && !moved.stays ? [...others, moved.player] : others;
}
