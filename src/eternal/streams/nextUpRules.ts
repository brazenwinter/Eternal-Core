// Core 2.4.0 (2.3.0 tour, "Autoplay playing a tiny bit too soon", board T23Stremio): the next episode starts at the file's
// real end. The card may still come up 30 s before (it says "Plays when this one ends"), but its countdown ends at the end
// of the file, never before; it jumps early only when the file itself marks its credits (a chapter named Credits, Outro or
// Ending), then 10 s after they begin. Time is the player's own clock, so a pause holds it. Streaming's card
// (NextEpisodeCard.tsx) and picture in picture (pipPlayer.ts) share these rules. Pure.

/** The countdown after marked credits begin, and how near the end the card comes up without them. */
export const COUNTDOWN_SECONDS = 10;
export const CARD_LEAD_SECONDS = 30;
/** Files shorter than this (two minutes) get the card only at their end. */
const SHORT_FILE = CARD_LEAD_SECONDS * 4;

const CREDITS = /\b(end\s*credits|credits?|outro|ending|closing|ed)\b/i;
type Chapter = { title?: unknown; time?: unknown };

/** Where the credits begin, from the file's chapters (mpv's chapter-list): the last chapter named like credits in the
 *  second half of the file and at least 15 s before its end. Undefined when the file marks none. */
export function creditsStart(chapters: unknown, duration: number): number | undefined {
  if (!Array.isArray(chapters) || !(duration > 0)) return undefined;
  let found: number | undefined;
  for (const chapter of chapters as Chapter[]) {
    const title = typeof chapter?.title === "string" ? chapter.title : "";
    const time = typeof chapter?.time === "number" ? chapter.time : NaN;
    if (!CREDITS.test(title) || !Number.isFinite(time)) continue;
    if (time >= duration / 2 && time <= duration - 15) found = time;
  }
  return found;
}

export type NextUpPlan = {
  /** The card is up. */
  shown: boolean;
  /** Seconds until the next one plays, on the player's clock. */
  left: number;
  /** Play it now. */
  play: boolean;
  /** It goes at the marked credits, not at the end. */
  early: boolean;
  /** 0 to 1, how far the card's bar has filled. */
  fill: number;
};

export function nextUpPlan({ elapsed, duration, ended, credits }: { elapsed: number; duration: number; ended: boolean; credits?: number }): NextUpPlan {
  if (!(duration > SHORT_FILE)) return { shown: ended, left: 0, play: ended, early: false, fill: ended ? 1 : 0 };
  const early = credits !== undefined && credits < duration;
  const playAt = early ? Math.min(duration, credits! + COUNTDOWN_SECONDS) : duration;
  const showAt = early ? credits! : duration - CARD_LEAD_SECONDS;
  // The very end: mpv can stop a fraction short of the duration it reported.
  const atEnd = ended || elapsed >= duration - .4;
  const shown = atEnd || elapsed >= showAt;
  const left = atEnd ? 0 : Math.max(0, playAt - elapsed);
  const play = atEnd || (early && elapsed >= playAt);
  const span = playAt - showAt;
  const fill = shown ? Math.max(0, Math.min(1, span > 0 ? (elapsed - showAt) / span : 1)) : 0;
  return { shown, left, play, early, fill: play ? 1 : fill };
}

// ---- 2.5.0 (his 2.4.0 tour, "Next episode shortcut should play a 5 second countdown and not say it is finding the next
// episode while I pip") ----

/** A press of Next (the Player card, the big view, or View + R2's Next track while picture in picture holds a show)
 *  counts down this long; the sources are looked up meanwhile. A plays it now, B cancels. */
export const PRESS_COUNTDOWN_SECONDS = 5;

type Words = (key: string, vars?: Record<string, string | number>) => string;
const plain: Words = (key, vars) => key.replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? ""));

/** The line on picture in picture's Next card. Never "Finding a way to watch it": while the sources load it counts down,
 *  and once it's starting it names the episode. `words` is the page's translator (t). */
export function nextCardLine(card: { code: string; left: number; total?: number; starting: boolean; failed?: boolean; pressed?: boolean }, words: Words = plain): string {
  const where = card.code ? `${card.code} · ` : "";
  if (card.failed) return words("Couldn't start the next episode.");
  if (card.starting) return `${where}${words("Starting")}`;
  if (!card.pressed && card.left > (card.total ?? COUNTDOWN_SECONDS)) return words("Plays when this one ends");
  return `${where}${words("Playing in {n} s", { n: Math.max(0, Math.ceil(card.left)) })}`;
}

/** How full the Next card's bar is, 0 to 1. */
export function nextCardFill(card: { left: number; total?: number; starting: boolean }): number {
  const total = card.total ?? COUNTDOWN_SECONDS;
  return card.starting ? 1 : Math.max(0, Math.min(1, (total - card.left) / total));
}
