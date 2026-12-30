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

/** Core 4.0.0 (board M40Strip, X › "Keep this page here / Until you let it go"): the monitor's page he keeps, for this run of
 *  Core (DockHands.tsx sets it on the dock's ask; DockFeed.tsx sends it with the feed, so it stays while the window comes and
 *  goes). null: none. */
export const useDockKept = create<{ page: string | null }>(() => ({ page: null }));

/** Core 4.0.0 (code check N1413): the dock's window says it listens ("core-dock-ready"); each sender sends again at once. */
export const useDockReady = create<{ at: number }>(() => ({ at: 0 }));
