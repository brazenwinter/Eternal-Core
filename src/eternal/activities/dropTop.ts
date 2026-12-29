// Core 3.4.0 (the live slice's report: from the rest of Activities, Down reached the list but Up never went back to
// Tonight's games). The drop's list (shell/CoreActivities.tsx) hands Up at its first row to what sits above it in the box,
// Tonight's games (livetv/ScoreGames.tsx). That block says how many rows it shows (`above`) and whether it holds the focus
// (`focusAbove`); the list bumps `up` and the block takes the focus on its last row. With nothing above, Up stays an edge.
import { create } from "zustand";

export const useDropTop = create<{ above: number; up: number; focusAbove: boolean }>(() => ({ above: 0, up: 0, focusAbove: false }));

/** The block above the list: how many rows it shows now, and whether the focus is in it. */
export function reportDropAbove(rows: number, focused: boolean) {
  const state = useDropTop.getState();
  if (state.above !== rows || state.focusAbove !== focused) useDropTop.setState({ above: rows, focusAbove: focused && rows > 0 });
}

/** Up at the list's first row: true when the block above takes the focus. */
export function handUpToAbove(): boolean {
  const state = useDropTop.getState();
  if (!state.above) return false;
  useDropTop.setState({ up: state.up + 1, focusAbove: true });
  return true;
}
