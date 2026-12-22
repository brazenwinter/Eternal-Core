// Stremio downloads for direct and debrid links (Core's downloader, src-tauri/src/eternal/direct_download.rs),
// listed and controlled alongside Aster's torrent downloads through two hooks in cinemaState.ts.
import type { CinemaDownload, CinemaDownloadRequest } from "../cinemaState";
import { isTauri } from "../api";

const PREFIX = "core-";
export const isCoreDirect = (id: string) => id.startsWith(PREFIX);

async function invoke<T>(command: string, args?: Record<string, unknown>) {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(`plugin:eternal|${command}`, args);
}

export async function coreDirectJobs(): Promise<CinemaDownload[]> {
  if (!isTauri) return [];
  // 2.3.0: subtitle files saved beside a download follow their video; the lists leave them out.
  const jobs = await invoke<(CinemaDownload & { subtitle?: boolean })[]>("direct_download_jobs").catch(() => []);
  return jobs.filter((job) => !job.subtitle);
}

export function coreDirectAdd(request: CinemaDownloadRequest): Promise<CinemaDownload> {
  const { url, title, folder, mediaId, videoId, media } = request;
  return invoke<CinemaDownload>("direct_download_add", { request: { url, title, folder: folder ?? "", mediaId, videoId, media } });
}

/** Core 2.3.0: a subtitle file (an http(s) link from the add-ons) saved in the folder of the download `videoJob`. */
export function coreSubtitleAdd(url: string, videoJob: string, lang: string | undefined): Promise<CinemaDownload> {
  return invoke<CinemaDownload>("direct_download_add", { request: { url, title: "", folder: "", subtitleFor: videoJob, subtitleLang: lang } });
}

export function coreDirectAction(id: string, action: string): Promise<void> {
  return invoke<void>("direct_download_action", { id, action });
}

/** A stream Core can download: an http(s) file link, no torrent, not a page to open elsewhere. */
export function directLink(stream: { url?: string; infoHash?: string; externalUrl?: string; ytId?: string }): string | null {
  if (stream.infoHash || stream.ytId || !stream.url) return null;
  try {
    const url = new URL(stream.url);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch { return null; }
}
