// Core 3.1.0 (emulation item 4): the pure rules behind Settings › Emulation › Consoles and the game page's Play check
// (readiness.tsx). No imports, so node's tests read them as they are.

export type ReadyState = "ready" | "emulator" | "core" | "bios";

/** The row's value: the state in two words or fewer. */
export function stateLabel(state: ReadyState): string {
  switch (state) {
    case "ready": return "Ready";
    case "emulator": return "No emulator";
    case "core": return "No core";
    case "bios": return "BIOS missing";
  }
}

/** The consoles to check: each once, in the order first seen, DS always (item 4 names it). */
export function consolesToCheck(platforms: ReadonlyArray<string | null | undefined>): string[] {
  const seen = new Set<string>();
  for (const platform of [...platforms, "nds"]) if (platform && !seen.has(platform)) seen.add(platform);
  return [...seen].slice(0, 64);
}

/** "Play · BIOS missing": the button keeps its word and adds the note. */
export function playLabel(play: string, note: string | null): string {
  return note ? `${play} · ${note}` : play;
}

// ---- Core 3.1.0 second wave (board M31Ready): the Consoles list's words ----

/** The word on a console's row: Ready, or what its one button does. */
export function actionLabel(state: ReadyState, rommSetUp: boolean): string {
  switch (state) {
    case "ready": return "Ready";
    case "emulator": case "core": return "Set up";
    case "bios": return rommSetUp ? "Get it" : "What to add";
  }
}

/** The group's line: "14 ready · 3 need something" (or "All 9 ready"). */
export function readySummary(states: readonly ReadyState[]): string {
  const ready = states.filter((state) => state === "ready").length;
  const need = states.length - ready;
  if (!need) return `All ${ready} ready`;
  return `${ready} ready · ${need} ${need === 1 ? "needs" : "need"} something`;
}
