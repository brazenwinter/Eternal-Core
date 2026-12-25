// Stremio's playback sources in plain words (Core 1.2.0, approved preview "Ways to watch", 19 Dec 2026):
// a quality pill, picture and sound extras, the size, how fast it starts (from the people sharing it, or
// instant for cached and direct links), the languages and the add-on it comes from. The raw release name
// is only shown in the full details (X). Everything here is read from the add-on's own text.
import type { Stream, Subtitle } from "../../stremio";
import { cinemaStreamDetails, mediaLanguageTag } from "../../views/cinemaStreamDetails";
import { groupOf, hdrTagOf, identityOf, marksOf, wayFacts, type HdrTag, type QualityGroup, type Readiness } from "./wayRules";

export type Speed = "fast" | "pause" | "slow";
export type QualityFilter = "best" | "4k" | "1080p" | "720p";
export const QUALITY_FILTERS: { id: QualityFilter; label: string }[] = [
  { id: "best", label: "Best first" }, { id: "4k", label: "4K" }, { id: "1080p", label: "1080p" }, { id: "720p", label: "720p" },
];

export type StreamInfo = {
  /** 4320, 2160, 1440, 1080, 720, 480 or undefined when the add-on doesn't say. */
  height?: number;
  /** The pill: "4K HDR", "4K", "1080p", "720p", "SD". */
  pill?: string;
  dolbyVision: boolean;
  hdr10Plus: boolean;
  hdr10: boolean;
  hlg: boolean;
  /** "Dolby Vision", "HDR10" … as shown on the row. */
  picture: string[];
  videoCodec?: string;
  channels?: "7.1" | "5.1" | "2.0" | "1.0";
  atmos: boolean;
  audioCodec?: string;
  /** "7.1 surround", "Stereo" … (with "Atmos" as its own extra). */
  sound: string[];
  size?: string;
  sizeBytes?: number;
  seeders?: number;
  /** Cached on a debrid service, or a direct link: plays at once. */
  instant: boolean;
  speed?: Speed;
  languages: string[];
  provider?: string;
  fileName?: string;
  /** 3.2.0 (V2): plays at once ("ready") or has to download first. 3.3.0 (V1): or "unchecked", a debrid way whose add-on
   *  didn't say; the Best match falls back to those, then to debrid ways that download (never to people sharing a torrent). */
  readiness: Readiness;
  /** 3.3.0: shared by people (a torrent with no debrid service): never the Best match, never autoplayed. */
  p2p: boolean;
  /** 3.3.0: the cached/uncached marks the add-on wrote (symbols and service codes only), for the log. */
  marks: string[];
  /** 3.2.0: the add-on marked it as one its debrid service still has to fetch. */
  uncachedMarked: boolean;
  /** 3.2.0 (V1): the debrid service it comes through ("Real-Debrid" …), its release group, its quality chip, and
   *  what makes two ways the same file (Ways to watch shows one of each). */
  service?: string;
  releaseGroup?: string;
  group: QualityGroup;
  identity: string;
  /** 3.2.0: "Dolby Vision" or "HDR10" when the add-on's words say so (wayRules.ts hdrTagOf): the one tag a row adds. */
  hdrTag?: HdrTag;
};

const SPEED_FAST = 50;
const SPEED_PAUSE = 10;

function seedersOf(stream: Stream, text: string): number | undefined {
  const loose = stream as Stream & { behaviorHints?: { seeders?: unknown; seeds?: unknown } };
  const raw = [stream.seeders, stream.seeds, loose.behaviorHints?.seeders, loose.behaviorHints?.seeds,
    text.match(/(?:\b(?:seeders?|seeds)\s*[:=]?|[👤👥🌱]\uFE0F?)\s*(\d[\d.,]*(?:[KM]\b)?)/iu)?.[1],
    text.match(/\b(\d[\d.,]*(?:[KM]\b)?)\s+(?:seeders?|seeds)\b/i)?.[1]]
    .find((value) => (typeof value === "number" && Number.isFinite(value) && value >= 0) || (typeof value === "string" && /^\d[\d.,]*[KM]?$/i.test(value)));
  if (typeof raw === "number") return Math.round(raw);
  if (typeof raw !== "string") return undefined;
  const scale = /k$/i.test(raw) ? 1000 : /m$/i.test(raw) ? 1_000_000 : 1;
  const digits = raw.replace(/[KM]$/i, "");
  // "1.2K" is a decimal; "1,240" or "1.240" are thousands.
  const number = scale > 1 ? Number(digits.replace(",", ".")) : Number(digits.replace(/[.,]/g, ""));
  return Number.isFinite(number) ? Math.round(number * scale) : undefined;
}

const UNITS: Record<string, number> = { K: 1e3, M: 1e6, G: 1e9, T: 1e12 };
function bytesOf(size: string | undefined): number | undefined {
  const match = size?.match(/([\d]+(?:[.,]\d+)?)\s*([KMGT])i?B/i);
  if (!match) return undefined;
  const value = Number(match[1].replace(",", "."));
  return Number.isFinite(value) ? value * UNITS[match[2].toUpperCase()] : undefined;
}

export function formatSize(bytes: number, locale: string) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes, unit = 0;
  while (value >= 1000 && unit < units.length - 1) { value /= 1000; unit++; }
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: value < 10 && unit > 1 ? 1 : 0 }).format(value)} ${units[unit]}`;
}

function heightOf(text: string): number | undefined {
  if (/\b(?:4320p|8k)\b/i.test(text)) return 4320;
  if (/\b(?:2160p|4k|uhd)\b/i.test(text)) return 2160;
  if (/\b1440p\b/i.test(text)) return 1440;
  if (/\b(?:1080p|1080i|fhd)\b/i.test(text)) return 1080;
  if (/\b720p\b/i.test(text)) return 720;
  if (/\b(?:576p|480p|360p|sd|dvdrip|dvdscr)\b/i.test(text)) return 480;
  return undefined;
}

export function streamInfo(stream: Stream, locale: string): StreamInfo {
  const loose = stream as Stream & { behaviorHints?: { filename?: unknown; videoSize?: unknown } };
  const fileName = typeof loose.behaviorHints?.filename === "string" ? loose.behaviorHints.filename : undefined;
  const text = [stream.name, stream.title, stream.description, fileName].filter((value): value is string => typeof value === "string").join("\n");
  const details = cinemaStreamDetails(stream, locale);
  const height = heightOf(text);
  const dolbyVision = /\b(?:dolby[ ._-]?vision|dovi|dv)\b/i.test(text);
  const hdr10Plus = /\bhdr10(?:\+|plus)/i.test(text);
  const hlg = /\bhlg\b/i.test(text);
  const hdr10 = !hdr10Plus && /\bhdr(?:10)?\b/i.test(text) || hdr10Plus;
  const hdr = dolbyVision || hdr10 || hlg;
  const picture = [dolbyVision && "Dolby Vision", hdr10Plus ? "HDR10+" : hdr10 && !dolbyVision ? "HDR10" : undefined, hlg && !dolbyVision && !hdr10 && "HLG"]
    .filter((value): value is string => !!value);
  const videoCodec = /\b(?:hevc|[xh][ .]?265)\b/i.test(text) ? "HEVC" : /\bav1\b/i.test(text) ? "AV1"
    : /\b(?:avc|[xh][ .]?264)\b/i.test(text) ? "H.264" : undefined;
  // Never "5.1 GB": a number followed by a size unit isn't sound.
  const channel = (number: string) => new RegExp(`(?<![\\d.])${number.replace(".", "[ .]")}(?![\\d]|\\s*[KMGT]i?B)`, "i").test(text);
  const channels = channel("7.1") ? "7.1" : channel("5.1") ? "5.1" : channel("2.0") || /\bstereo\b/i.test(text) ? "2.0" : channel("1.0") || /\bmono\b/i.test(text) ? "1.0" : undefined;
  const atmos = /\batmos\b/i.test(text);
  const audioCodec = /\btrue[ .-]?hd\b/i.test(text) ? "Dolby TrueHD" : /\bdts[ .-]?x\b/i.test(text) ? "DTS:X"
    : /\bdts[ .-]?hd(?:[ .-]?ma)?\b/i.test(text) ? "DTS-HD" : /\bdts\b/i.test(text) ? "DTS"
    : /\b(?:ddp|dd\+|e-?ac-?3)/i.test(text) ? "Dolby Digital Plus" : /\b(?:dd|ac-?3)(?=[\d .]|\b)/i.test(text) ? "Dolby Digital"
    : /\baac\b/i.test(text) ? "AAC" : /\bflac\b/i.test(text) ? "FLAC" : /\bopus\b/i.test(text) ? "Opus" : undefined;
  const sound = [channels === "7.1" ? "7.1 surround" : channels === "5.1" ? "5.1 surround" : channels === "2.0" ? "Stereo" : channels === "1.0" ? "Mono" : undefined,
    atmos ? "Atmos" : undefined].filter((value): value is string => !!value);
  const hintedSize = typeof loose.behaviorHints?.videoSize === "number" && loose.behaviorHints.videoSize > 0 ? loose.behaviorHints.videoSize : undefined;
  const sizeBytes = hintedSize ?? bytesOf(details.size);
  const size = sizeBytes ? formatSize(sizeBytes, locale) : details.size;
  const seeders = seedersOf(stream, text);
  // Debrid add-ons mark what they have ready ([RD+], ⚡, "Instant"); a plain http link plays straight away too.
  // 3.2.0 (V2): but a debrid link it still has to fetch is https as well: marked uncached, or a debrid link with no mark,
  // it "has to download first" (wayRules.ts), is never "fast" and never the Best match.
  const direct = !stream.infoHash && !!stream.url && /^https?:/i.test(stream.url);
  const facts = wayFacts({ text, name: typeof stream.name === "string" ? stream.name : undefined, direct, torrent: !!stream.infoHash, fileName: fileName ?? details.name });
  const instant = facts.readiness === "ready" && (direct || !stream.infoHash);
  // 3.3.0: a debrid way nobody checked makes no promise either way.
  const speed: Speed | undefined = instant ? "fast" : facts.readiness === "unchecked" ? undefined : facts.uncachedMarked || (direct && facts.service) ? "slow"
    : seeders === undefined ? undefined : seeders >= SPEED_FAST ? "fast" : seeders >= SPEED_PAUSE ? "pause" : "slow";
  const pill = height === undefined ? undefined : height >= 2160 ? (height > 2160 ? "8K" : hdr ? "4K HDR" : "4K")
    : height >= 1440 ? "1440p" : height >= 1080 ? "1080p" : height >= 720 ? "720p" : "SD";
  const languages = details.languages.length
    ? details.languages.map(({ label }) => label.charAt(0).toLocaleUpperCase(locale) + label.slice(1))
    : details.language ? [details.language] : [];
  return { height, pill, dolbyVision, hdr10Plus, hdr10, hlg, picture, videoCodec, channels, atmos, audioCodec, sound, size, sizeBytes,
    seeders, instant, speed, languages, provider: stream.provider, fileName: fileName ?? details.name,
    readiness: facts.readiness, p2p: !!stream.infoHash && !direct && !facts.service, marks: marksOf(text), uncachedMarked: facts.uncachedMarked, service: facts.service, releaseGroup: facts.group, group: groupOf(height),
    identity: identityOf({ infoHash: stream.infoHash, fileIdx: stream.fileIdx, url: stream.url, fileName: fileName ?? details.name, sizeBytes }),
    hdrTag: hdrTagOf(text) };
}

/** What the LG C9 shows best: up to 4K, Dolby Vision and HDR10 (HDR10+ plays as its HDR10 base). */
function pictureScore(info: StreamInfo) {
  const height = info.height === undefined ? 0 : info.height > 2160 ? 700 : info.height;
  return height * 10 + (info.dolbyVision ? 300 : info.hdr10 ? 200 : info.hlg ? 100 : 0)
    + (info.atmos ? 30 : 0) + (info.channels === "7.1" ? 20 : info.channels === "5.1" ? 10 : 0);
}
const speedRank = (speed: Speed | undefined) => speed === "fast" ? 3 : speed === "pause" ? 2 : speed === undefined ? 1 : 0;

/** 3.3.0 (V1): which ways may be the Best match, best tier first: ready (marked cached, or a plain link that starts fast),
 *  then a debrid way nobody checked, then a debrid way marked as downloading ("May take a moment to start"). People
 *  sharing a torrent never are (they never autoplay), nor a way that failed within the day (`failed`). -1: never. */
export function bestTier(info: StreamInfo, failed = false): number {
  if (failed || info.p2p) return -1;
  if (info.speed === "fast" && info.readiness === "ready") return 0;
  if (info.readiness === "unchecked") return 1;
  if (info.readiness === "download" && info.service) return 2;
  return -1;
}

/** The row marked "Best match": the best picture the TV can show from the best tier that has one (bestTier). Core 2.0.0:
 *  `rank` is each row's add-on place in Settings › Stremio › Preferred source (lower first); the best match comes from the
 *  first add-on that has one in that tier. 3.3.0: `failed` marks ways that didn't work within the day. */
export function bestMatch(infos: StreamInfo[], playable: boolean[], rank?: number[], failed?: boolean[]): number {
  const place = (index: number) => rank?.[index] ?? 0;
  const tiers = infos.map((info, index) => playable[index] ? bestTier(info, !!failed?.[index]) : -1);
  const top = tiers.reduce((low, tier) => tier >= 0 && (low < 0 || tier < low) ? tier : low, -1);
  if (top < 0) return -1;
  let best = -1;
  infos.forEach((info, index) => {
    if (tiers[index] !== top) return;
    if (best >= 0 && place(index) !== place(best)) { if (place(index) < place(best)) best = index; return; }
    if (best < 0 || pictureScore(info) > pictureScore(infos[best])
      || (pictureScore(info) === pictureScore(infos[best]) && (info.seeders ?? Infinity) > (infos[best].seeders ?? Infinity))) best = index;
  });
  return best;
}

/** The order of a filter: "Best first" puts the best match on top, then by picture, then by how fast it starts.
 *  Core 2.0.0: the preferred add-on's rows before the others' (`rank`, as for bestMatch). */
export function orderStreams(infos: StreamInfo[], filter: QualityFilter, best: number, rank?: number[], failed?: boolean[]): number[] {
  const place = (index: number) => rank?.[index] ?? 0;
  const indexes = infos.map((_, index) => index).filter((index) => {
    const height = infos[index].height;
    return filter === "best" || (filter === "4k" ? (height ?? 0) >= 2160 : filter === "1080p" ? height === 1080 || height === 1440 : height === 720);
  });
  // 3.2.0 (V2): ready ways before those that have to download first, whatever their picture. 3.3.0: unchecked ways between
  // them, and a way that didn't work within the day after all the others.
  const later = (index: number) => (failed?.[index] ? 10 : 0) + (infos[index].readiness === "ready" ? 0 : infos[index].readiness === "unchecked" ? 1 : 2);
  return indexes.sort((a, b) => Number(b === best) - Number(a === best)
    || later(a) - later(b)
    || place(a) - place(b)
    || pictureScore(infos[b]) - pictureScore(infos[a])
    || speedRank(infos[b].speed) - speedRank(infos[a].speed)
    || (infos[b].seeders ?? 0) - (infos[a].seeders ?? 0) || a - b);
}

/** How close two sources' pictures are (for the next episode on the same add-on): height first, then HDR kind. */
export function qualityDistance(a: StreamInfo, b: StreamInfo) {
  const height = (info: StreamInfo) => info.height ?? 1080;
  const hdr = (info: StreamInfo) => info.dolbyVision ? 3 : info.hdr10 ? 2 : info.hlg ? 1 : 0;
  return Math.abs(height(a) - height(b)) * 10 + Math.abs(hdr(a) - hdr(b));
}

export { pictureScore, speedRank };

/** The subtitle languages a source comes with (its own and the title's), by name. */
export function subtitleNames(stream: Stream, shared: Subtitle[], locale: string): string[] {
  const own = Array.isArray(stream.subtitles) ? stream.subtitles : [];
  const names = new Intl.DisplayNames(locale, { type: "language" });
  const seen = new Set<string>();
  for (const { lang } of [...own, ...shared]) {
    if (typeof lang !== "string" || !lang.trim()) continue;
    let name = lang.trim();
    try { name = names.of(mediaLanguageTag(name, locale) || name) ?? name; } catch { /* keep the code */ }
    seen.add(name.charAt(0).toLocaleUpperCase(locale) + name.slice(1));
  }
  return [...seen];
}
