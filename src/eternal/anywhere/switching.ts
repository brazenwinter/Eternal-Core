// Core 3.2.0 join: one "suspend the game in front, then open another" at a time. The TV's voice panel (controls/VoicePanel.tsx,
// "Suspend X and open Y?") and the phone (anywhere.ts, "Shall I suspend it first?") can both say yes to the same switch. Without
// this, both would suspend the same game and both would launch the new one. Whoever claims first does it; the other is told
// things have changed. The claim lasts until the launch has started, plus a little while for the new game to show as running.
// Plain TypeScript (no imports), so it can be tested with node.

/** How long after a switch ends the other side still counts it as busy (the new game may not show as running yet). */
export const SETTLE_MS = 8000;
/** A claim never outlives this, whatever happens to the job (a lost promise must not block switching for good). */
export const MOST_MS = 60_000;

let claimedAt = 0;
let releasedAt = 0;
let held = false;

/** Takes the switch, or false when the other side is switching (or just did). `now` for tests. */
export function claimSwitch(now = Date.now()): boolean {
  if (held && now - claimedAt < MOST_MS) return false;
  if (!held && releasedAt && now - releasedAt < SETTLE_MS) return false;
  held = true;
  claimedAt = now;
  return true;
}

/** The switch is over (the launch started, or nothing was done). `settle` false: nothing happened, so no wait after it. */
export function releaseSwitch(settle = true, now = Date.now()) {
  held = false;
  releasedAt = settle ? now : 0;
}
