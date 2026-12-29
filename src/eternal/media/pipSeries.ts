// Core 2.2.0 (the 2.1.0 tour: "PiP closes when a Stremio episode ends"): picture in picture plays a series' next
// episode by itself, from its own copy of the series (streams/pipNext.ts's PipSeries, taken when the video went into
// picture in picture). Streaming's player is closed as soon as you leave its tab, so 2.1.0's way (Streaming starts the
// next episode behind the game and picture in picture takes it over) only worked while Streaming stayed open.
//
// The order of sources is the next-episode chain's own (streams/nextUp.ts: the same add-on and release first, then the
// next best), but only links picture in picture can open itself (a direct or debrid address); a torrent needs
// Streaming's torrent engine, so for a show that only has torrents the 2.1.0 way is still tried while Streaming's
// player is up. Each source gets the chain's 15 seconds to show a picture before the next is tried.
import { api } from "../../api";
import { getStreams, getSubtitles, safeMediaUrl, type Stream, type Subtitle, type Video } from "../../stremio";
import { episodeCode, nextCandidates, START_GRACE_MS } from "../streams/nextUp";
import { failedItem, titleRuntime } from "../streams/wayRules"; // 3.3.0
import { streamInfo } from "../streams/streamInfo";
import { markWayFailed } from "../streams/failedWays";
import { markShowSourceFailed, markShowSourceWorked, showJudge } from "../streams/showSources"; // 3.5.0 (note 24)
import type { PipSeries } from "../streams/pipNext";
import { episodeAfter, episodesFrom, reachable } from "./pipEpisodes";

const FETCH_CAP_MS = 12_000;

export type PipEpisodeSource = { url: string; subtitles: Subtitle[]; stream: Stream; video: Video };

export class PipSeriesCopy {
  private found: { id: string; result: Promise<{ streams: Stream[]; subtitles: Subtitle[] }> } | null = null;

  constructor(private series: PipSeries) {}

  get show() { return this.series.meta.name; }
  /** 2.4.0: the show's Stremio id, for its own Autoplay choice. */
  get showId() { return this.series.meta.id; }
  get next(): Video | undefined { return this.series.next; }
  get playing(): Video | undefined { return this.series.playing; }

  /** For the Next card and the Player: "Pilot", "S1 · E2". */
  upNext(): { title: string; code: string } | undefined {
    const next = this.series.next;
    return next ? { title: next.title || next.name || this.series.meta.name, code: episodeCode(next) } : undefined;
  }

  /** 2.5.0 (his 2.4.0 tour, the Player's Up next): the next `count` episodes, with their code, title and picture. */
  upcoming(count: number): { id: string; title: string; code: string; art?: string }[] {
    return episodesFrom(this.series.meta.videos, this.series.next, count).map((video) => ({ id: video.id,
      title: video.title || video.name || this.series.meta.name, code: episodeCode(video), art: video.thumbnail || undefined }));
  }

  /** 2.5.0: A on an Up next row: that episode becomes the next one (only one that comes after the one playing). */
  chooseNext(id: string): boolean {
    const playing = this.series.playing;
    const video = playing ? reachable(this.series.meta.videos, playing.id, id) : undefined;
    if (!video) return false;
    if (video.id !== this.series.next?.id) {
      this.series = { ...this.series, next: video };
      this.found = null;
      api.log("info", `Core pip: next episode chosen from Up next (${episodeCode(video) || video.id})`);
    }
    return true;
  }

  /** 3.4.0 (N1359): an Up next choice was cancelled: the next episode is the one after the one playing again. */
  resetNext() {
    const playing = this.series.playing;
    const next = playing ? episodeAfter(this.series.meta.videos, playing.id) : this.series.next;
    if (next?.id === this.series.next?.id) return;
    this.series = { ...this.series, next };
    this.found = null;
    api.log("info", "Core pip: Up next choice cancelled; the next episode is the one after again");
  }

  /** Where the episode in picture in picture got to, for Continue watching. */
  record(position: number, duration: number) {
    const video = this.series.playing;
    if (!video || !(duration > 0) || !(position > 0)) return;
    // Into the credits counts as watched, as Streaming's own player does.
    try { this.series.record?.(video, duration - position <= 120 ? duration : position, duration); } catch { /* Streaming has gone */ }
    // 3.5.0 (note 24): the source that played it for real goes first for this show's next episodes.
    if (position > 120) markShowSourceWorked(this.series.meta.id, this.series.lastPick, this.series.locale);
  }

  /** The next episode's sources, looked up once (ahead, as the Next card comes up). */
  prepare() {
    const next = this.series.next;
    if (!next || this.found?.id === next.id) return;
    const { addons } = this.series;
    // 3.4.0 (N1363): a subtitle add-on that never answers can't hold the next episode on "starting": it gets the same cap.
    const subtitles = new Promise<Subtitle[]>((resolve) => {
      const cap = window.setTimeout(() => resolve([]), FETCH_CAP_MS);
      void getSubtitles(addons, "series", next.id).then((found) => { window.clearTimeout(cap); resolve(found); },
        () => { window.clearTimeout(cap); resolve([]); });
    });
    const streams = new Promise<Stream[]>((resolve) => {
      let latest: Stream[] = [];
      const cap = window.setTimeout(() => resolve(latest), FETCH_CAP_MS);
      void getStreams(addons, "series", next.id, (arrived) => { latest = arrived; })
        .then((all) => { window.clearTimeout(cap); resolve(all.length ? all : latest); }, () => { window.clearTimeout(cap); resolve(latest); });
    });
    const result = Promise.all([streams, subtitles]).then(([found, subs]) => ({ streams: found, subtitles: subs }));
    this.found = { id: next.id, result };
    void result.then((value) => { if (!value.streams.length && this.found?.result === result) this.found = null; });
  }

  /** The sources picture in picture can open itself for the next episode, best first (at most four). */
  async sources(): Promise<PipEpisodeSource[]> {
    const next = this.series.next;
    if (!next) return [];
    this.prepare();
    const { streams, subtitles } = await this.found!.result;
    const own = (stream: Stream) => !!safeMediaUrl(stream.url) && this.series.playable(stream);
    return nextCandidates(streams, this.series.lastPick, own, this.series.rank, this.series.locale, showJudge(this.series.meta.id, this.series.locale))
      .map((stream) => ({ url: safeMediaUrl(stream.url)!, stream, video: next,
        subtitles: [...(Array.isArray(stream.subtitles) ? stream.subtitles : []), ...subtitles] }));
  }

  /** Whether the next episode has any source at all (a torrent-only one needs Streaming's player). */
  async anySource(): Promise<boolean> {
    if (!this.series.next) return false;
    this.prepare();
    return (await this.found!.result).streams.some(this.series.playable);
  }

  /** 3.3.0 (V3, here too): whether a source that shows a picture is only an add-on's error clip, from its length; it is then
   *  marked as in Streaming, and the next source is tried. */
  errorClip(source: PipEpisodeSource, duration: number): boolean {
    if (!failedItem({ duration, position: 0, ended: false, runtime: titleRuntime(source.video, this.series.meta.runtime) })) return false;
    markWayFailed(streamInfo(source.stream, this.series.locale).identity);
    markShowSourceFailed(this.series.meta.id, source.stream, this.series.locale); // 3.5.0 (note 24)
    return true;
  }

  /** The next episode started another way (Streaming's player): the copy moves on with it. */
  moveOn() {
    const next = this.series.next;
    if (!next) return;
    this.series = { ...this.series, playing: next, next: episodeAfter(this.series.meta.videos, next.id) };
    this.found = null;
  }

  /** The next episode started from `source`: it is now the one playing, and the one after it is next. */
  advance(source: PipEpisodeSource) {
    this.series = { ...this.series, playing: source.video, lastPick: source.stream,
      next: episodeAfter(this.series.meta.videos, source.video.id) };
    this.found = null;
    api.log("info", `Core pip: now playing ${episodeCode(source.video) || "the next episode"} (${source.stream.provider ?? "add-on"})`);
  }
}

/** How long a source may take to show its first picture. */
export const PIP_START_GRACE_MS = START_GRACE_MS;
