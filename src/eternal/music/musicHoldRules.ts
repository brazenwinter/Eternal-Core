// Core 4.0.0 (his 3.5.0 tour 13, "randomly stops playing when in background"): music stops for a film or a game and
// never came back (cinemaState.ts stopMusicForFilm, and the launch's fade, motion/launchMusic.ts). Now each stop says
// who asked for it, and once the last film or game holding the music has ended his song carries on where it was, with
// a switch (Settings › Music, on at first). Pure, no imports (musicHold.test.mjs).

export type HoldWhy = "film" | "game";
export type HoldSource = "youtubeMusic" | "local" | "podcast";
/** One stop: what asked for it (and which game), what was playing (null: nothing was), and the song then. */
export type Hold = { why: HoldWhy; id: string | null; source: HoldSource | null; song: string | null; at: number };

/** The log line for a stop, naming who asked for it. */
export function stopLine(hold: Hold, resumeOn: boolean): string {
  const who = hold.why === "film" ? "a film started" : `a game started${hold.id ? ` (${hold.id})` : ""}`;
  if (!hold.source) return `[core:music] stop: ${who}; nothing was playing`;
  return `[core:music] stop: ${who}, so ${hold.source === "youtubeMusic" ? "YouTube Music" : hold.source === "local" ? "the file" : "the podcast"} paused${resumeOn ? "; it carries on after" : " (Carry on after a film or a game is off)"}`;
}

/** Adds a stop: a second film or game while one holds the music joins it (nothing new plays then, so the first one's
 *  song is the one that comes back). */
export function addHold(holds: readonly Hold[], hold: Hold): Hold[] {
  if (holds.some((other) => other.why === hold.why && other.id === hold.id)) return [...holds];
  return [...holds, holds.length ? { ...hold, source: null, song: null } : hold];
}

/** Takes a stop away (a film closed, a game ended). `id` undefined: every stop of that kind. */
export function dropHold(holds: readonly Hold[], why: HoldWhy, id?: string | null): Hold[] {
  return holds.filter((hold) => !(hold.why === why && (id === undefined || hold.id === id)));
}

/** What happens once the last stop has gone. "resume": his song carries on. Otherwise the reason it doesn't, for the
 *  log: the switch is off, nothing was playing, or he started something else (or it already plays) meanwhile. */
export type ResumeVerdict = { resume: true } | { resume: false; why: string };
export function resumeVerdict(first: Hold | undefined, left: readonly Hold[], input: { switchOn: boolean; sameSongPaused: boolean }): ResumeVerdict {
  if (!first) return { resume: false, why: "nothing held" };
  if (left.length) return { resume: false, why: `still held by ${left.map((hold) => hold.why).join(" and ")}` };
  if (!first.source) return { resume: false, why: "nothing was playing" };
  if (!input.switchOn) return { resume: false, why: "Carry on after a film or a game is off" };
  if (!input.sameSongPaused) return { resume: false, why: "something else plays now, or he started it again" };
  return { resume: true };
}
