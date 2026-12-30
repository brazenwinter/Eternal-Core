// Core 3.2.0, a more useful Jarvis page (board M32Jarvis, signed off 24 Dec 2026): the pure rules behind the three new cards on
// Today, kept apart so node's test runner loads them as they stand (todayRules.test.mjs). Plain TypeScript with only erasable
// types and no imports.
//
//   Watch next: the title he's half way through on Stremio (Core's own Continue watching list, read on this PC).
//   Close to finishing: a game whose time to beat (HowLongToBeat's main story) is nearly used up by his own play time.
//   Your PC needs: what the Health page found wrong, a game drive running out of room; when nothing is, "Nothing at all".
// X on a card is "Not this one": its key goes on a list kept in his settings and the card never offers it again. "A card with
// nothing to say isn't there": the weather, the car and sales fill in.

/** What the Watch next card needs of a Continue watching entry (home/continueRules.ts ContinueEntry). */
export type WatchEntry = { meta: { id: string; type: string; name: string; poster?: string; background?: string }; videoId: string; title: string;
  position: number; duration: number; updated: number };

/** What the Close to finishing card needs of a game. */
export type FinishGame = { id: string; name: string; playtimeMinutes: number; lastPlayed?: number | null;
  achievements?: { unlocked: number; total: number; percent: number } | null };

/** A Health row, as health.ts gives it. */
export type PcRow = { id: string; title: string; detail: string; state: "ok" | "warn" | "bad" | "unknown"; fixLabel?: string | null;
  /** Core 4.0.0 (tour 5): the second button's label (Forget it), when the row has one. */
  altLabel?: string | null };
/** A drive the games are on. */
export type PcDrive = { root: string; name: string; freeBytes: number | null; totalBytes: number | null };

export const NOT_THIS_KEEP = 300;

/** The keys "Not this one" keeps: one per suggestion, so a new episode or another problem can still come up. */
export const watchKey = (entry: Pick<WatchEntry, "meta">) => `watch:${entry.meta.type}:${entry.meta.id}`;
export const finishKey = (game: Pick<FinishGame, "id">) => `finish:${game.id}`;
export const pcKey = (need: Pick<PcNeed, "id" | "detail">) => `pc:${need.id}:${need.detail}`;

/** The list with one more key (newest last, at most NOT_THIS_KEEP, never twice). */
export function addNotThis(list: readonly string[] | null | undefined, key: string): string[] {
  const out = (list ?? []).filter((entry) => entry !== key);
  out.push(key);
  return out.slice(-NOT_THIS_KEEP);
}

// ---- Watch next --------------------------------------------------------------------------------------------------------

/** "S2 E4" from Stremio's video id (tt0903747:2:4), or null for a film. */
export function episodeOf(videoId: string): { season: number; episode: number } | null {
  const match = /^[^:]+:(\d+):(\d+)$/.exec(videoId);
  return match ? { season: Number(match[1]), episode: Number(match[2]) } : null;
}

/** The newest half-watched title he hasn't said "Not this one" to. */
export function watchNext(list: readonly WatchEntry[], notThis: readonly string[]): WatchEntry | null {
  const hidden = new Set(notThis);
  return list.find((entry) => !hidden.has(watchKey(entry))) ?? null;
}

/** Minutes left of what's playing (at least one). */
export const minutesLeft = (entry: Pick<WatchEntry, "position" | "duration">) => Math.max(1, Math.round((entry.duration - entry.position) / 60));

/** "1 h 5 min" or "48 min". */
export function durationWords(minutes: number): string {
  const m = Math.max(1, Math.round(minutes));
  return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`;
}

// ---- Close to finishing ------------------------------------------------------------------------------------------------
// Core 3.4.0 (his 3.3.0 tour 22): "Persona 4 Golden, 4 hours left" was the story's usual length minus his play time, which
// says nothing about where he is. Now a game is close only when its story achievements say so, or when he said so himself
// (Options › Near the end); no hours are shown.

/** Only games played in the last ninety days: an old one isn't "close" any more. */
const RECENT_DAYS = 90;

export type FinishPick = { game: FinishGame; storyLeft: number | null; saidSo: boolean; progress: number; trophiesLeft: number };
/** An achievement as the lists keep it. */
export type StoryAchievement = { name: string; description?: string | null; unlocked: boolean };

const STORY = /\b(chapter|act|episode|part|story|ending|credits|prologue|epilogue|finale|final boss|arc)\b/i;
const ENDING = /\b(ending|credits|epilogue|finale|final boss|(finish|finished|complete|completed|beat|clear|cleared) the (game|story|main story))\b/i;

/** Pure: what a game's achievements say about its story: how many story achievements are left, or null when they don't
 *  say (too few story achievements, an ending already unlocked, or less than 60 % of the story ones done). */
export function storyLeft(list: readonly StoryAchievement[] | null | undefined): { left: number; done: number; total: number } | null {
  if (!list?.length) return null;
  const text = (item: StoryAchievement) => `${item.name} ${item.description ?? ""}`;
  const story = list.filter((item) => STORY.test(text(item)) || ENDING.test(text(item)));
  const endings = story.filter((item) => ENDING.test(text(item)));
  if (story.length < 3 || !endings.length || endings.some((item) => item.unlocked)) return null;
  const done = story.filter((item) => item.unlocked).length;
  if (done / story.length < 0.6) return null;
  return { left: story.length - done, done, total: story.length };
}

/** Games close to their end, closest first: played recently, not marked complete or at 100 %, not "Not this one", and
 *  either their story achievements say so (`story(game)`) or he said so (`saidNear`, keys from finishKey). `now` in seconds. */
export function closeToFinishing(games: readonly FinishGame[], story: (game: FinishGame) => ReturnType<typeof storyLeft>, now: number,
  notThis: readonly string[], complete: (game: FinishGame) => boolean = () => false, saidNear: readonly string[] = []): FinishPick[] {
  const hidden = new Set(notThis);
  const said = new Set(saidNear);
  const out: FinishPick[] = [];
  for (const game of games) {
    if (hidden.has(finishKey(game)) || complete(game)) continue;
    if (!(game.playtimeMinutes > 0) || !game.lastPlayed || now - game.lastPlayed > RECENT_DAYS * 86_400) continue;
    if ((game.achievements?.percent ?? 0) >= 100) continue;
    const saidSo = said.has(finishKey(game));
    const known = story(game);
    if (!known && !saidSo) continue;
    const trophies = game.achievements && game.achievements.total > 0 ? Math.max(0, game.achievements.total - game.achievements.unlocked) : 0;
    out.push({ game, storyLeft: known?.left ?? null, saidSo, progress: known ? known.done / known.total : 0.9, trophiesLeft: trophies });
  }
  return out.sort((a, b) => (a.storyLeft ?? 99) - (b.storyLeft ?? 99) || (b.game.lastPlayed ?? 0) - (a.game.lastPlayed ?? 0));
}

/** "2 story achievements to go", "The last story achievement to go", or "You said you're near the end". */
export function leftWords(pick: Pick<FinishPick, "storyLeft" | "saidSo">): string {
  if (pick.storyLeft == null) return "You said you're near the end";
  return pick.storyLeft <= 1 ? "The last story achievement to go" : `${pick.storyLeft} story achievements to go`;
}

/** The card's second line: where the story is, and trophies to go when there are any. */
export function finishLine(pick: Pick<FinishPick, "storyLeft" | "saidSo" | "trophiesLeft">): string {
  const trophies = pick.trophiesLeft === 1 ? "1 trophy to go" : pick.trophiesLeft > 1 ? `${pick.trophiesLeft} trophies to go` : "";
  return [leftWords(pick), trophies].filter(Boolean).join(" · ");
}

// ---- Your PC needs -----------------------------------------------------------------------------------------------------

export type PcNeed = { id: string; title: string; detail: string; fixLabel: string | null; severity: "bad" | "warn"; altLabel?: string | null };
export type PcFine = { id: string; title: string; detail: string };

/** A drive is short of room under 10 % or 40 GB free, whichever is smaller (a big drive at 9 % still has plenty). */
export function lowDrive(drive: PcDrive): boolean {
  if (drive.freeBytes == null || drive.totalBytes == null || drive.totalBytes <= 0) return false;
  return drive.freeBytes < Math.min(drive.totalBytes * 0.1, 40e9);
}

const gb = (bytes: number) => bytes >= 1e12 ? `${(bytes / 1e12).toFixed(1)} TB` : `${Math.max(1, Math.round(bytes / 1e9))} GB`;

/** What the PC needs (problems first: bad, then warn) and what's fine, from the Health rows and the drives. */
export function pcNeeds(rows: readonly PcRow[], drives: readonly PcDrive[], notThis: readonly string[]): { needs: PcNeed[]; fine: PcFine[] } {
  const hidden = new Set(notThis);
  const needs: PcNeed[] = [];
  const fine: PcFine[] = [];
  for (const row of rows) {
    if (row.state === "bad" || row.state === "warn") {
      const need: PcNeed = { id: row.id, title: row.title, detail: row.detail, fixLabel: row.fixLabel ?? null, severity: row.state,
        ...(row.altLabel ? { altLabel: row.altLabel } : {}) };
      if (!hidden.has(pcKey(need))) needs.push(need);
    }
  }
  for (const drive of drives) {
    if (drive.freeBytes == null) continue;
    const id = `drive:${drive.root}`;
    if (lowDrive(drive)) {
      const need: PcNeed = { id, title: `Room on ${drive.name || drive.root}`, detail: `${gb(drive.freeBytes)} free`, fixLabel: null, severity: "warn" };
      if (!hidden.has(pcKey(need))) needs.push(need);
    } else fine.push({ id, title: `Room on ${drive.name || drive.root}`, detail: `${gb(drive.freeBytes)} free` });
  }
  needs.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "bad" ? -1 : 1));
  return { needs, fine };
}

/** The card's value and line: "2 things" and the first two in words, or "Nothing at all" when all is well. */
export function pcCard(needs: readonly PcNeed[]): { value: string; detail: string; ok: boolean } {
  if (!needs.length) return { value: "Nothing at all", detail: "Everything is up to date", ok: true };
  const value = needs.length === 1 ? "1 thing" : `${needs.length} things`;
  const names = needs.slice(0, 2).map((need) => need.title.charAt(0).toLowerCase() + need.title.slice(1));
  const detail = needs.length === 1 ? `${needs[0].title}: ${needs[0].detail}` : `${names.join(", and ")}${needs.length > 2 ? ", and more" : ""}`;
  return { value, detail: detail.charAt(0).toUpperCase() + detail.slice(1), ok: false };
}

/** Core 4.0.0 (his 3.5.0 tour, item 5): the sheet's line under its title never promises a press Core can't do. "Fix each with
 *  one press" only when every need has a fix behind it; otherwise it says how many have one, or none. */
export function pcPromise(needs: readonly Pick<PcNeed, "fixLabel">[]): string {
  const fixable = needs.filter((need) => !!need.fixLabel).length;
  if (!needs.length) return "Nothing needs you";
  if (fixable === needs.length) return needs.length === 1 ? "Fix it with one press" : "Fix each with one press";
  if (!fixable) return needs.length === 1 ? "This one is yours to look at" : "These are yours to look at";
  return `${fixable} of ${needs.length} fix with one press`;
}

/** The heading over the briefing: the part of his day it is. */
export function dayPart(hour: number): "Your morning" | "Your afternoon" | "Your evening" | "Your night" {
  return hour >= 5 && hour < 12 ? "Your morning" : hour >= 12 && hour < 17 ? "Your afternoon" : hour >= 17 && hour < 23 ? "Your evening" : "Your night";
}
