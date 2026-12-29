// Core 2.4.0 (2.3.0 tour, "Pages you left blank": Boot): waking the PC with a game in Quick Resume lands straight on that
// game: its page opens (moon, "Suspended · 2 h ago", A Resume), so one press brings it back. Only when Core is the one
// in front after the wake (no game window over it) and nothing else is open over the page; the newest suspended game
// wins. Called from the wake's boot (shell/CoreBrand.tsx).
import { isAdult } from "../adult/adult"; // Core 3.5.0
import { api } from "../../api";
import { gameById, openGameDetails, useStore } from "../../store";
import { suspendedGames } from "./api";
import { newestFirst } from "./quickResumeRules";

export function landOnSuspendedGame(): void {
  // Core 3.5.0 (adult games, drawing 61): waking the PC stays on Home for an adult game; Quick Resume keeps it.
  const newest = newestFirst(suspendedGames().filter((entry) => !isAdult(entry.id)))[0];
  if (!newest) return;
  const game = gameById(newest.id);
  if (!game) return;
  const state = useStore.getState();
  if (document.hidden || state.overlay || state.gameMenu) {
    api.log("info", `[core:resume] woke with ${game.name} suspended; left as it was (something else is open)`);
    return;
  }
  api.log("info", `[core:resume] woke with ${game.name} suspended: its page opens`);
  if (state.view !== "home" && state.view !== "library") useStore.setState({ view: "home" });
  openGameDetails(game);
}
