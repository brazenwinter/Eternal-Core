// Core 3.4.0 (his 3.3.0 tour, items 13 and 14; board M34FrameGen): one Frame generation tile for both kinds. Pure rules here,
// so the node tests can read them; the tile itself is in controlCenter/perfTiles.tsx.
//
// - A steps through Off, OptiScaler and Lossless Scaling (x2, x3), and only through what works in this game.
// - OptiScaler's kind is offered only in a PC game that loads DirectX 12 and has no anti-cheat (its makers' own rule).
// - Emulated games show Lossless Scaling only.
// - Turning one on turns the other off: the two never stack (as in 3.3.0's menus).

export type FrameGenStep = "off" | "opti" | "x2" | "x3";
/** What the tile knows about the game. `optiFrames` is OptiScaler's saved frame generation for it (off when none). */
export type FrameGenFacts = {
  emulated: boolean;
  dx12: boolean | null | undefined;
  antiCheat: boolean;
  /** Core found the game's program, so OptiScaler can go beside it. */
  optiSupported: boolean;
  losslessInstalled: boolean;
};

/** The steps the tile offers for this game, Off first. */
export function frameGenSteps(facts: FrameGenFacts): FrameGenStep[] {
  const steps: FrameGenStep[] = ["off"];
  if (!facts.emulated && facts.dx12 === true && !facts.antiCheat && facts.optiSupported) steps.push("opti");
  if (facts.losslessInstalled) steps.push("x2", "x3");
  return steps;
}

/** The step showing now, from the saved choices: OptiScaler's frames, else Lossless Scaling's mode while the game is on its list. */
export function frameGenNow(optiFrames: string | undefined, losslessOn: boolean, losslessMode: string): FrameGenStep | "x4" | "adaptive" {
  if (optiFrames && optiFrames !== "off") return "opti";
  if (losslessOn && losslessMode !== "off") return losslessMode as "x2" | "x3" | "x4" | "adaptive";
  return "off";
}

/** The next step after `now` (a mode the tile doesn't list, like x4 set in the menu, goes to Off). */
export function frameGenNext(steps: readonly FrameGenStep[], now: string): FrameGenStep {
  const at = steps.indexOf(now as FrameGenStep);
  if (at < 0) return "off";
  return steps[(at + 1) % steps.length];
}

/** Core 3.4.0 (tour 14): OptiScaler's files can't leave a game that is open (Windows holds dxgi.dll), which failed six times on
 *  his tour with a notice each. While the game is open (playing or suspended) the removal waits for it to close; said once. */
export function removalWaits(gameId: string, open: readonly string[]): boolean { return open.includes(gameId); }

/** The games whose waiting removal can run now: on the list and no longer open. */
export function removalsDue(waiting: readonly string[], open: readonly string[]): string[] {
  return waiting.filter((id) => !open.includes(id));
}
