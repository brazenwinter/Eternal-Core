// Core 2.4.0: downloads a list of episodes (or a film) by their best direct link, looked up from the add-ons one at a
// time, with subtitles beside each when asked. Shared by Start's Options on a page (TitleOptions.tsx) and X's Options on a
// whole show or film anywhere (TitleSheet.tsx). Direct links only (downloadRules.ts), never torrents.
import type { CinemaDownload, CinemaDownloadRequest } from "../../cinemaState";
import { language, t } from "../../i18n";
import { toast } from "../../store";
import { getStreams, getSubtitles, type Manifest, type Stream, type Subtitle, type Video } from "../../stremio";
import { mediaLanguageTag } from "../../views/cinemaStreamDetails";
import { coreSubtitleAdd, directLink } from "../directDownload";
import { downloadPick } from "./downloadRules";
import { bestMatch, streamInfo } from "./streamInfo";
import { wayFailed } from "./failedWays";

export type QueueContext = {
  addons: { url: string; manifest: Manifest }[];
  /** "movie" or "series", and the title's id (a film's streams are asked by it). */
  type: string;
  id: string;
  ranker: (provider: string | undefined) => number;
  request: (stream: Stream, video?: Video) => CinemaDownloadRequest | null;
  add: (request: CinemaDownloadRequest) => Promise<CinemaDownload>;
  /** The subtitle language saved beside each video, or "off". */
  subtitles: string;
};

/** The best subtitle file for a language among a stream's own and the title's. */
export function subtitleFor(stream: Stream | undefined, shared: Subtitle[], tag: string): Subtitle | undefined {
  if (tag === "off") return undefined;
  const all = [...(Array.isArray(stream?.subtitles) ? stream.subtitles : []), ...shared];
  return all.find((sub) => typeof sub?.url === "string" && /^https?:/i.test(sub.url) && mediaLanguageTag(sub.lang ?? "", language()) === tag);
}

/** Queues one stream of one video, with its subtitles beside it when asked. */
export async function queueStream(ctx: QueueContext, stream: Stream, video: Video | undefined, shared: Subtitle[]) {
  const request = ctx.request(stream, video);
  if (!request) throw new Error("not-direct");
  const job = await ctx.add(request);
  const sub = subtitleFor(stream, shared, ctx.subtitles);
  if (sub && job?.id) await coreSubtitleAdd(sub.url, job.id, ctx.subtitles).catch(() => toast(t("The subtitles couldn't be saved."), "warn", "stremio"));
  return job;
}

/** Each video (undefined: the film itself) by its best direct link; says how many were queued at the end. */
export async function queueBest(ctx: QueueContext, videos: (Video | undefined)[]) {
  if (!videos.length) return;
  if (videos.length > 1) toast(t("Looking up {n} episodes. Downloads join Activities as they're found.", { n: videos.length }), "info", "stremio");
  let queued = 0, missing = 0;
  for (const video of videos) {
    try {
      const id = video?.id ?? ctx.id;
      // 3.4.0 (code check N0548): subtitles wait 3 s at most, so a slow add-on doesn't hold the download back.
      const [streams, shared] = await Promise.all([getStreams(ctx.addons, ctx.type, id), Promise.race([getSubtitles(ctx.addons, ctx.type, id).catch((): Subtitle[] => []),
        new Promise<Subtitle[]>((resolve) => window.setTimeout(() => resolve([]), 3_000))])]);
      const infos = streams.map((stream) => streamInfo(stream, language()));
      // 3.4.0 (code check N1311): a way known to play an error clip is never saved as the video while another is there.
      const failed = infos.map((info) => wayFailed(info.identity));
      const ways = streams.map((stream, index) => ({ direct: !!directLink(stream), height: infos[index].height, sizeBytes: infos[index].sizeBytes,
        rank: ctx.ranker(stream.provider), failed: failed[index] }));
      const best = bestMatch(infos, ways.map((way) => way.direct), ways.map((way) => way.rank ?? 0), failed);
      const index = downloadPick(ways, best);
      if (index < 0) { missing += 1; continue; }
      await queueStream(ctx, streams[index], video, shared);
      queued += 1;
    } catch { missing += 1; }
  }
  if (videos.length === 1) {
    toast(queued ? t("Download queued.") : t("No direct link to download this one."), queued ? "good" : "info", "stremio");
    return;
  }
  toast(missing ? t("Queued {queued} of {total}. {missing} had no direct link.", { queued, total: videos.length, missing })
    : t("Queued all {total}.", { total: videos.length }), missing ? "info" : "good", "stremio");
}
