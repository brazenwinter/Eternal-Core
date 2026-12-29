// The state behind "Ways to watch" (StreamingTab.tsx): each source read in plain words, the Best match,
// and the quality filter LB/RB switch (Best first / 4K / 1080p / 720p). A new title starts on Best first.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Stream } from "../../stremio";
import { bestMatch, orderStreams, QUALITY_FILTERS, streamInfo, type QualityFilter } from "./streamInfo";
import { useSourceRanker } from "./sourcePrefs";
import { useEternal } from "../settings";
import { failedWays, onFailedWays, wayFailed } from "./failedWays";
import { serverBusyUntil, useBusyServers } from "./busyServers";
import { showJudge } from "./showSources";

/** `all` and `provider`: the title's sources and Aster's source button (All sources or one add-on), as StreamingTab filters them. */
export function useWaysToWatch(all: Stream[], provider: string, sourceId: string | undefined, locale: string, playable: (stream: Stream) => boolean, show?: string) {
  const streams = useMemo(() => provider && all.some((stream) => stream.provider === provider) ? all.filter((stream) => stream.provider === provider) : all,
    [all, provider]);
  const [quality, setQuality] = useState<QualityFilter>("best");
  useEffect(() => { setQuality("best"); }, [sourceId]);
  const infos = useMemo(() => streams.map((stream) => streamInfo(stream, locale)), [streams, locale]);
  // Core 2.0.0: Settings › Stremio › Preferred source puts its add-ons first (sourcePrefs.ts).
  const ranker = useSourceRanker(show); // 2.4.0: the show's own preferred add-on first
  // 3.2.0 (V1): X › Use this service first: that debrid service's ways come before every add-on's order.
  const serviceFirst = useEternal("streamServiceFirst");
  // 3.3.0 (V3): ways that didn't work within the day are never the Best match and come last ("Didn't work last time").
  const failedSet = useSyncExternalStore(onFailedWays, failedWays);
  // 3.5.0 (his 3.4.0 tour, note 24): the show's memory: the source that played its last episode leads among equals, and one
  // whose earlier episode was an error clip is never the Best match.
  const judged = useMemo(() => { const judge = showJudge(show, locale); return streams.map((stream) => judge?.(stream)); },
    [streams, show, locale, failedSet]); // eslint-disable-line react-hooks/exhaustive-deps
  const rank = useMemo(() => streams.map((stream, index) => ranker(stream.provider) - (serviceFirst && infos[index]?.service === serviceFirst ? 1000 : 0)
    - (judged[index]?.worked ? 500 : judged[index]?.workedService ? 250 : 0)),
    [streams, ranker, serviceFirst, infos, judged]);
  // 3.4.0 (drawing 25): a way on a busy server waits too: last, never the Best match, with when it's tried again.
  const busyVersion = useBusyServers();
  const busy = useMemo(() => streams.map((stream) => serverBusyUntil(stream.url)), [streams, busyVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const failed = useMemo(() => infos.map((info, index) => wayFailed(info.identity) || busy[index] !== undefined || !!judged[index]?.failed), [infos, failedSet, busy, judged]); // eslint-disable-line react-hooks/exhaustive-deps
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const best = useMemo(() => bestMatch(infos, streams.map(playable), rank, failed), [infos, streams, rank, failed]);
  const order = useMemo(() => orderStreams(infos, quality, best, rank, failed), [infos, quality, best, rank, failed]);
  /** LB/RB: the filter before or after; "edge" at either end. */
  const step = (direction: 1 | -1) => {
    const next = QUALITY_FILTERS[QUALITY_FILTERS.findIndex(({ id }) => id === quality) + direction];
    if (!next) return "edge" as const;
    setQuality(next.id);
  };
  /** The source a row's focus id points at ("stream:…:<index>:watch"). */
  const indexOf = (focusId: string) => {
    const match = /^stream:.*:(\d+):(?:watch|download)$/.exec(focusId);
    const index = match ? Number(match[1]) : -1;
    return index >= 0 && index < streams.length ? index : -1;
  };
  return { infos, best, order, quality, setQuality, step, indexOf, failed, busy };
}
