// Core 3.4.0 (build notes, "Core's dated log"): what goes in, pure (node tests load it as it is, rules.test.mjs).
// Days are his local days. YouTube Music's history gives days only; a song Core played itself keeps Core's exact time and
// is never counted twice.

export type DatedKind = "games" | "achievements" | "music" | "musicHistory" | "jarvis" | "shows" | "sports";
export const DATED_KINDS: DatedKind[] = ["games", "achievements", "music", "musicHistory", "jarvis", "shows", "sports"];

export type DatedEntry = { kind: "game" | "achievement" | "song" | "song-history" | "jarvis-asks" | "watched" | "sports"; day: string; at: number | null;
  minutes: number | null; name: string; detail: string | null; source: string | null; id: string | null };

/** "2027-01-09" for a time, in his own time zone. */
export function dayOf(ms: number): string {
  const at = new Date(ms);
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
}

/** Whether a kind is on (every kind is on until he turns it off). */
export const kindOn = (switches: Partial<Record<DatedKind, boolean>> | null | undefined, kind: DatedKind) => switches?.[kind] !== false;

/** Pure: YouTube Music's "Yesterday" section, by its name in English or as the page writes it ("Yesterday"). */
export function yesterdaySection<T extends { title: string }>(days: readonly T[]): T | null {
  return days.find((day) => /^yesterday$/i.test(day.title.trim())) ?? null;
}

/** Pure: the history lines for one day, leaving out every song Core already logged that day (by video id). */
export function historyEntries(day: string, items: readonly { id: string; title: string; byline: string | null }[], playedByCore: ReadonlySet<string>): DatedEntry[] {
  return items.filter((item) => !playedByCore.has(item.id)).map((item) => ({
    kind: "song-history", day, at: null, minutes: null, name: item.title, detail: item.byline, source: "youtube-music", id: item.id,
  }));
}

/** Pure: a game session's line, once it ended (a minute or more). */
export function sessionEntry(game: { id: string; name: string; source?: string | null }, startedAt: number, endedAt: number): DatedEntry | null {
  const minutes = Math.round((endedAt - startedAt) / 60_000);
  if (!(minutes >= 1)) return null;
  return { kind: "game", day: dayOf(startedAt), at: startedAt, minutes, name: game.name, detail: null, source: game.source ?? null, id: game.id };
}

// ——— Shows and films (Core's own Stremio playback; 3.4.0 second round) ———

/** One progress report from Core's player: which title and video, and where it is (seconds). */
export type WatchEvent = { key: string; videoId: string; film: boolean; name: string; label: string | null; position: number; duration: number };
/** A viewing in progress: one video, from its first report to the last, with the time really watched. */
export type Viewing = { key: string; videoId: string; film: boolean; name: string; label: string | null; startedAt: number; lastAt: number;
  lastPosition: number; watchedMs: number; finished: boolean };
/** No report for this long ends a viewing (paused and left, the player closed without a last word). */
export const VIEWING_GAP_MS = 10 * 60_000;
/** A jump forward longer than this between two reports is a seek, not watching. */
const STEP_MAX_S = 30;

/** Pure: finished means the last tenth, or the last two minutes (the credits). */
export const finishedAt = (position: number, duration: number) => duration > 0 && (position >= duration * 0.9 || duration - position <= 120);

/** Pure: a report folded into the viewing; a viewing of another video, or one left for VIEWING_GAP_MS, ends first. */
export function stepViewing(viewing: Viewing | null, event: WatchEvent, now: number): { viewing: Viewing; done: DatedEntry | null } {
  const fresh = (): Viewing => ({ key: event.key, videoId: event.videoId, film: event.film, name: event.name, label: event.label, startedAt: now,
    lastAt: now, lastPosition: event.position, watchedMs: 0, finished: finishedAt(event.position, event.duration) });
  if (!viewing || viewing.videoId !== event.videoId || now - viewing.lastAt > VIEWING_GAP_MS) {
    return { viewing: fresh(), done: viewing ? viewingEntry(viewing) : null };
  }
  const step = event.position - viewing.lastPosition;
  const watched = step > 0 && step <= STEP_MAX_S ? step * 1000 : 0;
  return { viewing: { ...viewing, label: event.label ?? viewing.label, lastAt: now, lastPosition: event.position, watchedMs: viewing.watchedMs + watched,
    finished: viewing.finished || finishedAt(event.position, event.duration) }, done: null };
}

/** Pure: the log's line for a viewing that ended (a minute or more watched, or finished). */
export function viewingEntry(viewing: Viewing): DatedEntry | null {
  const minutes = Math.round(viewing.watchedMs / 60_000);
  if (minutes < 1 && !viewing.finished) return null;
  const detail = [viewing.film ? "film" : viewing.label, viewing.finished ? "finished" : null].filter(Boolean).join(" · ");
  return { kind: "watched", day: dayOf(viewing.startedAt), at: viewing.startedAt, minutes: minutes || null, name: viewing.name,
    detail: detail || null, source: "stremio", id: viewing.videoId };
}

/** Pure: "S1 E3 · Pilot", "S1 E3", or the episode's title alone. */
export function episodeLabel(season: number | null | undefined, number: number | null | undefined, title: string | null | undefined): string | null {
  const code = season != null && number != null ? `S${season} E${number}` : null;
  const name = title?.trim() || null;
  return [code, name].filter(Boolean).join(" · ") || null;
}

// ——— Sports games watched (Core's Live TV) ———

export type LiveSession = { key: string; name: string; startedAt: number; endedAt: number };
export type GuideProgramme = { start: number; stop: number; title: string };
export type GameTeams = { teams: readonly { id: string; name: string }[]; matchup?: string | null; league?: string | null };
/** Less than this of a game is zapping past, not watching it. */
const SPORTS_MIN_MINUTES = 2;

/** Pure: one line per game seen on the channel while it played, by its teams (a programme without teams isn't logged).
 *  Guide times are seconds, the session's milliseconds. */
export function sportsEntries<P extends GuideProgramme>(session: LiveSession, programmes: readonly P[], teamsOf: (programme: P) => GameTeams | null): DatedEntry[] {
  const lines: DatedEntry[] = [];
  for (const programme of programmes) {
    const from = Math.max(session.startedAt, programme.start * 1000);
    const to = Math.min(session.endedAt, programme.stop * 1000);
    const minutes = Math.round((to - from) / 60_000);
    if (!(minutes >= SPORTS_MIN_MINUTES)) continue;
    const game = teamsOf(programme);
    if (!game?.teams.length) continue;
    const names = game.teams.map((team) => team.name);
    lines.push({ kind: "sports", day: dayOf(from), at: from, minutes, name: game.matchup || names.join(" v ") || programme.title,
      detail: [names.join(", "), game.league].filter(Boolean).join(" · "), source: `live-tv:${session.name}`.slice(0, 120),
      id: game.teams.map((team) => team.id).sort().join("+") });
  }
  return lines;
}
