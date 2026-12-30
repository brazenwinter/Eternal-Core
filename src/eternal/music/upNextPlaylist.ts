/**
 * Core 4.0.0 (his 3.5.0 tour 14, "Keep a good queue"): Up next, X, then A saves Up next as a playlist in his YouTube
 * Music, named for the day ("Saturday, January 9"); he can rename it later. Only on his press. Pure parts here; the save
 * itself is `saveUpNext` in playerEngine.ts (Rust `ytm_save_playlist`, through Core's signed-in YouTube Music page).
 */
import type { SkipEntry } from "./skipQueue";

/** The song's video id (as skipQueue.ts videoOfEntry; kept here so this file has no imports to run). */
function videoOfEntry(entry: SkipEntry): string | null {
  const match = /[?&]v=([0-9A-Za-z_-]{11})/.exec(entry.uri ?? "");
  const id = match?.[1] ?? String(entry.id ?? "").split("#")[0];
  return /^[0-9A-Za-z_-]{11}$/.test(id) ? id : null;
}

/** The playlist's name: the day, as "Saturday, January 9". */
export function playlistName(date: Date, locale = "en-US"): string {
  return new Intl.DateTimeFormat(locale, { weekday: "long", month: "long", day: "numeric" }).format(date);
}

/** The song ids to save, in Up next's order, each once, and which of them are his uploads. */
export function playlistSongs(entries: SkipEntry[]): { videoIds: string[]; uploads: string[] } {
  const videoIds: string[] = [];
  const uploads: string[] = [];
  for (const entry of entries) {
    const id = videoOfEntry(entry);
    if (!id || videoIds.includes(id)) continue;
    videoIds.push(id);
    if (entry.upload) uploads.push(id);
  }
  return { videoIds: videoIds.slice(0, 500), uploads: uploads.filter((id) => videoIds.slice(0, 500).includes(id)) };
}

/** What the toast says once YouTube Music answers. */
export function savedLine(answer: { saved?: boolean; count?: number; leftOut?: number; why?: string } | null, name: string): { text: string; ok: boolean } {
  if (!answer?.saved) {
    return { ok: false, text: answer?.why === "signed-out" ? "Sign in to YouTube Music to save playlists" : "YouTube Music didn't save the playlist" };
  }
  const left = answer.leftOut ?? 0;
  if (left > 0) return { ok: true, text: `Saved as “${name}”, without your ${left} upload${left === 1 ? "" : "s"}: YouTube Music wouldn't take ${left === 1 ? "it" : "them"}` };
  return { ok: true, text: `Saved as “${name}” in your YouTube Music` };
}
