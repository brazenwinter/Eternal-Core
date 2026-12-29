// Core 3.4.0 (Core's own update notice, build-notes 25 Dec 11:47 PM ET): the pure rules, tested on their own.

/** How often Core looks for a new version while it runs. */
export const CHECK_EVERY_MS = 4 * 3600_000;
/** A gap this long between two ticks of a one-minute timer means the PC slept. */
export const SLEPT_GAP_MS = 3 * 60_000;
/** After a wake, the look waits for the network and then this long more. */
export const AFTER_WAKE_MS = 30_000;

/** What happens with a version found: shown now, held until the game closes, or nothing (already told). Pure. */
export function noticePlan(input: { version: string | null; toldFor: string | null; gameRunning: boolean }): "show" | "hold" | "none" {
  if (!input.version || input.version === input.toldFor) return "none";
  return input.gameRunning ? "hold" : "show";
}

/** Whether a tick came so late after the last one that the PC slept in between. Pure. */
export const sleptBetween = (last: number, now: number) => now - last >= SLEPT_GAP_MS;
