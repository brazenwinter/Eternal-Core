// Core 3.0.0 (M5): the controller run-through's plan and judging, pure (no screen, no store), so CI runs them
// (runThrough.test.mjs). The run itself is ./runThrough.ts.
import type { Action } from "../../input";

/** One press of the run and what it should do. `opens`: the press is meant to open something (a sheet, search) that the
 *  next B closes. `pair`: the press moves away and the next one comes back (L1 then R1). */
export type RunPress = { press: Action; opens?: boolean; pair?: boolean };

/** The presses on every page, in order (the review's list, less A). */
export const RUN_PRESSES: readonly RunPress[] = [
  { press: "down" }, { press: "right" }, { press: "up" }, { press: "left" },
  { press: "x", opens: true }, { press: "menu", opens: true }, { press: "y", opens: true },
  { press: "rb", pair: true }, { press: "lb", pair: true },
];

/** Pages that take no part: the run starts and ends on Settings, and the stores and sign-in pages load other sites. */
export const RUN_SKIPS: ReadonlySet<string> = new Set(["settings", "xboxstore", "gamepass", "steam", "spotify", "youtubeMusic"]);

/** Pure: the tabs the run visits, in Orbit's order. */
export function runThroughPlan(tabs: readonly string[]): string[] {
  return tabs.filter((tab) => !RUN_SKIPS.has(tab));
}

/** What the run reads before and after each press. `focus`: "ok", "lost" (nothing focused), "nothing" (focused element with
 *  no size) or "offscreen". `opened`: how many sheets and dialogs are up. `key`: where focus is, so a move can be seen. */
export type Probe = { view: string; overlay: string | null; opened: number; focus: "ok" | "lost" | "nothing" | "offscreen"; key: string; errors: number };

/** Pure: what went wrong with one press, or undefined. `handled`: a layer in input.ts took the press. */
export function judgePress(step: RunPress, handled: boolean, before: Probe, after: Probe): string | undefined {
  if (after.errors > before.errors) return "the page threw an error";
  if (after.focus === "lost") return "focus was lost";
  if (after.focus === "nothing") return "focus landed on nothing";
  if (!handled) return "the button does nothing here";
  if (step.press === "rb" || step.press === "lb") return after.view === before.view ? undefined : "L1/R1 left the page";
  return undefined;
}

/** Pure: after B closed what a press opened, whether things are back as they were. */
export function judgeBack(start: Probe, after: Probe): string | undefined {
  if (after.view !== start.view) return "B left the page instead of closing what opened";
  if (after.opened > start.opened || (after.overlay ?? null) !== (start.overlay ?? null)) return "B didn't close what opened";
  if (after.focus !== "ok") return `focus after B: ${after.focus}`;
  return undefined;
}

/** Pure: whether a press changed anything the run can see. */
export const changed = (a: Probe, b: Probe) => a.view !== b.view || a.overlay !== b.overlay || a.opened !== b.opened || a.key !== b.key;
