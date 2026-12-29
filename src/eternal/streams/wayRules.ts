// Core 3.2.0 (3.1.0 tour V1 "other ways to watch should expand with more options" and V2 "debrid doesn't load"): what
// a way to watch really is, read from the add-on's own words. Pure (no imports), so node's test runner reads it
// (wayRules.test.mjs); streamInfo.ts and Ways to watch use it.
//
// V2: Core called every https link "Starts fast", but a debrid service's link to a file it doesn't have yet is https
// too: the service has to fetch the torrent first, and playback waits or never starts. Now a way is "ready" only when
// its add-on marks it cached ([RD+], ⚡, "cached", "instant") or it is a plain link with no debrid service in it;
// marked uncached ([RD download], ⏳, "uncached"), a debrid link with no mark, or a torrent shared by people "has to
// download first". Ready ways rank first and only they can be the Best match. Works for any debrid service.
// 3.3.0 (V1, board Tour32Ways): a third state, "unchecked", and the Best match falls back to it (see below).

export type Readiness = "ready" | "unchecked" | "download";
export type WayFacts = { readiness: Readiness; service?: string; group?: string; uncachedMarked: boolean; mark: CacheMark };

// Core 3.3.0 (his 3.2.0 tour, V1: every TorBox way read "Has to download first", so nothing had a Best match and nothing
// autoplayed, yet each started in 4 to 5 s). Three states now: "ready" (marked cached, or a plain link), "unchecked" (a
// debrid link whose add-on didn't say, a bare [TB], or a mark Core doesn't know) and "download" (clearly marked uncached).
// Core reads every formatter AIOStreams ships (packages/core/src/utils/formatter-definitions.ts):
//   torrentio   [TB+] / [TB download]          gdrive, lightgdrive  [TB⚡] / [TB⏳]
//   torbox      (Instant TB) / (TB)            minimalisticgdrive   🎫 / 🎟️
//   prism       ⚡Ready (TB) / ❌ Not Ready      tamtaro              ⚡ / ⏳ (with zero-width joiners)
//   and the plain form [TB] ⚡ / [TB] ⏳ / [TB] (the last one means the service wasn't asked: "unchecked").
// The mark beside the service code in the way's name line wins; the whole text counts only when the name has none, and two
// marks that disagree there leave it unchecked. A ⬇ counts only beside a service code.

/** Debrid services by the short marks add-ons use (AIOStreams' shortName), and their names. */
const SERVICES: [RegExp, string][] = [
  [/\bRD\b|real[\s-]?debrid/i, "Real-Debrid"], [/\bAD\b|all[\s-]?debrid/i, "AllDebrid"], [/\bPM\b|premiumize/i, "Premiumize"],
  [/\bTB\b|torbox/i, "TorBox"], [/\bDL\b|debrid[\s-]?link/i, "Debrid-Link"], [/\bOC\b|offcloud/i, "Offcloud"], [/\bED\b|easy[\s-]?debrid/i, "EasyDebrid"],
  [/\bPKP?\b|pikpak/i, "PikPak"], [/\bSDR\b|seedr/i, "Seedr"], [/\bEN\b|easynews/i, "Easynews"], [/\bDR\b|debrider/i, "Debrider"],
  [/\bTR\b|torrin/i, "Torrin"], [/\bST\b|stremthru/i, "StremThru"],
];
const CODES = "RD|AD|PM|TB|DL|OC|ED|PKP?|SDR|EN|DR|TR|ST";
/** Service codes that are also two-letter language tags. */
const LANGUAGE_LIKE = /^(?:EN|TR)$/;

/** The debrid service a way comes through, from the marks in its name and title (null: none). */
export function serviceOf(text: string): string | undefined {
  // Marks sit in brackets or parentheses, or beside the cached/uncached signs; whole words only, so "RD" inside a name
  // doesn't count. 3.3.0: also (Instant TB), (TB), [TB⚡] and the codes AIOStreams added (SDR, DR, TR).
  // 3.4.0 (code check N0549): [EN] and [TR] are also language tags, so those two count bare only with a cache sign or "Instant".
  const marks = [...text.matchAll(/[[(]([Ii]nstant\s+)?([A-Z]{2,5})(\+|\s*download|\s*⏳|\s*⚡\uFE0F?|\s*⬇\uFE0F?)?[\])]/gu)]
    .filter((match) => !LANGUAGE_LIKE.test(match[2]) || !!match[1] || !!match[3]).map((match) => match[2]);
  for (const mark of marks) for (const [pattern, name] of SERVICES) if (pattern.test(mark)) return name;
  for (const [pattern, name] of SERVICES) {
    const source = pattern.source.split("|").slice(1).join("|");
    if (source && new RegExp(source, "i").test(text)) return name;
  }
  const near = text.match(/(?:⚡|⏳|⬇)\uFE0F?\s*([A-Z]{2,5})\b|\b([A-Z]{2,5})\s*(?:⚡|⏳|⬇)/u);
  const code = near?.[1] ?? near?.[2];
  if (code) for (const [pattern, name] of SERVICES) if (pattern.test(code)) return name;
  return undefined;
}

export type CacheMark = "cached" | "uncached" | "none";

/** Marks tied to a service code: the surest kind. */
const CACHED_CODED = [
  new RegExp(`\\[(?:${CODES})\\s*(?:\\+|⚡\uFE0F?)\\]`, "iu"),      // [TB+] torrentio, [TB⚡] gdrive
  new RegExp(`\\[(?:${CODES})\\]\\s*⚡`, "iu"),                       // [TB] ⚡
  new RegExp(`\\(\\s*instant\\s+(?:${CODES})\\s*\\)`, "iu"),           // (Instant TB) torbox
  new RegExp(`⚡\uFE0F?\\s*(?:${CODES})\\b|\\b(?:${CODES})\\s*⚡`, "u"),   // ⚡ TB, TB ⚡
];
const UNCACHED_CODED = [
  new RegExp(`\\[(?:${CODES})\\s*(?:download|⏳|⬇\uFE0F?)\\]`, "iu"),  // [TB download] torrentio, [TB⏳] gdrive
  new RegExp(`\\[(?:${CODES})\\]\\s*(?:⏳|⬇)`, "iu"),                 // [TB] ⏳
  new RegExp(`(?:⏳|⬇\uFE0F?)\\s*(?:${CODES})\\b|\\b(?:${CODES})\\s*(?:⏳|⬇)`, "u"), // ⏳ TB, TB ⬇
];
/** Marks that stand alone. */
const CACHED_LOOSE = [/⚡\uFE0F?\s*ready\b/iu, /🎫/u, /⚡/u, /\binstant\b/iu, /(?<!un|not\s)\bcached\b/iu];
const UNCACHED_LOOSE = [/❌\uFE0F?\s*not\s+ready\b|\bnot\s+ready\b/iu, /🎟/u, /⏳/u, /\buncached\b|\bnot\s+cached\b|\bdownload\s+(?:first|required)\b/iu];

function markIn(text: string): CacheMark | "both" {
  const any = (list: RegExp[]) => list.some((pattern) => pattern.test(text));
  const coded = [any(CACHED_CODED), any(UNCACHED_CODED)];
  if (coded[0] !== coded[1]) return coded[0] ? "cached" : "uncached";
  if (coded[0]) return "both";
  // "Not Ready" holds "Ready" and "uncached" holds "cached": the uncached words are checked against the cached ones' text.
  const uncached = any(UNCACHED_LOOSE);
  const cached = CACHED_LOOSE.some((pattern) => pattern.test(uncached ? text.replace(/❌\uFE0F?\s*not\s+ready\b|\bnot\s+ready\b/giu, "") : text));
  return cached && uncached ? "both" : cached ? "cached" : uncached ? "uncached" : "none";
}

/** What the add-on says about a way being on its debrid service already: its name line first, then all its words. */
export function cacheMarkOf(text: string, name?: string): CacheMark {
  if (name) {
    const first = markIn(name);
    if (first === "cached" || first === "uncached") return first;
    if (first === "both") return "none";
  }
  const all = markIn(text);
  return all === "both" ? "none" : all;
}

/** The marks a way carries, for the log: brackets, service codes beside a sign, and the signs and words that say cached or
 *  not. Symbols and codes only: never a name, a title or an address. */
export function marksOf(text: string): string[] {
  const found = new Set<string>();
  const add = (mark: string) => {
    const clean = mark.replace(/[\u200B-\u200D\u2060\uFE0F]/gu, "").replace(/\s+/g, " ").trim();
    if (clean && ![...found].some((kept) => kept.toLowerCase().includes(clean.toLowerCase()))) found.add(clean);
  };
  for (const match of text.matchAll(new RegExp(`\\[(?:${CODES})(?:\\s*(?:\\+|download|⚡|⏳|⬇))?\\](?:\\s*[⚡⏳⬇])?`, "giu"))) add(match[0]);
  for (const match of text.matchAll(new RegExp(`\\((?:instant\\s+)?(?:${CODES})\\)`, "giu"))) add(match[0]);
  for (const match of text.matchAll(/⚡\uFE0F?\s*ready\b|❌\uFE0F?\s*not\s+ready\b|\b(?:uncached|not\s+cached|instant)\b|(?<!un|not\s)\bcached\b/giu)) add(match[0]);
  for (const sign of ["⚡", "⏳", "⬇", "🎫", "🎟"]) if (text.includes(sign) && ![...found].some((mark) => mark.includes(sign))) add(sign);
  return [...found];
}

/** The release group, from a file name ("Show.S02E04.1080p.WEB.x264-ORCHID.mkv" → ORCHID). */
export function releaseGroupOf(fileName: string | undefined): string | undefined {
  if (!fileName) return undefined;
  const base = fileName.replace(/\.(?:mkv|mp4|avi|m4v|ts|webm|mov)$/i, "");
  const tail = base.match(/-([A-Za-z0-9]{2,20})(?:\[[^\]]*\])?$/);
  if (tail && !/^(?:dl|rip|hd|sd|web)$/i.test(tail[1])) return tail[1];
  const lead = base.match(/^\[([^\]]{2,24})\]/);
  return lead?.[1];
}

/** Whether a way plays at once, hasn't been checked, or has to download first; its debrid service and release group.
 *  `direct`: a plain http(s) link with no torrent behind it; `torrent`: an info hash (people sharing it); `name`: the way's
 *  first line (stream.name), where formatters put the mark beside the service code. */
export function wayFacts({ text, name, direct, torrent, fileName }: { text: string; name?: string; direct: boolean; torrent: boolean; fileName?: string }): WayFacts {
  const service = serviceOf(text);
  const mark = cacheMarkOf(text, name);
  const readiness: Readiness = mark === "cached" ? "ready" : mark === "uncached" ? "download"
    : direct && !service && !torrent ? "ready"
    : service && !torrent ? "unchecked"
    : direct && service ? "unchecked" : "download";
  return { readiness, service, group: releaseGroupOf(fileName), uncachedMarked: mark === "uncached", mark };
}

/** A way's quality group for Ways to watch's chips. */
export type QualityGroup = "4k" | "1080p" | "720p" | "smaller";
export const QUALITY_GROUPS: { id: QualityGroup; label: string }[] = [
  { id: "4k", label: "4K" }, { id: "1080p", label: "1080p" }, { id: "720p", label: "720p" }, { id: "smaller", label: "Smaller" },
];
export function groupOf(height: number | undefined): QualityGroup {
  return (height ?? 0) >= 2160 ? "4k" : (height ?? 0) >= 1080 ? "1080p" : height === 720 ? "720p" : "smaller";
}

/** The same file offered twice: the same torrent and file, the same link, or the same file name and size. */
export function identityOf(way: { infoHash?: string; fileIdx?: number; url?: string; fileName?: string; sizeBytes?: number }): string {
  if (way.infoHash) return `h:${way.infoHash.toLowerCase()}:${way.fileIdx ?? 0}`;
  if (way.fileName && way.sizeBytes) return `f:${way.fileName.toLowerCase()}:${Math.round(way.sizeBytes / 1e6)}`;
  if (way.url) return `u:${way.url}`;
  return "";
}

/** Indexes of the ways to keep: the first of each identical file (in the order given); identity-less ways all stay. */
export function uniqueWays(identities: string[]): number[] {
  const seen = new Set<string>();
  const kept: number[] = [];
  identities.forEach((identity, index) => {
    if (identity && seen.has(identity)) return;
    if (identity) seen.add(identity);
    kept.push(index);
  });
  return kept;
}

/** The log's words for a picked way: quality · add-on · service · cached|uncached|unknown. */
export function pickWords(way: { quality: string; provider?: string; service?: string; readiness: Readiness; uncachedMarked: boolean }): string {
  const state = way.readiness === "ready" ? "cached" : way.uncachedMarked ? "uncached" : way.readiness === "unchecked" ? "not checked" : "unknown";
  return [way.quality, way.provider || "add-on", way.service || "no debrid", state].join(" · ");
}

/** V2: a way picked by hand gets this long to show a first picture before the next way is tried. */
export const HAND_GRACE_MS = 20_000;

// ---- 3.2.0 (V3, board Tour31Ways): the starting screen names the step it waits on ----

/** The way being opened, as the starting screen tells it. */
export type StartingWay = { service?: string; readiness: Readiness; torrent: boolean; provider?: string; nextAfter: boolean };
export type StartingStage = "opening" | "buffering";

/** The three steps (add-ons, then the debrid service or the people sharing it or the link, then buffering), which one it
 *  waits on (0 to 2), and what to say. Words come back untranslated with their values, for t(). */
export function startingSteps(way: StartingWay | null, stage: StartingStage): { labels: string[]; at: number; message: string; values: Record<string, string> } {
  const service = way?.service;
  const middle = service ?? (way?.torrent ? "People sharing it" : "The link");
  const at = stage === "buffering" ? 2 : 1;
  const message = at === 2 ? "Buffering a few seconds"
    : service ? (way?.readiness === "ready" ? "{service} is getting it ready" : "{service} is downloading it first")
    : way?.torrent ? "Finding people sharing it" : "Opening the link";
  return { labels: ["Add-ons", middle, "Buffering"], at, message, values: service ? { service } : {} };
}

/** How full the starting line is at a step: a fifth for asking the add-ons, half at the service, most while buffering. */
export function startingFill(at: number): number { return Math.min(1, 0.2 + 0.3 * at); }

/** The Other ways list: how many of a group's rows are below the four in view (the window follows the focused row). */
export function waysBelow(total: number, focusedRow: number, shown = 4): number {
  const last = Math.max(shown - 1, focusedRow);
  return Math.max(0, total - (last + 1));
}

// ---- 3.2.0 (his yes, 24 Dec): the HDR tag on a way and on Play best match's line ----

export type HdrTag = "Dolby Vision" | "HDR10";
/** Letters and digits on both sides make a word; dots, dashes, underscores, spaces and brackets split one. */
const ALONE_BEFORE = "(?<![A-Za-z0-9])";
const ALONE_AFTER = "(?![A-Za-z0-9])";
const DOLBY_VISION = new RegExp(`${ALONE_BEFORE}(?:dolby[ ._-]?vision|dovi|dv)${ALONE_AFTER}(?![ ._-]?rip${ALONE_AFTER})`, "i");
// "HDR10+", "HDR10Plus", "HDR10", "HDR" (bare HDR is HDR10); never "HDRip" or "HDR-Rip", which are releases, not HDR.
const HDR10 = new RegExp(`${ALONE_BEFORE}hdr(?:10(?:\\+|plus)?)?(?:${ALONE_AFTER}|(?<=\\+))(?![ ._-]?rip${ALONE_AFTER})`, "i");

/** What the TV gets from a way, read from the add-on's own words (name, title, description, file name): "Dolby Vision"
 *  wins over HDR10 when a release carries both; HDR10+ shows as HDR10 (the LG C9 plays its HDR10 base); none: no tag. */
export function hdrTagOf(text: string): HdrTag | undefined {
  if (DOLBY_VISION.test(text)) return "Dolby Vision";
  if (HDR10.test(text)) return "HDR10";
  return undefined;
}

// ---- 3.3.0 (his 3.2.0 tour, V3 and N4: an add-on's 30 s error clip played as the episode, then the next episode began) ----

/** An item this short on a title that should be long is an add-on's error clip, not the film or episode. */
export const ERROR_CLIP_S = 120;
/** A title at least this long (when its runtime is known) makes a short item, or an early end, a failed way. */
export const LONG_TITLE_S = 20 * 60;
/** An end within the first minutes of a long title is a failed way, not the episode's end. */
export const EARLY_END_S = 5 * 60;

/** Pure: whether what is playing is a failed way, from its length (`duration`, seconds, 0 while unknown), where it is,
 *  whether it ended, and the title's runtime (seconds; undefined when the add-on doesn't say). With no runtime, only an
 *  item under two minutes counts, since no film or episode is that short; a title known to be short is left alone. */
export function failedItem({ duration, position, ended, runtime }: { duration: number; position: number; ended: boolean; runtime?: number }): "clip" | "early end" | null {
  if (runtime !== undefined && runtime > 0 && runtime < LONG_TITLE_S) return null;
  if (duration > 0 && duration < ERROR_CLIP_S) return "clip";
  if (runtime !== undefined && duration > 0 && duration < EARLY_END_S) return "clip";
  if (ended && runtime !== undefined && position > 0 && position < EARLY_END_S) return "early end";
  return null;
}

/** "45 min", "1h 32m", "2 h", "92" (minutes) as seconds; undefined when it can't be read. */
export function runtimeSeconds(text: unknown): number | undefined {
  if (typeof text === "number" && Number.isFinite(text) && text > 0) return Math.round(text * 60);
  if (typeof text !== "string") return undefined;
  const hours = text.match(/(\d+(?:[.,]\d+)?)\s*h/i);
  const minutes = text.match(/(\d+)\s*m(?:in)?/i);
  if (hours || minutes) return Math.round((hours ? Number(hours[1].replace(",", ".")) * 3600 : 0) + (minutes ? Number(minutes[1]) * 60 : 0)) || undefined;
  const bare = text.trim().match(/^(\d{1,3})$/);
  return bare ? Number(bare[1]) * 60 : undefined;
}

/** The title's length to judge a way by: the episode's own, else the show's. A special (season 0) without its own length has
 *  none: a show of 45-minute episodes has real two-minute extras there. */
export function titleRuntime(video: { season?: number; runtime?: unknown } | undefined, metaRuntime: unknown): number | undefined {
  return runtimeSeconds(video?.runtime) ?? (video?.season === 0 ? undefined : runtimeSeconds(metaRuntime));
}

/** One line for the log per title: how many ways carried each mark (symbols and codes only), and how many none. */
export function marksLine(marks: string[][]): string {
  const counts = new Map<string, number>();
  let none = 0;
  for (const list of marks) {
    if (!list.length) none++;
    for (const mark of list) counts.set(mark, (counts.get(mark) ?? 0) + 1);
  }
  const parts = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 12).map(([mark, n]) => `"${mark}" ×${n}`);
  return [...parts, `none ×${none}`].join(", ");
}

/** Ways that failed (an error clip, or no picture) are dimmed for a day and tried last. */
export const FAILED_FOR_MS = 24 * 60 * 60 * 1000;
/** Pure: the identities still within their day, from what was saved (identity → when it failed). */
export function stillFailed(saved: Record<string, number>, now: number): Record<string, number> {
  return Object.fromEntries(Object.entries(saved).filter(([identity, at]) => identity && Number.isFinite(at) && now - at < FAILED_FOR_MS && at <= now + 60_000));
}

/** Pure: a one-way hash of an identity (cyrb53), so a link (which can hold a debrid key) is never kept as it is. */
export function identityHash(identity: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let index = 0; index < identity.length; index++) {
    const code = identity.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
