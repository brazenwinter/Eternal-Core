// The Steam store's Wishlist tab: the player's wishlist from Steam (src-tauri/src/eternal/wishlist.rs),
// shown with Aster's own store grid. Read when the store opens, then kept for 15 minutes.
// Core 2.5.0 (the 2.4.0 review: "After adding to your wishlist, the button likely still says Wishlist"): read again
// whenever Core's store window closes (afterBuy.ts), and the ids on it are one small store the game page's button reads.
import { useEffect, useState } from "react";
import { create } from "zustand";
import type { Game } from "../types";
import type { Mode } from "../views/Browse";
import { steamWishlist } from "./coreApi";

const KEEP = 15 * 60_000;
let kept: { at: number; games: Game[] } | null = null;

/** The app ids on his wishlist as last read (empty until the first read). */
export const useWishlistIds = create<{ ids: Set<number>; at: number }>(() => ({ ids: new Set(), at: 0 }));

function keep(found: Game[]) {
  kept = { at: Date.now(), games: found };
  useWishlistIds.setState({ ids: new Set(found.flatMap((game) => game.steamAppId ? [game.steamAppId] : [])), at: kept.at });
}

/** Reads the wishlist again now (the store window closed); the pages showing it redraw. */
export async function refreshWishlist() {
  try { keep(await steamWishlist()); }
  catch (error) { console.warn("[core] wishlist", error); }
}

export function useWishlistMode(active: boolean): Mode | null {
  const [games, setGames] = useState<Game[] | null>(kept?.games ?? null);
  const at = useWishlistIds((state) => state.at);
  useEffect(() => { if (kept && at) setGames(kept.games); }, [at]);
  useEffect(() => {
    if (!active || (kept && Date.now() - kept.at < KEEP)) return;
    let live = true;
    void steamWishlist().then((found) => {
      keep(found);
      if (live) setGames(found);
    }).catch((error) => console.warn("[core] wishlist", error));
    return () => { live = false; };
  }, [active]);
  return games?.length ? { id: "wishlist", label: "Wishlist", games } : null;
}
