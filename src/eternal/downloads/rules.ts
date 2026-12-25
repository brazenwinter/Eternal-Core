// Core 2.4.0 (2.3.0 tour, "downloads don't work, stuck on starting"; plan items 6 and 7): the rules behind a Steam
// download row Core started, with no imports so the tests run them as they are. The words live in steamPhase.ts.
// - The row always says what's happening; a waiting step that hasn't changed for 20 seconds offers A to check why.
// - Each row's A does one thing: Start now (queued behind others), try again (held, stopped, no answer), open Steam
//   (only when Steam itself asks), Settings' sign-in, close the game in the way (his press), or check why.
// - Cancel always ends Core's part and removes the row, unless Steam kept the download (then Steam's progress stays).

/** Every step Rust's `core-steam-install` sends (src-tauri/src/eternal/steam_install.rs `Step`). */
export type StepPhase = "steam" | "starting" | "asking" | "accepted" | "app" | "taken" | "disk" | "queued" | "needs_you"
  | "no_answer" | "held" | "restarting" | "blocked" | "stopped" | "sign_in"
  // Core 2.5.0: every byte down, Steam asked to finish installing; Steam is closed (the install finishes once it opens).
  | "downloaded" | "steam_closed"
  // Core 3.3.0 (T25Queue): waiting for its turn in Core's queue, Steam not asked yet; and Steam's agreement open in Core.
  | "line" | "licence";

/** `game`: Core's id for the game in the way (blocked, or 2.5.0: held by a suspended game), so A can close it. */
export type RowStep = { phase: StepPhase; ahead?: number; at: number; game?: string };

/** How long a waiting step may stay the same before the row offers A to check why. */
export const STALE_MS = 20_000;

/** Steps that wait on Steam with nothing for him to press yet. */
const WAITING: ReadonlySet<StepPhase> = new Set(["steam", "starting", "asking", "accepted", "app", "taken", "disk", "restarting"]);

/** A waiting step (or no step at all, `since` the row was first seen) that hasn't changed for 20 s. */
export function isStale(step: RowStep | undefined, now: number, since?: number): boolean {
  if (!step) return since !== undefined && now - since >= STALE_MS;
  if (step.phase === "queued" && !step.ahead) return now - step.at >= STALE_MS;
  return WAITING.has(step.phase) && now - step.at >= STALE_MS;
}

export type RowPress = "start" | "retry" | "open" | "sign_in" | "clear" | "check";

/** What A does on the row now. */
export function rowPress(step: RowStep | undefined, now: number, since?: number): RowPress | undefined {
  if (step?.phase === "queued" && step.ahead) return "start";
  // 2.5.0: a suspended game holds the install: A closes it (his press) and Steam finishes installing.
  if (step?.phase === "held" && step.game) return "clear";
  // 2.5.0: downloaded and waiting on Steam, or Steam closed: A asks Steam again (and starts a closed Steam quietly).
  if (step?.phase === "downloaded" || step?.phase === "steam_closed") return "retry";
  if (step?.phase === "no_answer" || step?.phase === "held" || step?.phase === "stopped") return "retry";
  if (step?.phase === "needs_you") return "open";
  if (step?.phase === "sign_in") return "sign_in";
  if (step?.phase === "blocked") return "clear";
  return isStale(step, now, since) ? "check" : undefined;
}

/** Cancel's answer (steam_install.rs `cancel`): whether the row goes, and which line he hears. */
export function cancelEnd(state: string): { drop: boolean; say: "never" | "removed" | "kept" | "unknown" | "failed" | "asked" } {
  switch (state) {
    // 3.3.0: Core downloads it itself: it stops, its partial files go, and its own "canceled" ends the row.
    case "asked": return { drop: false, say: "asked" };
    case "never": return { drop: true, say: "never" };
    case "removed": return { drop: true, say: "removed" };
    case "kept": return { drop: false, say: "kept" };
    case "unknown": return { drop: true, say: "unknown" };
    // No answer from Core at all: Core's part has still been asked to stop; the row goes, honestly worded.
    default: return { drop: true, say: "failed" };
  }
}
