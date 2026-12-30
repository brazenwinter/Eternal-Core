// Core 4.0.0 (drawing 71, board T35Stremio; his 3.5.0 tour note 17, "Keep improving"): Stremio's two new rows under
// Continue watching, as pure rules (no imports but other pure files, so node's test runner reads it: fitRules.test.mjs).
//
// "How long have you got?": chips Any length / Under 30 min / Under an hour / A film. The row fills with what fits, starting
// with what he has begun. A half watched title counts its time LEFT, not its whole length. Nothing fits: the row says so and
// offers the next length up. Core remembers the last pick (setting stremioTimeFilter).
//
// "More like <the last thing he finished>": titles close to it, from the catalogs Core already reads (Cinemeta and his own
// add-ons, by genre; no new key, no account). Also right after the credits, only for a film or a last episode. Finished
// things never come back in these rows. X says "Not this one", or drops the title they are based on (setting
// stremioNotThis).
import { countable, type EpisodeLite } from "./episodesLeftRules.ts";

export type FitFilter = "any" | "30" | "60" | "film";
export const FIT_FILTERS: readonly FitFilter[] = ["any", "30", "60", "film"];
export const FIT_LABELS: Record<FitFilter, string> = { any: "Any length", "30": "Under 30 min", "60": "Under an hour", film: "A film" };

export function fitFilterOf(value: unknown): FitFilter {
  return typeof value === "string" && (FIT_FILTERS as readonly string[]).includes(value) ? value as FitFilter : "any";
}

/** One title the row may show. `seconds` is the time it takes tonight: what is left of a begun one, else its length (an
 *  episode's for a show); null when nobody knows (it then shows only under Any length). */
export type FitEntry = {
  id: string; type: string; begun: boolean; seconds: number | null;
  /** The episode it opens on, for a show ("tt1:2:3"). */ videoId?: string;
  /** The last time he watched it (ms), for the order of begun titles. */ updated?: number;
};

/** The time left of a begun title, in seconds; null when the length isn't known. */
export function secondsLeft(position: number, duration: number): number | null {
  if (!Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0) return null;
  return Math.max(0, duration - Math.max(0, position));
}

/** "118 min", "1 h 58 min", 118 (minutes) -> seconds; anything else -> null. */
export function lengthSeconds(value: unknown): number | null {
  const match = typeof value === "string" ? value.match(/^\s*(?:(\d+)\s*h\s*)?(\d+)\s*min\.?\s*$/i) : null;
  const minutes = typeof value === "number" ? value : match ? Number(match[1] ?? 0) * 60 + Number(match[2]) : NaN;
  return Number.isFinite(minutes) && minutes > 0 && minutes <= 1440 ? Math.round(minutes * 60) : null;
}

/** Whether one entry fits the pick. A film pick shows films only, whatever their length. */
export function fits(entry: FitEntry, filter: FitFilter): boolean {
  if (filter === "any") return true;
  if (filter === "film") return entry.type === "movie";
  if (entry.seconds === null) return false;
  return entry.seconds <= (filter === "30" ? 30 * 60 : 60 * 60);
}

/** The next length up, offered when nothing fits; null after Any length. */
export function nextLengthUp(filter: FitFilter): FitFilter | null {
  return filter === "30" ? "60" : filter === "60" ? "film" : filter === "film" ? "any" : null;
}

export type NotThis = { titles: string[]; bases: string[] };
export const NO_NOT_THIS: NotThis = { titles: [], bases: [] };
const KEEP = 300;

export function notThisOf(value: unknown): NotThis {
  const list = (items: unknown) => Array.isArray(items) ? items.filter((item): item is string => typeof item === "string" && !!item) : [];
  const record = value && typeof value === "object" ? value as Partial<NotThis> : {};
  return { titles: list(record.titles), bases: list(record.bases) };
}
/** X: "Not this one". The newest stays, the oldest go past 300. */
export function addNotThis(state: NotThis, id: string): NotThis {
  return { ...state, titles: [id, ...state.titles.filter((other) => other !== id)].slice(0, KEEP) };
}
/** X: the row stops being based on this title (the next newest finished one takes its place). */
export function dropBase(state: NotThis, id: string): NotThis {
  return { ...state, bases: [id, ...state.bases.filter((other) => other !== id)].slice(0, KEEP) };
}

/** The row: begun titles first (in Continue watching's own order: newest first, a show with a new episode ahead), then the
 *  rest in the order given; finished ones and the ones he said no to never come back; each title once. */
export function fitPool<T extends FitEntry>(begun: readonly T[], rest: readonly T[], finished: ReadonlySet<string>, notThis: NotThis): T[] {
  const hidden = new Set(notThis.titles);
  const seen = new Set<string>();
  const keep = (entry: T) => {
    if (!entry?.id || finished.has(entry.id) || hidden.has(entry.id) || seen.has(entry.id)) return false;
    seen.add(entry.id);
    return true;
  };
  const started = begun.filter(keep).map((entry) => ({ ...entry, begun: true }));
  return [...started, ...rest.filter(keep).map((entry) => ({ ...entry, begun: false }))];
}

export type FitRow<T extends FitEntry = FitEntry> = { filter: FitFilter; items: T[]; offer: FitFilter | null };
/** What the row shows for a pick: what fits, or nothing and the next length up that has something (or simply the next one). */
export function fitRow<T extends FitEntry>(pool: readonly T[], filter: FitFilter, limit = 20): FitRow<T> {
  const items = pool.filter((entry) => fits(entry, filter)).slice(0, limit);
  if (items.length) return { filter, items, offer: null };
  let offer = nextLengthUp(filter);
  while (pool.length && offer && offer !== "any" && !pool.some((entry) => fits(entry, offer!))) offer = nextLengthUp(offer);
  return { filter, items, offer };
}

/** Minutes for the line under a card ("23 min left", "1 h 38 min"). */
export function fitMinutes(seconds: number | null): { h: number; m: number } | null {
  if (seconds === null || !Number.isFinite(seconds)) return null;
  const minutes = Math.max(1, Math.round(seconds / 60));
  return { h: Math.floor(minutes / 60), m: minutes % 60 };
}

/** "S2 E3" from an episode id "tt1:2:3". */
export function episodeCode(videoId: string | undefined): string | undefined {
  const match = videoId ? /:(\d+):(\d+)$/.exec(videoId) : null;
  return match ? `S${Number(match[1])} E${Number(match[2])}` : undefined;
}

// ---- Finished ----

/** Finished: the credits count. Past the last 7 % of a title (at least the last 5 s, at most the last 8 minutes). */
export function finishedAt(position: number, duration: number): boolean {
  if (!Number.isFinite(position) || !Number.isFinite(duration) || duration < 60) return false;
  const credits = Math.min(8 * 60, Math.max(5, duration * .07));
  return position >= duration - credits;
}

/** The last episode out: a show's finished episode counts as finishing the show only when it's the last one released. */
export function isFinale(videos: readonly EpisodeLite[] | undefined, videoId: string | undefined, now: number): boolean {
  if (!videoId) return false;
  const list = countable(videos, now);
  return list.length > 0 && list[list.length - 1].id === videoId;
}

/** The screen after the credits: only for a film or a show's last episode. */
export function afterCredits(type: string, finale: boolean): boolean {
  return type === "movie" || (type === "series" && finale);
}

export type FinishedTitle = { id: string; type: string; name: string; at: number; genres?: string[]; year?: number };

/** The newest finished title still allowed as the start of "More like"; null when there's none. */
export function likeBase(finished: readonly FinishedTitle[], notThis: NotThis): FinishedTitle | null {
  const dropped = new Set(notThis.bases);
  return [...finished].filter((item) => item?.id && !dropped.has(item.id)).sort((a, b) => b.at - a.at)[0] ?? null;
}

/** Keeps the newest record per title, newest first, 200 at most. */
export function addFinished(list: readonly FinishedTitle[], item: FinishedTitle): FinishedTitle[] {
  return [item, ...list.filter((other) => other.id !== item.id)].slice(0, 200);
}

/** "You finished it today / yesterday / on Tuesday / on 12 Dec": which of these, by the local calendar. */
export function finishedWhen(at: number, now: number): { kind: "today" | "yesterday" | "weekday" | "date"; day: Date } {
  const day = new Date(at);
  const start = (time: number) => { const date = new Date(time); date.setHours(0, 0, 0, 0); return date.getTime(); };
  const days = Math.round((start(now) - start(at)) / 86_400_000);
  return { kind: days <= 0 ? "today" : days === 1 ? "yesterday" : days < 7 ? "weekday" : "date", day };
}

// ---- More like ----

export type LikeCandidate = { id: string; type: string; name: string; genres?: string[]; year?: number | string; releaseInfo?: string };

const yearOf = (item: { year?: number | string; releaseInfo?: string }) => {
  const value = typeof item.year === "number" ? item.year : Number(String(item.year ?? item.releaseInfo ?? "").match(/\d{4}/)?.[0]);
  return Number.isFinite(value) && value > 1800 ? value : null;
};

/** The genres to ask the catalogs for, in the base's own order (two at most). */
export function likeGenres(base: Pick<FinishedTitle, "genres">, offered: readonly string[]): string[] {
  const wanted = (base.genres ?? []).filter((genre) => typeof genre === "string");
  const lower = new Map(offered.map((genre) => [genre.toLowerCase(), genre]));
  return wanted.map((genre) => lower.get(genre.toLowerCase())).filter((genre): genre is string => !!genre).slice(0, 2);
}

/** Titles close to the base: same kind, most genres in common, then nearest in years, then the catalog's own order.
 *  Never the base, never a finished one, never one he said no to, never one he's in the middle of. */
export function rankLike<T extends LikeCandidate>(base: FinishedTitle, candidates: readonly T[], exclude: ReadonlySet<string>, notThis: NotThis, limit = 16): T[] {
  const hidden = new Set(notThis.titles);
  const genres = new Set((base.genres ?? []).map((genre) => genre.toLowerCase()));
  const baseYear = base.year ?? null;
  const seen = new Set<string>();
  const scored: { item: T; shared: number; distance: number; order: number }[] = [];
  candidates.forEach((item, order) => {
    const id = `${item.type}:${item.id}`;
    if (!item?.id || item.type !== base.type || id === base.id || exclude.has(id) || hidden.has(id) || seen.has(id)) return;
    seen.add(id);
    const shared = (item.genres ?? []).filter((genre) => genres.has(String(genre).toLowerCase())).length;
    if (genres.size && !shared) return;
    const year = yearOf(item);
    scored.push({ item, shared, distance: baseYear && year ? Math.abs(baseYear - year) : 50, order });
  });
  return scored.sort((a, b) => b.shared - a.shared || a.distance - b.distance || a.order - b.order).slice(0, limit).map(({ item }) => item);
}

export type LikeAddon = { url: string; manifest: { id: string; catalogs?: { id: string; type: string; extra?: { name: string; isRequired?: boolean; options?: string[] }[] }[] } };
export const CINEMETA_ID = "com.linvo.cinemeta";

/** Which catalogs to ask for titles like the base: catalogs of the same kind that can be narrowed by genre (Cinemeta's
 *  first, then his other add-ons in their own order), one ask per genre the base shares with a catalog's genre list,
 *  `max` asks at most. A catalog that needs anything else (a search word, a year) is skipped. */
export function pickLikeSources<A extends LikeAddon>(addons: readonly A[], base: Pick<FinishedTitle, "type" | "genres">, max = 4) {
  const ordered = [...addons].sort((a, b) => Number(b.manifest.id === CINEMETA_ID) - Number(a.manifest.id === CINEMETA_ID));
  const out: { addon: A; catalog: NonNullable<A["manifest"]["catalogs"]>[number]; genre: string }[] = [];
  for (const addon of ordered) {
    for (const catalog of addon.manifest.catalogs ?? []) {
      if (catalog.type !== base.type) continue;
      const extras = catalog.extra ?? [];
      if (extras.some((extra) => extra.isRequired && extra.name !== "genre")) continue;
      const offered = extras.find((extra) => extra.name === "genre")?.options ?? [];
      for (const genre of likeGenres(base, offered)) {
        if (out.length >= max) return out;
        out.push({ addon, catalog, genre });
      }
    }
  }
  return out;
}

// ---- The redraw rule (tour item 16) ----

/** A row's focus as its cards see it: only the row he's in, and only while the page takes input, gets a focus at all, so
 *  a row he isn't in (and every row when the Control Center covers the page) gets the same "" every time and isn't drawn
 *  again. */
export function rowFocus(active: boolean, focused: string, row: string, rowOf: (focus: string) => string): string {
  return active && focused && rowOf(focused) === row ? focused : "";
}
