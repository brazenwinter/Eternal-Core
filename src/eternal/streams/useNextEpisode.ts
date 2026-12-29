// Core 2.0.0: playing the next episode (owner's notes, 20 Dec: "Stremio is not playing the next episode. If the same
// source isn't available it should go to the next best source and still auto play").
//
// Why it didn't before: Aster offered "Next episode" only once the file had ended, only on A (no countdown), and A
// then closed the player and opened the next episode's list of sources (StreamingTab's selectEpisode), so nothing
// ever played by itself and a source still had to be picked by hand.
//
// Now: the card (NextEpisodeCard.tsx) looks the next episode's sources up ahead, then this plays the best candidate
// (nextUp.ts: same add-on and release first). A source that errors, or shows no picture in time, hands over to the
// next one, up to four, with one calm line each; when none starts, the episode's own Ways to watch opens with a word
// why. StreamingTab supplies the playing itself through `Host`; this keeps the order and the clock.
//
// Core 2.2.0 (the 2.1.0 tour, "Should auto play best stream within a few seconds"): the same chain plays the Best match
// of the page on screen once Ways to watch's countdown runs out (autoplay.ts, `playBest`). A movie has no episode, so
// a pick's `video` may be missing; when none of its sources starts, the page's Ways to watch stays, with a word why.
import { useEffect, useMemo, useRef } from "react";
import { api } from "../../api";
import { language, t } from "../../i18n";
import { toast } from "../../store";
import { getStreams, getSubtitles, type Manifest, type Meta, type Stream, type Subtitle, type Video } from "../../stremio";
import { useEternal } from "../settings";
import type { UpNext } from "./NextEpisodeCard";
import { bingeGroupOf, episodeCode, isReleased, nextCandidates, NEXT_TRIES, START_GRACE_MS, TORRENT_GRACE_MS } from "./nextUp";
import { streamInfo } from "./streamInfo";
import { failedItem, HAND_GRACE_MS, pickWords, titleRuntime } from "./wayRules";
import { clearWayFailed, markWayFailed, wayFailed } from "./failedWays";
import { markShowSourceFailed, markShowSourceWorked, showJudge } from "./showSources";
import { setStartingWay } from "./startingWay";
import { qualityWord } from "./WaysHero";
import { nextEpisodeGaveUp, nextEpisodeStarted, publishPipUpNext, type PipSeries } from "./pipNext";
import { episodeOrder } from "../media/pipEpisodes";
import { useSourceRanker } from "./sourcePrefs";
import { useShowPrefs } from "./showPrefs";
import { showAutoplay } from "./showRules";

type Addon = { url: string; manifest: Manifest };
type Back = "detail" | "sources";

/** How StreamingTab plays a source for an episode other than the one on its page. */
export type NextPick = { video?: Video; back: Back; subtitles: Subtitle[]; onFail: () => void };

export type NextHost = {
  addons: Addon[];
  meta: Meta | undefined;
  /** The episode after the one playing (Aster's own pick: next in the season, then the next season's first). */
  next: Video | undefined;
  /** Where B leads from the player: the title's page or the episode's sources. Downloads (files) get no next. */
  back: Back | null;
  /** Can play inside Core (a link or a torrent; not one that only opens a website). */
  playable: (stream: Stream) => boolean;
  /** Save where the episode got to before the next one starts. */
  finish: () => void;
  /** Play `stream` for `next.video` (the page's episode becomes that one). */
  pick: (stream: Stream, next: NextPick) => void;
  /** Nothing started: open that episode's own Ways to watch. */
  giveUp: (video: Video) => void;
  /** 2.2.0: where an episode played in picture in picture got to, for Continue watching. */
  record?: (video: Video, position: number, duration: number) => void;
  /** Core 2.2.0: the page's own Best match didn't start, nor the ways after it: back to its Ways to watch. */
  stayOnSources: (back: Back) => void;
};

type Fetched = { streams: Stream[]; subtitles: Subtitle[] };
/** `best`: the page's own Best match (2.2.0), not the next episode. */
/** `hand` (3.2.0, V2): a way he picked himself; it gets 20 s to show a picture, then the next way is tried. `tried`: when
 *  the source being tried was opened, and its words for the log. */
type Chain = { video?: Video; back: Back; candidates: Stream[]; subtitles: Subtitle[]; index: number; attempt?: string; timer?: number; best?: boolean;
  hand?: boolean; /** 3.3.0 (review): the way he picked had failed within the day, and he picked it all the same. */ trusted?: boolean; tried?: { at: number; words: string } };

/** 3.2.0 (V2): a way in the log's words (quality · add-on · service · cached|uncached|unknown); names only, never an address. */
function wayWords(stream: Stream) {
  const info = streamInfo(stream, language());
  return pickWords({ quality: qualityWord(info), provider: stream.provider, service: info.service, readiness: info.readiness, uncachedMarked: info.uncachedMarked });
}
/** 3.2.0 (V2): one line when a tried way ends: its first picture, or why Core gave up on it. `show` (3.5.0): the title's
 *  id, so a source that failed is remembered for the show's next episodes too. */
function triedLine(chain: Chain, outcome: string, show?: string) {
  if (!chain.tried) return;
  // 3.3.0 (V3): a way that couldn't open or showed no picture is dimmed "Didn't work last time" for a day.
  const way = chain.candidates[chain.index];
  if (outcome !== "started" && way) { markWayFailed(streamInfo(way, language()).identity); markShowSourceFailed(show, way, language()); }
  const seconds = Math.round((performance.now() - chain.tried.at) / 100) / 10;
  api.log(outcome === "started" ? "info" : "warn", `[core:streams] picked ${chain.tried.words} → ${outcome === "started"
    ? `first frame in ${Math.round(seconds * 1000)} ms` : `gave up after ${seconds} s (${outcome})`}`);
  chain.tried = undefined;
}

const FETCH_CAP_MS = 12_000;
const SUBTITLE_WAIT_MS = 3_000;
const NOTES = [
  "That source didn't start. Trying another way to watch it.",
  "Still nothing from that one. Trying the next.",
  "Last try, from {source}.",
];

export function useNextEpisodePlayback(host: NextHost) {
  const hostRef = useRef(host);
  hostRef.current = host;
  // 2.4.0: the show's own Autoplay and preferred add-on (X's Options on the show) win over Settings'.
  const global = useEternal("autoPlayNext");
  const own = useShowPrefs(host.meta?.id);
  const auto = showAutoplay(own, global);
  const ranker = useSourceRanker(host.meta?.id);
  const rankerRef = useRef(ranker);
  rankerRef.current = ranker;
  const lastPick = useRef<Stream | undefined>(undefined);
  const chain = useRef<Chain | null>(null);
  const token = useRef(0);
  const prefetch = useRef<{ id: string; result: Promise<Fetched> } | null>(null);
  // 3.3.0 (V3): the chain that just ended on a first picture, kept while the item proves it isn't an add-on's error clip
  // (a 30 s clip used to count as the film, then as the episode's end, and the next episode began).
  const settled = useRef<{ url: string; chain: Chain; words: string; at: number; lengthSaid: boolean; failed: boolean } | null>(null);
  // 3.3.0 (review): the links that turned out to be error clips, and the link the player has now. A clip's own place and length
  // never reach Continue watching (they replaced where he was in the episode), and its end never starts the next episode,
  // also while the next way is still on its way.
  const clips = useRef(new Set<string>());
  const playingUrl = useRef("");

  const api$ = useMemo(() => {
    const clearTimer = () => { if (chain.current?.timer) window.clearTimeout(chain.current.timer); };
    const stop = () => { clearTimer(); chain.current = null; token.current++; };

    const fetchFor = (video: Video): Promise<Fetched> => {
      if (prefetch.current?.id === video.id) return prefetch.current.result;
      const { addons } = hostRef.current;
      const group = bingeGroupOf(lastPick.current);
      // Core 3.4.0 (code check N0548): a slow subtitle add-on never holds the episode back; after 3 s it plays without them.
      const subtitles = Promise.race([getSubtitles(addons, "series", video.id).catch((): Subtitle[] => []),
        new Promise<Subtitle[]>((resolve) => window.setTimeout(() => resolve([]), SUBTITLE_WAIT_MS))]);
      const streams = new Promise<Stream[]>((resolve) => {
        let latest: Stream[] = [];
        const cap = window.setTimeout(() => resolve(latest), FETCH_CAP_MS);
        void getStreams(addons, "series", video.id, (arrived) => {
          latest = arrived;
          // The same release turned up: no need to wait for the slower add-ons.
          if (group && arrived.some((stream) => stream.provider === lastPick.current?.provider && bingeGroupOf(stream) === group)) {
            window.clearTimeout(cap);
            resolve(arrived);
          }
        }).then((all) => { window.clearTimeout(cap); resolve(all.length ? all : latest); }, () => { window.clearTimeout(cap); resolve(latest); });
      });
      const result = Promise.all([streams, subtitles]).then(([found, subs]) => ({ streams: found, subtitles: subs }));
      prefetch.current = { id: video.id, result };
      // A failed look-up isn't kept: the next try asks again.
      void result.then((value) => { if (!value.streams.length && prefetch.current?.result === result) prefetch.current = null; });
      return result;
    };

    const tryNext = (afterClip = false) => {
      const current = chain.current;
      if (!current) return;
      clearTimer();
      current.timer = undefined;
      current.attempt = undefined;
      current.index++;
      const { candidates, video, back, subtitles } = current;
      const what = current.hand ? "way picked" : current.best ? "best match" : "next episode";
      if (current.index >= candidates.length && (current.best || current.hand)) {
        api.log("warn", `Core best match: none of ${candidates.length} sources started`);
        toast(t("None of these would start by itself. Pick one here."), "warn", "stremio");
        stop();
        hostRef.current.stayOnSources(back);
        return;
      }
      if (current.index >= candidates.length || !video && !current.best && !current.hand) {
        api.log("warn", `Core next episode: none of ${candidates.length} sources started`);
        toast(t("None of the ways to watch the next episode would start. Pick one here."), "warn", "stremio");
        stop();
        nextEpisodeGaveUp(); // Core 2.1.0: picture in picture stops waiting for it
        if (video) hostRef.current.giveUp(video);
        return;
      }
      const stream = candidates[current.index];
      const source = stream.provider || t("another add-on");
      // Names only: an add-on's address can hold a key.
      api.log("info", `Core ${what}: source ${current.index + 1} of ${candidates.length} (${stream.provider ?? "add-on"})`);
      if (current.index > 0 && !afterClip) toast(current.hand ? t("That one didn't start in 20 s. Trying the next way.")
        : t(NOTES[Math.min(current.index, NOTES.length) - 1], { source }), "info", "stremio");
      current.tried = { at: performance.now(), words: wayWords(stream) };
      // 3.2.0 (V3): the starting screen names the step it waits on (the debrid service, the people sharing it, the link).
      const opened = streamInfo(stream, language());
      setStartingWay({ service: opened.service, readiness: opened.readiness, torrent: !!stream.infoHash, provider: stream.provider,
        nextAfter: !!current.hand && current.index + 1 < candidates.length });
      const mine = token.current;
      const index = current.index;
      hostRef.current.pick(stream, { video, back, subtitles,
        onFail: () => { if (token.current === mine && chain.current?.index === index) { triedLine(current, "it couldn't open", hostRef.current.meta?.id); tryNext(); } } });
    };

    const playNext = (video?: Video) => {
      const h = hostRef.current;
      const target = video ?? h.next;
      if (!target || !h.meta || !h.back) return;
      stop();
      h.finish();
      const mine = token.current;
      const back = h.back;
      void fetchFor(target).then(({ streams, subtitles }) => {
        if (token.current !== mine) return;
        // 3.5.0 (note 24): the show's memory: the source that played last time first, one that failed for the show last.
        const candidates = nextCandidates(streams, lastPick.current, hostRef.current.playable, rankerRef.current, language(),
          showJudge(hostRef.current.meta?.id, language()));
        if (!candidates.length) {
          toast(t("No way to watch the next episode yet. Its sources are here."), "info", "stremio");
          nextEpisodeGaveUp(); // Core 2.1.0
          hostRef.current.giveUp(target);
          return;
        }
        chain.current = { video: target, back, candidates, subtitles, index: -1 };
        tryNext();
      });
    };

    const self = {
      /** A source picked by hand: the next episode starts from it. */
      picked(stream: Stream) { stop(); lastPick.current = stream; },
      /** The player opened a source of the chain: it must show a picture in time. */
      playerStarted(url: string, torrent: boolean) {
        playingUrl.current = url;
        clips.current.delete(url);
        const current = chain.current;
        // 3.2.0 (V3): a player opened outside a chain (Continue watching, a direct pick) has no way of the chain's to name:
        // the starting screen must not show the last chain's service, add-on or "next way at 20 s".
        if (!current) { setStartingWay(null); return; }
        clearTimer();
        current.attempt = url;
        const index = current.index;
        current.timer = window.setTimeout(() => {
          if (chain.current !== current || current.index !== index) return;
          api.log("warn", `Core ${current.hand ? "way picked" : current.best ? "best match" : "next episode"}: no picture in time from source ${index + 1}`);
          triedLine(current, "no picture in time", hostRef.current.meta?.id);
          tryNext();
        }, current.hand ? HAND_GRACE_MS : torrent ? TORRENT_GRACE_MS : START_GRACE_MS);
      },
      /** The first picture is up: the chain is done. */
      started(url: string) {
        const current = chain.current;
        if (!current || current.attempt !== url) return;
        lastPick.current = current.candidates[current.index];
        clearTimer();
        const words = current.tried?.words ?? wayWords(current.candidates[current.index]);
        triedLine(current, "started");
        settled.current = { url, chain: { ...current, timer: undefined, tried: undefined }, words, at: performance.now(), lengthSaid: false, failed: false };
        chain.current = null;
        if (current.best || current.hand) return; // 2.2.0: the page's own pick; the next episode's look-ahead and picture in picture are untouched
        prefetch.current = null;
        nextEpisodeStarted(url); // Core 2.1.0: picture in picture takes it over when it waits for it
      },
      /** The player gave up on a stream. Only the one being tried counts. */
      failed(url: string) {
        const current = chain.current;
        if (current && current.attempt === url) { triedLine(current, "the player couldn't play it", hostRef.current.meta?.id); tryNext(); }
      },
      /** 3.5.0 (his 3.4.0 tour, note 24: "It checks the length before showing anything"): the item's length the moment
       *  the player knows it. A way still being tried whose item is an add-on's error clip is dropped there and then, before
       *  its first picture (in his log Core needed about 8 s, then a picture of the clip, to notice); the next way starts at
       *  once. After the first picture it is the same check as `progress`. True when `url` is such a clip. */
      length(url: string, duration: number): boolean {
        if (!(duration > 0)) return clips.current.has(url);
        const current = chain.current;
        if (!current || current.attempt !== url) return self.progress(url, 0, duration);
        const runtime = titleRuntime(current.video, hostRef.current.meta?.runtime);
        const why = failedItem({ duration, position: 0, ended: false, runtime });
        // A way marked "Didn't work last time" that he picked himself plays as it is (see `progress`).
        if (!why || current.trusted && current.index === 0) return false;
        clips.current.add(url);
        const way = current.candidates[current.index];
        const words = current.tried?.words ?? (way ? wayWords(way) : "a way");
        const seconds = current.tried ? Math.round((performance.now() - current.tried.at) / 100) / 10 : 0;
        current.tried = undefined; // this line says it: triedLine stays quiet
        api.log("warn", `[core:streams] picked ${words} → error clip before its first picture (${Math.round(duration)} s long, `
          + `title ${runtime ? `${Math.round(runtime / 60)} min` : "unknown"}, ${seconds} s in); next way`);
        markWayFailed(way ? streamInfo(way, language()).identity : undefined);
        markShowSourceFailed(hostRef.current.meta?.id, way, language());
        toast(t("That way only had an error clip. Trying the next one."), "info", "stremio");
        tryNext(true);
        return true;
      },
      /** 3.3.0 (V3): where the item that is playing is, and how long it is (from the player, every few seconds). An item under
       *  two minutes on a film or an episode (or under five on a title known to be over twenty) is the add-on's error clip:
       *  the next way for the same film or episode is tried, never the next episode, and the way is dimmed for a day.
       *  True when `url` is such a clip: its place isn't kept. */
      progress(url: string, position: number, duration: number, ended = false): boolean {
        const done = settled.current;
        if (!done || done.url !== url || done.failed || !(duration > 0)) return clips.current.has(url);
        const runtime = titleRuntime(done.chain.video, hostRef.current.meta?.runtime);
        const title = runtime ? `${Math.round(runtime / 60)} min` : "unknown";
        if (!done.lengthSaid) {
          done.lengthSaid = true;
          api.log("info", `[core:streams] the item is ${Math.round(duration)} s long (title ${title})`);
        }
        const why = failedItem({ duration, position, ended, runtime });
        // A way marked "Didn't work last time" that he picks himself all the same plays as it is: a title that really is this
        // short would otherwise never play, however often he picked it. Its place still isn't kept.
        if (why && done.chain.trusted && done.chain.index === 0) return true;
        if (!why) {
          // Two minutes in and long enough: it's the real thing.
          if (position > 120) {
            const way = done.chain.candidates[done.chain.index];
            clearWayFailed(way ? streamInfo(way, language()).identity : undefined); // 3.4.0 (N1308)
            markShowSourceWorked(hostRef.current.meta?.id, way, language()); // 3.5.0 (note 24): next time, this one first
            settled.current = null;
          }
          return false;
        }
        done.failed = true;
        clips.current.add(url);
        api.log("warn", `[core:streams] picked ${done.words} → ${why === "clip" ? "error clip" : "ended early"} (${Math.round(duration)} s long, title ${title}); next way`);
        const way = done.chain.candidates[done.chain.index];
        markWayFailed(way ? streamInfo(way, language()).identity : undefined);
        markShowSourceFailed(hostRef.current.meta?.id, way, language()); // 3.5.0 (note 24)
        toast(t("That way only had an error clip. Trying the next one."), "info", "stremio");
        stop();
        settled.current = null;
        chain.current = { ...done.chain };
        tryNext(true);
        return true;
      },
      /** 3.3.0 (V3): an item this short is an error clip, not an episode that ended (the Next episode card waits for this). */
      errorClip(duration: number) {
        if (clips.current.has(playingUrl.current)) return true;
        const done = settled.current;
        return !!done && done.url === playingUrl.current && !!failedItem({ duration, position: 0, ended: false, runtime: titleRuntime(done.chain.video, hostRef.current.meta?.runtime) });
      },
      stop,
      playNext,
      /** Core 2.2.0: plays the page's Best match (`best`), handing over to the next best way when it doesn't start. */
      playBest(streams: Stream[], best: Stream, video: Video | undefined, back: Back, subtitles: Subtitle[]) {
        stop();
        // 3.5.0 (note 24): a Best match whose source failed for this show is tried last, after the one that worked.
        const judge = showJudge(hostRef.current.meta?.id, language());
        const rest = nextCandidates(streams, undefined, hostRef.current.playable, rankerRef.current, language(), judge).filter((stream) => stream !== best);
        const ordered = judge?.(best).failed ? [...rest.slice(0, NEXT_TRIES - 1), best] : [best, ...rest];
        if (judge?.(best).failed) api.log("info", "[core:streams] best match failed on this show before; the way that worked goes first");
        chain.current = { video, back, candidates: ordered.slice(0, NEXT_TRIES), subtitles, index: -1, best: true };
        tryNext();
      },
      /** 3.2.0 (V2): a way he picked (`ways[0]`), with the ways after it to try if it shows no picture in 20 s. */
      playChosen(ways: Stream[], video: Video | undefined, back: Back, subtitles: Subtitle[]) {
        stop();
        if (!ways.length) return;
        chain.current = { video, back, candidates: ways.slice(0, NEXT_TRIES), subtitles, index: -1, hand: true,
          trusted: wayFailed(streamInfo(ways[0], language()).identity) };
        tryNext();
      },
      prepare(video: Video) { if (hostRef.current.addons.length) void fetchFor(video); },
    };
    return self;
  }, []);

  const { next, meta, back } = host;
  const upNext: UpNext | undefined = next && meta?.type === "series" && back && isReleased(next) ? {
    title: next.title || next.name || meta.name,
    code: episodeCode(next),
    auto,
    prepare: () => api$.prepare(next),
    play: () => api$.playNext(next),
    errorClip: (duration: number) => api$.errorClip(duration),
  } : undefined;
  // Core 2.1.0: picture in picture plays the next episode too (pipNext.ts).
  const show = meta?.name ?? "";
  useEffect(() => {
    if (!upNext || !next) { publishPipUpNext(undefined); return; }
    publishPipUpNext({ show, title: upNext.title, code: upNext.code, auto: upNext.auto,
      prepare: () => api$.prepare(next), play: () => api$.playNext(next),
      // 2.2.0: picture in picture's own copy, so the next episode needs no Streaming player.
      series: (): PipSeries | undefined => {
        const h = hostRef.current;
        if (!h.meta || h.meta.type !== "series") return undefined;
        const list = episodeOrder(h.meta.videos);
        const at = list.findIndex((video) => video.id === next.id);
        return { addons: [...h.addons], meta: h.meta, playing: at > 0 ? list[at - 1] : undefined, next, lastPick: lastPick.current,
          playable: h.playable, rank: rankerRef.current, locale: language(), record: h.record };
      } });
  }, [upNext?.title, upNext?.code, upNext?.auto, next, show, api$]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => publishPipUpNext(undefined), []);
  return { ...api$, upNext, canPlayNext: !!upNext };
}
