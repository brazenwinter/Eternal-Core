// Core 3.4.0 (board M34Live, plan "Best match for live games"): one tile for each game, and the best channel you have for it
// first. Pure (type imports only), so node tests load it.
//
// How a game's channels are ordered:
//  1. What he fixed by hand ("You picked it") wins.
//  2. A channel left out for this game (it showed the wrong game, or didn't work tonight) goes last and is never tried by itself.
//  3. Then what Core learned from watching: steady pictures first (a smooth 60 frames a second beats 4K that stutters), then how
//     fast it started, then how sharp it was. A channel that hasn't played yet starts from what its name says.
//  4. Found in the guide beats found only by its name, when everything else is equal.
// The same channel in two lists shows once; the second copy is its spare. All of it stays on this PC (settings), keyed by the
// channel's own key, never by its address.
import type { LiveChannel, Programme } from "./liveTvData";

/** What Core learned about one channel from watching it (Settings: liveTvLearned, by channel key). */
export type Learned = {
  /** Times it was opened, and times it played. */
  tries: number; plays: number;
  /** Average seconds to the first picture. */
  startS: number;
  /** Freezes seen, and games watched on it. */
  freezes: number; games: number;
  /** The last frame rate and picture height seen. */
  fps?: number; height?: number;
  /** When it last played (ms), so old channels can be let go. */
  at: number;
};

export type FoundBy = "picked" | "guide" | "name";
export type Candidate = {
  channel: LiveChannel;
  programme: Programme;
  found: FoundBy;
  /** The same channel in another list, tried if this one doesn't work. */
  spares: LiveChannel[];
  score: number;
  /** Left out for this game: it showed the wrong game, or didn't work tonight. */
  left?: "wrong" | "failed";
};

export type RankContext = {
  learned: Record<string, Learned>;
  /** The channel he picked by hand for this game, if any. */
  picked?: string;
  /** Channels he said show the wrong game, for this game. */
  wrong?: ReadonlySet<string>;
  /** Channels that didn't work tonight for this game. */
  failed?: ReadonlySet<string>;
};

/** What a channel's name says about its picture, for a channel that hasn't played yet. */
export function nameGuess(name: string): number {
  const text = ` ${name.toLowerCase().replace(/[^a-z0-9+]+/g, " ")} `;
  let score = 0;
  if (/ (4k|uhd|2160p?) /.test(text)) score += 4;
  else if (/ (fhd|1080p?|1080i) /.test(text)) score += 5;
  else if (/ (hd|720p?) /.test(text)) score += 4;
  if (/ (sd|480p?|360p?|lq) /.test(text)) score -= 5;
  if (/ (backup|alt|bk|b\/u) /.test(text)) score -= 3;
  return score;
}

/** What the name says, in words for the X list ("Its name says HD"), or nothing. */
export function nameSays(name: string): string | null {
  const text = ` ${name.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  if (/ (4k|uhd|2160p?) /.test(text)) return "4K";
  if (/ (fhd|1080p?|1080i) /.test(text)) return "Full HD";
  if (/ (hd|720p?) /.test(text)) return "HD";
  if (/ (sd|480p?) /.test(text)) return "SD";
  return null;
}

/** A channel's place from what Core learned, else from its name. Steady beats sharp. */
export function channelScore(name: string, learned: Learned | undefined): number {
  if (!learned || learned.plays === 0) {
    // Opened but never played: a little below a channel nobody has tried.
    return 50 + nameGuess(name) - (learned && learned.tries > 0 ? 8 : 0);
  }
  const games = Math.max(1, learned.games);
  const freezeRate = Math.min(1, learned.freezes / games);
  const steady = 30 * (1 - freezeRate);
  const fps = learned.fps ?? 0;
  const smooth = fps >= 47 ? 6 : fps >= 29 ? 2 : 0;
  const height = learned.height ?? 0;
  const sharp = height >= 2000 ? 6 : height >= 1000 ? 5 : height >= 700 ? 3 : 0;
  const start = learned.startS;
  const quick = start <= 2.5 ? 6 : start <= 4.5 ? 4 : start <= 8 ? 2 : 0;
  const failRate = learned.tries > 0 ? Math.max(0, 1 - learned.plays / learned.tries) : 0;
  // Tried and good sits above anything untried with the same name; sharpness weighs least.
  return 58 + steady + smooth + quick + sharp - 20 * failRate;
}

/** The channels of one game, best first (see the top of this file). */
export function rankCandidates(candidates: readonly Candidate[], context: RankContext): Candidate[] {
  const scored = candidates.map((candidate) => {
    const key = candidate.channel.key;
    const left = context.wrong?.has(key) ? "wrong" as const : context.failed?.has(key) ? "failed" as const : undefined;
    const picked = context.picked === key;
    const score = (picked ? 1000 : 0) + channelScore(candidate.channel.name, context.learned[key]) + (candidate.found === "guide" ? 1 : 0);
    return { ...candidate, found: picked ? "picked" as const : candidate.found, score: left ? -1000 + score : score, left };
  });
  return scored.sort((a, b) => b.score - a.score || a.channel.number - b.channel.number);
}

/** The channels Core may try by itself, in order (the ones left out never are). */
export const tryable = (ranked: readonly Candidate[]) => ranked.filter((candidate) => !candidate.left);

/** The two lines under a channel in the X list (board M34Live): what it plays like, and what Core knows of it. */
export function candidateLines(candidate: Candidate, learned: Learned | undefined): { quality: string; history: string } {
  if (candidate.left === "failed") return { quality: "Didn’t work tonight", history: "Left out until this game ends" };
  if (candidate.left === "wrong") return { quality: "Showed another game", history: "Left out until this game ends" };
  if (!learned || learned.plays === 0) {
    const says = nameSays(candidate.channel.name);
    return { quality: learned?.tries ? "Didn’t start last time" : "Not tried yet", history: says ? `Its name says ${says}` : "" };
  }
  const height = learned.height ?? 0;
  const size = height >= 2000 ? "4K" : height >= 1000 ? "1080p" : height >= 700 ? "720p" : height > 0 ? `${height}p` : "";
  const fps = learned.fps ? `${Math.round(learned.fps)} frames a second` : "";
  const quality = [size, fps].filter(Boolean).join(" · ");
  const games = Math.max(1, learned.games);
  const freezes = learned.freezes === 0 ? `no freezes in ${games} ${games === 1 ? "game" : "games"}`
    : learned.freezes === 1 ? `Froze once in ${games} ${games === 1 ? "game" : "games"}`
    : learned.freezes === 2 ? `Froze twice in ${games} games` : `Froze ${learned.freezes} times in ${games} games`;
  const start = learned.startS > 0 ? `Starts in ${Math.max(1, Math.round(learned.startS))} s` : "";
  return { quality, history: learned.freezes === 0 ? [start, freezes].filter(Boolean).join(" · ") : freezes.replace(/^f/, "F") };
}

export const FOUND_LABEL: Record<FoundBy, string> = { picked: "You picked it", guide: "From the guide", name: "From its name" };

/** A watch's outcome, folded into what Core knows of a channel. */
export function learn(previous: Learned | undefined, outcome: { played: boolean; startS?: number; freezes?: number; newGame?: boolean;
  fps?: number; height?: number }, now: number): Learned {
  const base: Learned = previous ?? { tries: 0, plays: 0, startS: 0, freezes: 0, games: 0, at: now };
  const plays = base.plays + (outcome.played ? 1 : 0);
  const startS = outcome.played && outcome.startS !== undefined && outcome.startS > 0
    ? (base.startS * base.plays + outcome.startS) / plays : base.startS;
  return {
    tries: base.tries + 1, plays, startS: Math.round(startS * 10) / 10,
    freezes: base.freezes + (outcome.freezes ?? 0),
    games: base.games + (outcome.played && (outcome.newGame ?? true) ? 1 : 0),
    fps: outcome.fps ?? base.fps, height: outcome.height ?? base.height, at: now,
  };
}

/** What's kept: the most recent channels only, so the settings stay small. */
export function trimLearned(all: Record<string, Learned>, limit = 400): Record<string, Learned> {
  const entries = Object.entries(all);
  if (entries.length <= limit) return all;
  return Object.fromEntries(entries.sort((a, b) => b[1].at - a[1].at).slice(0, limit));
}

/** A day number for grouping a game's channels (local midnight to midnight). */
export function localDay(seconds: number, offsetMinutes = new Date(seconds * 1000).getTimezoneOffset()): number {
  return Math.floor((seconds - offsetMinutes * 60) / 86400);
}

/** The key one game goes by across all its channels: its teams (or the matchup's words) and the day. Something that isn't a
 *  matchup (a talk show, a race on one channel) keeps one tile per channel, as before. */
export function gameKey(input: { teams: readonly string[]; matchup?: string; start: number; channelIdentity: string; title: string },
  fold: (text: string) => string): string {
  const day = localDay(input.start);
  if (input.teams.length >= 2) return `t:${[...input.teams].sort().join("+")}|${day}`;
  if (input.matchup) return `m:${fold(input.matchup)}|${day}`;
  return `c:${input.channelIdentity}|${fold(input.title)}|${input.start}`;
}
