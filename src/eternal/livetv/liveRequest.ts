// Core 3.4.0 (M34Score, M34Tip): open a game in Live TV from anywhere (the score in Activities, a game notice). The Streaming
// tab opens its Live TV section when `at` moves (one hook in StreamingTab.tsx); Live TV then finds the game by its teams and
// plays its best working channel, or shows Sports when the guide doesn't have it.
import { create } from "zustand";
import { useStore } from "../../store";

export const useLiveRequest = create<{ at: number; teams: string[]; handled: number }>(() => ({ at: 0, teams: [], handled: 0 }));

/** Opens Stremio › Live TV on the game these teams play (team ids, "nba:pistons"); none: Sports. */
export function openLiveGame(teams: string[]) {
  useLiveRequest.setState({ at: Date.now(), teams });
  useStore.setState({ view: "streaming", overlay: null, detailsId: null });
}
