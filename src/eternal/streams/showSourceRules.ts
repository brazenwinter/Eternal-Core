// Core 3.5.0 (his 3.4.0 tour, note 24: "Play best match takes longer than it did before"). The proven cause: 33 of 36
// episode starts in his log began on an add-on's 30 s error clip. Core noticed after about 8 s and moved on, but forgot it
// by the next episode, because a failed way was remembered by its exact file (failedWays.ts), and the next episode is
// another file from the same dead source. Now Core also remembers, for each show, the SOURCE that failed (the add-on and
// its release, or its debrid service and release group) and the one that then played, and starts the next episode with
// the one that worked. Pure, no imports, so node's test runner reads it (showSourceRules.test.mjs).
//
// Nothing here holds a link: a source is described by names only (add-on, release, service, group, quality), and the
// store keeps only one-way hashes of those (showSources.ts).

/** What describes a source across a show's episodes. */
export type SourceParts = { provider?: string; bingeGroup?: string; service?: string; releaseGroup?: string; quality?: string };
/** `fine`: this release from this add-on; `coarse`: anything from this add-on through this service. */
export type SourceKeys = { fine: string; coarse: string };

/** A show's memory: hashed source keys, when each failed (ms), the one that last played for real. */
export type ShowMemory = {
  failed: Record<string, number>;
  /** Coarse key → when its sources failed (most recent few), so one dead debrid service sinks for the whole show. */
  coarseFailed: Record<string, number[]>;
  worked?: { fine: string; coarse: string; at: number };
  at: number;
};

/** A failure counts for three days (an overnight binge, and the evening after). */
export const SHOW_FAILED_FOR_MS = 3 * 24 * 60 * 60 * 1000;
/** The source that played is remembered for a month. */
export const SHOW_WORKED_FOR_MS = 30 * 24 * 60 * 60 * 1000;
/** Two different releases through the same add-on and service failing for the show sink that service for the show. */
export const COARSE_FAILS = 2;
/** At most this many shows are kept; the oldest go first. */
export const MAX_SHOWS = 200;

const clean = (value: string | undefined) => (value ?? "").trim().toLowerCase();

/** The keys of a source, by names only. With Stremio's bingeGroup (the add-on's own name for "this release, across the
 *  season") that is the release; without it, the service, release group and quality stand in for it. */
export function sourceKeys(parts: SourceParts): SourceKeys {
  const provider = clean(parts.provider) || "add-on";
  const coarse = `c:${provider}|${clean(parts.service)}`;
  const fine = parts.bingeGroup?.trim()
    ? `b:${provider}|${clean(parts.bingeGroup)}`
    : `s:${provider}|${clean(parts.service)}|${clean(parts.releaseGroup)}|${clean(parts.quality)}`;
  return { fine, coarse };
}

export function emptyMemory(now: number): ShowMemory {
  return { failed: {}, coarseFailed: {}, at: now };
}

/** The memory without anything past its time. */
export function freshMemory(memory: ShowMemory | undefined, now: number): ShowMemory {
  if (!memory || typeof memory !== "object") return emptyMemory(now);
  const live = (at: unknown) => typeof at === "number" && Number.isFinite(at) && now - at < SHOW_FAILED_FOR_MS && at <= now + 60_000;
  const failed = Object.fromEntries(Object.entries(memory.failed ?? {}).filter(([key, at]) => key && live(at)));
  const coarseFailed = Object.fromEntries(Object.entries(memory.coarseFailed ?? {})
    .map(([key, list]) => [key, (Array.isArray(list) ? list : []).filter(live).slice(-4)] as const)
    .filter(([key, list]) => key && list.length > 0));
  const worked = memory.worked && typeof memory.worked.at === "number" && now - memory.worked.at < SHOW_WORKED_FOR_MS && memory.worked.at <= now + 60_000
    ? memory.worked : undefined;
  return { failed, coarseFailed, worked, at: typeof memory.at === "number" ? memory.at : now };
}

/** A source that failed for this show (an error clip, no picture in time). The one that worked loses its mark if it fails. */
export function noteFailed(memory: ShowMemory | undefined, keys: SourceKeys, now: number): ShowMemory {
  const base = freshMemory(memory, now);
  const wasNew = !(keys.fine in base.failed);
  const coarse = wasNew ? [...(base.coarseFailed[keys.coarse] ?? []), now].slice(-4) : base.coarseFailed[keys.coarse] ?? [now];
  const worked = base.worked && base.worked.fine === keys.fine ? undefined : base.worked;
  return { failed: { ...base.failed, [keys.fine]: now }, coarseFailed: { ...base.coarseFailed, [keys.coarse]: coarse }, worked, at: now };
}

/** A source that played for real (past two minutes, long enough): it goes first next time, and its failure is forgotten. */
export function noteWorked(memory: ShowMemory | undefined, keys: SourceKeys, now: number): ShowMemory {
  const base = freshMemory(memory, now);
  const { [keys.fine]: _gone, ...failed } = base.failed;
  const { [keys.coarse]: _coarse, ...coarseFailed } = base.coarseFailed;
  return { failed, coarseFailed, worked: { fine: keys.fine, coarse: keys.coarse, at: now }, at: now };
}

/** How a source stands for the show: failed (goes last, never the Best match) and worked (goes first). */
export function verdict(memory: ShowMemory | undefined, keys: SourceKeys, now: number): { failed: boolean; worked: boolean; workedService: boolean } {
  const base = freshMemory(memory, now);
  const failed = keys.fine in base.failed || (base.coarseFailed[keys.coarse]?.length ?? 0) >= COARSE_FAILS && base.worked?.coarse !== keys.coarse;
  const worked = !failed && base.worked?.fine === keys.fine;
  const workedService = !failed && !worked && base.worked?.coarse === keys.coarse;
  return { failed, worked, workedService };
}

/** Pure: the order to try, given each candidate's verdict: the one that worked first, then the same add-on and service,
 *  then the rest as they came, and the ones that failed last. Stable within each group. */
export function orderByShow<T>(items: readonly T[], judge: (item: T) => { failed: boolean; worked: boolean; workedService: boolean }): T[] {
  const rank = (item: T) => { const v = judge(item); return v.failed ? 3 : v.worked ? 0 : v.workedService ? 1 : 2; };
  return items.map((item, index) => ({ item, index, rank: rank(item) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index).map(({ item }) => item);
}

/** The shows to keep when there are too many: the most recently used. */
export function trimShows(shows: Record<string, ShowMemory>, now: number): Record<string, ShowMemory> {
  const entries = Object.entries(shows).map(([id, memory]) => [id, freshMemory(memory, now)] as const)
    .filter(([, memory]) => Object.keys(memory.failed).length || Object.keys(memory.coarseFailed).length || memory.worked);
  return Object.fromEntries(entries.sort((a, b) => b[1].at - a[1].at).slice(0, MAX_SHOWS));
}
