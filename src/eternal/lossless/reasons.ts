// Core 4.0.0 (tour 18): Lossless Scaling's notices give the real reason.
//
// Aster's direct way answers with a few fixed sentences (lossless_scaling.rs). `losslessWhy` turns the one it got into
// the plain reason the notice shows, so "Core didn't get a reason" only appears when nothing matched. `wayNotice` is the
// one line for the page's "core-lossless-way" event (eternal/lossless_room.rs): Core closed Lossless Scaling itself to
// scale the game, or kept it open and used its shortcut instead. Pure, so node tests read it.

/** Aster's sentence (or any part of it) to the reason Core shows. */
const REASONS: [RegExp, string][] = [
  [/could not change the lossless scaling settings/i, "Its settings file didn't take the change"],
  [/could not start lossless scaling/i, "Lossless Scaling didn't start"],
  [/could not take over the game/i, "It couldn't take over the game. Choose borderless window in the game's video settings"],
  [/start a game to scale it/i, "No game is running"],
  [/not supported yet/i, "This version of Lossless Scaling is newer than Core knows"],
  [/running out of memory/i, "The graphics card ran out of memory. Lower the game's resolution to use both"],
  [/itself is open/i, "Lossless Scaling's own window was open"],
];

/** The plain reason for a failed change, or undefined when Core doesn't know one (the notice then says so). */
export function losslessWhy(error: unknown): string | undefined {
  const text = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (!text) return undefined;
  return REASONS.find(([pattern]) => pattern.test(text))?.[1];
}

export type LosslessWay = { game: string; way: "direct" | "shortcut"; reason?: string | null };

/** The one notice for a way the backend took, or null when nothing needs saying (the direct way, as asked). */
/** `text` holds "{game}" for t(); `detail` is the reason, said plainly. */
export function wayNotice(way: LosslessWay): { text: string; detail: string } | null {
  if (way.way !== "shortcut") return null;
  return {
    text: "Lossless Scaling uses its shortcut for {game}",
    detail: way.reason?.trim() || "Lossless Scaling was open, so Core pressed its key instead",
  };
}
