// Core 3.1.0 (emulation item 10): the pure rules of the Change disc row (discs.tsx). No imports, for node's tests.

export type DiscState = { discs: number; current: number; way: "retroarch" | "duckstation" | "dolphin" | "none"; line: string };

/** Core can put the next disc in itself (RetroArch's command port, DuckStation's own shortcut). */
export function canChange(state: DiscState): boolean {
  return state.way === "retroarch" || state.way === "duckstation";
}

/** The row's value: which disc is in, where Core knows. */
export function discValue(state: DiscState): string | undefined {
  return canChange(state) ? `${state.current}/${state.discs}` : undefined;
}
