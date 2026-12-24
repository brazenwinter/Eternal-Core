// Core 3.2.0 (3.1.0 tour V1 "other ways to watch should expand with more options" and V2 "debrid doesn't load"): what
// a way to watch really is, read from the add-on's own words. Pure (no imports), so node's test runner reads it
// (wayRules.test.mjs); streamInfo.ts and Ways to watch use it.
//
// V2: Core called every https link "Starts fast", but a debrid service's link to a file it doesn't have yet is https
// too: the service has to fetch the torrent first, and playback waits or never starts. Now a way is "ready" only when
// its add-on marks it cached ([RD+], ⚡, "cached", "instant") or it is a plain link with no debrid service in it;
// marked uncached ([RD download], ⏳, "uncached"), a debrid link with no mark, or a torrent shared by people "has to
// download first". Ready ways rank first and only they can be the Best match. Works for any debrid service.

export type Readiness = "ready" | "download";
export type WayFacts = { readiness: Readiness; service?: string; group?: string; uncachedMarked: boolean };

/** Debrid services by the short marks add-ons use, and their names. */
const SERVICES: [RegExp, string][] = [
  [/\bRD\b|real[\s-]?debrid/i, "Real-Debrid"], [/\bAD\b|all[\s-]?debrid/i, "AllDebrid"], [/\bPM\b|premiumize/i, "Premiumize"],
  [/\bTB\b|torbox/i, "TorBox"], [/\bDL\b|debrid[\s-]?link/i, "Debrid-Link"], [/\bOC\b|offcloud/i, "Offcloud"], [/\bED\b|easy[\s-]?debrid/i, "EasyDebrid"],
  [/\bPKP?\b|pikpak/i, "PikPak"], [/\bST\b|seedr/i, "Seedr"], [/\bEN\b|easynews/i, "Easynews"],
];
const CACHED = /\[(?:RD|AD|PM|TB|DL|OC|ED|PKP?|EN|ST)\+\]|⚡|\binstant\b|(?<!un|not\s)\bcached\b/iu;
const UNCACHED = /\[(?:RD|AD|PM|TB|DL|OC|ED|PKP?|EN|ST)(?:\s*download|\s*⏳|)\]|⏳|⬇️?|\buncached\b|\bnot\s+cached\b|\bdownload\s+(?:first|required)\b/iu;

/** The debrid service a way comes through, from the marks in its name and title (null: none). */
export function serviceOf(text: string): string | undefined {
  // Marks sit in brackets or beside the cached/uncached signs; whole words only, so "RD" inside a name doesn't count.
  const marks = [...text.matchAll(/\[([A-Z]{2,5})(?:\+|\s*download|\s*⏳)?\]/g)].map((match) => match[1]);
  for (const mark of marks) for (const [pattern, name] of SERVICES) if (pattern.test(mark)) return name;
  for (const [pattern, name] of SERVICES) {
    const source = pattern.source.split("|").slice(1).join("|");
    if (source && new RegExp(source, "i").test(text)) return name;
  }
  const near = text.match(/(?:⚡|⏳)\s*([A-Z]{2,5})\b|\b([A-Z]{2,5})\s*(?:⚡|⏳)/u);
  const code = near?.[1] ?? near?.[2];
  if (code) for (const [pattern, name] of SERVICES) if (pattern.test(code)) return name;
  return undefined;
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

/** Whether a way plays at once or has to download first, its debrid service and release group. `direct`: a plain
 *  http(s) link with no torrent behind it; `torrent`: an info hash (people sharing it). */
export function wayFacts({ text, direct, torrent, fileName }: { text: string; direct: boolean; torrent: boolean; fileName?: string }): WayFacts {
  const service = serviceOf(text);
  const uncachedMarked = UNCACHED.test(text) && !/\[(?:RD|AD|PM|TB|DL|OC|ED|PKP?|EN|ST)\+\]/i.test(text.match(UNCACHED)?.[0] ?? "");
  const cached = !uncachedMarked && CACHED.test(text);
  const readiness: Readiness = cached ? "ready" : uncachedMarked ? "download" : direct && !service && !torrent ? "ready" : "download";
  return { readiness, service, group: releaseGroupOf(fileName), uncachedMarked };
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
  const state = way.readiness === "ready" ? "cached" : way.uncachedMarked ? "uncached" : "unknown";
  return [way.quality, way.provider || "add-on", way.service || "no debrid", state].join(" · ");
}

/** 3.2.0 (V2, Aster 1.2's idea): a stream counts as started once its clock has run 1.5 s, whether or not the player
 *  has said a picture is up yet (a dead link still fails). `first`: the clock when it first moved. */
export const RUNNING_REVEAL_S = 1.5;
export function clockHasRun(first: number | undefined, now: number): boolean {
  return first !== undefined && Number.isFinite(now) && now - first >= RUNNING_REVEAL_S;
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
