// Core 4.0.0 (Vonn, 29 Dec 2026: "Xbox 360 games are showing up as play instead of install and wont install from romm").
// Pure rules for romGone.ts: when the look at every emulated game's file runs, and what Core says when games leave.

/** Seconds between two looks at every emulated game's file (Emulation opened, Core got the screen back). */
export const CHECK_ALL_EVERY_MS = 60_000;

/** Whether the look at every file may run now: not while a game holds the PC, at most once a minute. */
export function checkAllDue(now: number, last: number, busy: boolean): boolean {
  return !busy && now - last >= CHECK_ALL_EVERY_MS;
}

/** The library ids of the games the backend took out (it answers them without "custom:"). */
export function goneGameIds(answer: readonly string[] | null | undefined): string[] {
  return (answer ?? []).filter((id) => typeof id === "string" && id.length > 0).map((id) => (id.startsWith("custom:") ? id : `custom:${id}`));
}

/** The one line Core says (a text for t() and its values). `onServer`: the RomM server has it, so its tile (with Install) is back. */
export function goneLine(names: readonly string[], onServer: boolean): { text: string; vars: Record<string, string | number> } {
  if (names.length === 1) {
    return { vars: { name: names[0] }, text: onServer ? "{name} isn't on this PC any more. It's on your RomM server: Install brings it back"
      : "{name} isn't on this PC any more, so it left the library. Your hours stay if it comes back" };
  }
  return { vars: { n: names.length }, text: onServer ? "{n} games aren't on this PC any more. Your RomM server has them: Install brings them back"
    : "{n} games aren't on this PC any more, so they left the library. Your hours stay if they come back" };
}
