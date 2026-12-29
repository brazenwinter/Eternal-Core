// Core 3.4.0 (board M34Sharper, "Stremio: Core picks for you"): the pure rules for the picture Core picks, kept apart
// from React and mpv so node's test runner can read them.
//
// What gets what (the drawing's table): 1080p anime gets Anime4K; shows and films below 4K get High; old or DVD quality
// anime gets High; 4K, or anything in HDR, is left alone; not sure what it is: High. Picture in picture stays on Balanced
// so a game keeps its speed. A choice made in the player's options is remembered for that show.

export type PictureChoice = "auto" | "anime" | "high" | "balanced";
/** What is applied: Anime4K's shaders (with mpv's High), mpv's High, the light scalers, or nothing touched. */
export type PicturePick = "anime4k" | "high" | "balanced" | "left";
export type AnimeKind = "anime" | "no" | "unsure";

type MetaLike = { id?: unknown; type?: unknown; genres?: unknown; country?: unknown; language?: unknown; languages?: unknown } | null | undefined;

const words = (value: unknown): string[] => (Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,/]/) : [])
  .filter((item): item is string => typeof item === "string").map((item) => item.trim().toLowerCase()).filter(Boolean);

/** Whether a title is anime, from what the add-on's meta says: an anime catalogue's own id (Kitsu, MyAnimeList, AniList,
 *  AniDB), an "Anime" genre, or animation made in Japan. Animation from anywhere else, or nothing to go on, is "unsure". */
export function animeKind(meta: MetaLike, playingId?: string): AnimeKind {
  const ids = [typeof meta?.id === "string" ? meta.id : "", playingId ?? ""].map((id) => id.toLowerCase());
  if (ids.some((id) => /^(kitsu|mal|anilist|anidb)[:_]/.test(id))) return "anime";
  const genres = words(meta?.genres);
  if (genres.includes("anime")) return "anime";
  if (!genres.includes("animation")) return genres.length ? "no" : "unsure";
  const from = [...words(meta?.country), ...words(meta?.language), ...words(meta?.languages)];
  if (from.some((place) => place === "japan" || place === "jp" || place === "ja" || place === "japanese")) return "anime";
  return "unsure";
}

/** The show a choice is remembered for: the meta's own id (a series' id, not the episode's), else the playing id's
 *  first part ("tt0388629:1:2" → "tt0388629"). */
export function showKey(meta: MetaLike, playingId: string): string {
  if (typeof meta?.id === "string" && meta.id) return meta.id.slice(0, 80);
  const parts = playingId.split(":");
  return (/^(kitsu|mal|anilist|anidb)$/i.test(parts[0] ?? "") ? parts.slice(0, 2).join(":") : parts[0] ?? playingId).slice(0, 80);
}

export type VideoFacts = { width: number; height: number; gamma?: string | null; primaries?: string | null };

export function isHdr(video: VideoFacts) {
  const gamma = (video.gamma ?? "").toLowerCase();
  return gamma === "pq" || gamma === "hlg" || (video.primaries ?? "").toLowerCase() === "bt.2020";
}

export function is4k(video: VideoFacts) { return video.width >= 3200 || video.height >= 1800; }

/** 1080p, give or take a crop (1920×800 scope films count by width). */
function is1080(video: VideoFacts) { return (video.height >= 780 && video.height < 1300) || (video.width >= 1800 && video.width < 2600); }

/** What Core applies. 4K and HDR are left alone whatever is chosen; picture in picture is Balanced. */
export function pickPicture(choice: PictureChoice, anime: AnimeKind, video: VideoFacts | null, pip: boolean): PicturePick {
  if (!video || video.width <= 0 || video.height <= 0) return "left";
  if (is4k(video) || isHdr(video)) return "left";
  if (pip) return "balanced";
  if (choice === "anime") return "anime4k";
  if (choice === "high" || choice === "balanced") return choice;
  return anime === "anime" && is1080(video) ? "anime4k" : "high";
}

/** Anime4K's own mode A (HQ) for 1080p sources on a strong card: their order, unchanged. */
export const ANIME4K_FILES = ["Anime4K_Clamp_Highlights.glsl", "Anime4K_Restore_CNN_VL.glsl", "Anime4K_Upscale_CNN_x2_VL.glsl",
  "Anime4K_AutoDownscalePre_x2.glsl", "Anime4K_AutoDownscalePre_x4.glsl", "Anime4K_Upscale_CNN_x2_M.glsl"] as const;

/** Remembered choices, newest last, at most `limit` shows (so the settings file never grows without end). */
export function rememberChoice(stored: Record<string, PictureChoice> | undefined, key: string, choice: PictureChoice, limit = 300) {
  const next: Record<string, PictureChoice> = {};
  for (const [show, value] of Object.entries(stored ?? {})) if (show !== key && value !== "auto") next[show] = value;
  if (choice !== "auto") next[key] = choice;
  const shows = Object.keys(next);
  for (const show of shows.slice(0, Math.max(0, shows.length - limit))) delete next[show];
  return next;
}
