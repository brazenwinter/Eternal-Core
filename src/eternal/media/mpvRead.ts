// Core 3.1.0 (F3, "PIP: broken"; subtitles never carried since 2.2.0): Aster's mpv plugin refuses every synchronous read
// in mpv's "node" format (src-tauri/vendor/tauri-plugin-libmpv/src/desktop.rs, "Synchronous reads require string, flag,
// int64, or double format"), so the one-call reads of track-list, chapter-list and the crop filter's results always
// failed: no subtitles went into picture in picture, the window's Subtitles and Audio buttons saw no tracks, the
// next-episode card never found the credits, and the bars were never measured. These read the same things one
// property at a time, in the formats the plugin allows (track-list/count, then track-list/N/type and so on).
// Pure apart from the getter it is given, so node's test runner reads it (mpvRead.test.mjs).

/** One synchronous read, as tauri-plugin-libmpv-api's getProperty (it rejects on a missing property). */
export type MpvGet = (name: string, format: "string" | "flag" | "int64" | "double") => Promise<unknown>;

export type MpvTrackRead = { id: number; type: string; lang?: string; title?: string; selected?: boolean; external?: boolean; forced?: boolean;
  "external-filename"?: string };
export type MpvChapterRead = { time: number; title?: string };

/** At most this many tracks or chapters are read (a file with more is unusual; each read is one call). */
const MOST = 64;

const soft = async <T>(read: Promise<unknown>, as: (value: unknown) => T | undefined): Promise<T | undefined> => {
  try { return as(await read); } catch { return undefined; }
};
const asText = (value: unknown) => typeof value === "string" && value.length ? value : undefined;
const asNumber = (value: unknown) => { const n = typeof value === "number" ? value : Number(value); return Number.isFinite(n) ? n : undefined; };
const asFlag = (value: unknown) => value === true || value === "yes" ? true : value === false || value === "no" ? false : undefined;

/** How many entries a list property has (`<name>/count`), 0 when it can't be read. */
export async function mpvCount(get: MpvGet, name: string): Promise<number> {
  const count = await soft(get(`${name}/count`, "int64"), asNumber);
  return Math.max(0, Math.min(MOST, Math.floor(count ?? 0)));
}

/** mpv's track-list, one property at a time. Tracks whose type or id can't be read are left out. */
export async function mpvTrackList(get: MpvGet): Promise<MpvTrackRead[]> {
  const count = await mpvCount(get, "track-list");
  const tracks: MpvTrackRead[] = [];
  for (let index = 0; index < count; index++) {
    const at = `track-list/${index}`;
    const [type, id, lang, title, file, selected, external, forced] = await Promise.all([
      soft(get(`${at}/type`, "string"), asText), soft(get(`${at}/id`, "int64"), asNumber), soft(get(`${at}/lang`, "string"), asText),
      soft(get(`${at}/title`, "string"), asText), soft(get(`${at}/external-filename`, "string"), asText),
      soft(get(`${at}/selected`, "flag"), asFlag), soft(get(`${at}/external`, "flag"), asFlag), soft(get(`${at}/forced`, "flag"), asFlag)]);
    if (!type || id === undefined) continue;
    const track: MpvTrackRead = { id, type };
    if (lang) track.lang = lang;
    if (title) track.title = title;
    if (file) track["external-filename"] = file;
    if (selected !== undefined) track.selected = selected;
    if (external !== undefined) track.external = external;
    if (forced !== undefined) track.forced = forced;
    tracks.push(track);
  }
  return tracks;
}

/** mpv's chapter-list (time and title), one property at a time. */
export async function mpvChapterList(get: MpvGet): Promise<MpvChapterRead[]> {
  const count = await mpvCount(get, "chapter-list");
  const chapters: MpvChapterRead[] = [];
  for (let index = 0; index < count; index++) {
    const [time, title] = await Promise.all([soft(get(`chapter-list/${index}/time`, "double"), asNumber),
      soft(get(`chapter-list/${index}/title`, "string"), asText)]);
    if (time === undefined) continue;
    chapters.push(title ? { time, title } : { time });
  }
  return chapters;
}

/** A video filter's results by key (vf-metadata/<label>/by-key/<key>), e.g. cropdetect's lavfi.cropdetect.w. Keys that
 *  can't be read are left out; null when none could. */
export async function mpvFilterMetadata(get: MpvGet, label: string, keys: string[]): Promise<Record<string, string> | null> {
  const values = await Promise.all(keys.map((key) => soft(get(`vf-metadata/${label}/by-key/${key}`, "string"), asText)));
  const found: Record<string, string> = {};
  keys.forEach((key, index) => { const value = values[index]; if (value !== undefined) found[key] = value; });
  return Object.keys(found).length ? found : null;
}

/** The keys cropFromDetect (pipShape.ts) reads. */
export const CROPDETECT_KEYS = ["lavfi.cropdetect.w", "lavfi.cropdetect.h", "lavfi.cropdetect.x", "lavfi.cropdetect.y"];
