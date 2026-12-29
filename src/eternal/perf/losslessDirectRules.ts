// Core 3.5.0 (drawing 49, A13Frames): Lossless Scaling's direct way first. Aster 1.3 runs Lossless Scaling's own library in
// a small process of its own (src-tauri/src/lossless_scaling.rs), so Core knows whether it's on and a new pick shows at
// once; Core's 1.4.0 way (its profile in Settings.xml and its scale key, eternal/lossless.rs) stays for a version Aster
// doesn't know yet, and the card says so. Pure, for the node tests.
import type { LosslessChoice } from "./state";

/** Aster's status of Lossless Scaling for one game (lossless_scaling.rs `Status`). */
export type DirectProfile = { frameGeneration: string; mode: string; multiplier: number; target: number; flowScale: number; scaling: string; autoScale: boolean };
export type DirectStatus = { installed: boolean; supported: boolean; id: string | null; game: string | null; on: boolean; worked: string | null;
  problem: string | null; profile: DirectProfile };

/** The direct way can run: Lossless Scaling's library is there and its version is one Aster knows. */
export const directReady = (status: DirectStatus | null | undefined) => !!status?.installed && !!status.supported;

/** Which way the card says Core uses, and its line. */
export function directLine(status: DirectStatus | null | undefined, installedOldWay: boolean): { way: "direct" | "shortcut" | "none"; line: string } {
  if (directReady(status)) return { way: "direct", line: status!.on ? "Running now · Changes show at once" : "Changes show at once" };
  if (status?.installed || installedOldWay) return { way: "shortcut", line: "This Lossless Scaling version works the old way, with its shortcut" };
  return { way: "none", line: "Lossless Scaling isn't installed" };
}

const SCALERS: Record<LosslessChoice["scaling"], string> = { off: "Off", ls1: "LS1", fsr: "FSR" };

/** The settings Aster's direct way takes for Core's choice, in the order they're sent. `on` also starts it with the game. */
export function directFields(choice: LosslessChoice, on: boolean, current?: DirectProfile): [string, string | number | boolean][] {
  const off = !on || choice.framegen === "off";
  const generation = off ? "Off" : current && current.frameGeneration !== "Off" ? current.frameGeneration : "LSFG4";
  const fields: [string, string | number | boolean][] = [["frameGeneration", generation]];
  if (!off) {
    if (choice.framegen === "adaptive") fields.push(["mode", "ADAPTIVE"], ["target", Math.max(30, Math.min(360, choice.target))]);
    else fields.push(["mode", "FIXED"], ["multiplier", Number(choice.framegen.slice(1)) || 2]);
  }
  fields.push(["flowScale", Math.max(25, Math.min(100, choice.flow))], ["scaling", SCALERS[choice.scaling] ?? "Off"], ["autoScale", on]);
  return fields;
}

/** Aster's notice text for the card running out of memory (lossless_scaling.rs NO_MEMORY). */
export const outOfMemory = (problem: string | null | undefined) => !!problem && /memory/i.test(problem);

/** The figures under the panel: the game's own frame rate, what reaches the TV, the added delay (an estimate). */
export function shownFps(gameFps: number | null | undefined, choice: LosslessChoice): number | null {
  if (!gameFps || gameFps <= 0) return null;
  if (choice.framegen === "off") return Math.round(gameFps);
  if (choice.framegen === "adaptive") return choice.target;
  return Math.round(gameFps * (Number(choice.framegen.slice(1)) || 1));
}

/** The steps of the X sheet's rows (A steps each, live). */
export const FRAME_STEPS: LosslessChoice["framegen"][] = ["x2", "x3", "x4", "adaptive"];
export const FLOW_STEPS = [25, 50, 75, 100];
export const SCALING_STEPS: LosslessChoice["scaling"][] = ["off", "ls1", "fsr"];
export const nextOf = <T,>(list: readonly T[], now: T): T => list[(list.indexOf(now) + 1) % list.length];
