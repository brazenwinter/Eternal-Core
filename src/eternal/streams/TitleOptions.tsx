// Core 2.3.0 (2.2.0 tour: "Stremio: pressing start should open up more options especially download options", board
// T22Stremio): Start on a film's or an episode's page opens Options from the right, downloads first: Download best match
// (the pick the countdown would play, saved instead), Pick a version (each direct link with its quality, source and size),
// on a series this episode or the season (the rest, or all of it), Subtitles saved beside the video and the Download folder
// (values that change on press), then Add to Library and Autoplay. Direct links only: the http(s) files the add-ons link
// to, through Core's own downloader (directDownload.ts, Rust re-checks the scheme). Torrent-only ways aren't offered, since
// Aster's torrent downloads share pieces while they run. Downloads are queued with the others and show in Activities.
import { useMemo, useState } from "react";
import type { CinemaDownload, CinemaDownloadRequest } from "../../cinemaState";
import { language, t } from "../../i18n";
import { toast } from "../../store";
import { getStreams, getSubtitles, type Manifest, type Stream, type Subtitle, type Video } from "../../stremio";
import { mediaLanguageTag } from "../../views/cinemaStreamDetails";
import { coreSubtitleAdd, directLink } from "../directDownload";
import { setEternal, useEternal } from "../settings";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { directOrder, downloadPick, nextChoice, notDirect, seasonEpisodes, subtitleChoices, type WayFacts } from "./downloadRules";
import { useSourceRanker } from "./sourcePrefs";
import { bestMatch, streamInfo, type StreamInfo } from "./streamInfo";
import { qualityWord } from "./WaysHero";

type Addon = { url: string; manifest: Manifest };

export type TitleOptionsHost = {
  /** The title's name, and the episode on the page (a series). */
  name: string;
  type: string;
  episode?: Video;
  /** The episodes of the season on the page, in order. */
  season?: Video[];
  seasonNumber?: number | null;
  addons: Addon[];
  /** The page's ways to watch, as Ways to watch reads them, and its Best match. */
  streams: Stream[];
  infos: StreamInfo[];
  best: number;
  subtitles: Subtitle[];
  /** The download request for a stream of `video` (StreamingTab's direct request, with the title's details). */
  request: (stream: Stream, video?: Video) => CinemaDownloadRequest | null;
  /** Queues it in the download folder (StreamingTab's own queue). */
  add: (request: CinemaDownloadRequest) => Promise<CinemaDownload>;
  folder?: string | null;
  pickFolder: () => void;
  inLibrary: boolean;
  toggleLibrary: () => void;
};

const SUBS_KEY = "core.streamDownloadSubtitles";
const label = (tag: string) => {
  if (tag === "off") return t("Off");
  try { const name = new Intl.DisplayNames(language(), { type: "language" }).of(tag) ?? tag; return name.charAt(0).toLocaleUpperCase() + name.slice(1); }
  catch { return tag; }
};
const episodeCode = (video?: Video) => video && video.season !== undefined ? `S${video.season} E${video.episode ?? video.number ?? "?"}` : "";

/** The best subtitle file for a language among a stream's own and the title's. */
function subtitleFor(stream: Stream | undefined, shared: Subtitle[], tag: string): Subtitle | undefined {
  if (tag === "off") return undefined;
  const all = [...(Array.isArray(stream?.subtitles) ? stream.subtitles : []), ...shared];
  return all.find((sub) => typeof sub?.url === "string" && /^https?:/i.test(sub.url) && mediaLanguageTag(sub.lang ?? "", language()) === tag);
}

export function TitleOptions({ open, host, onClose }: { open: boolean; host: TitleOptionsHost; onClose: () => void }) {
  const [view, setView] = useState<"main" | "versions">("main");
  const autoplay = useEternal("autoPlayBest");
  const ranker = useSourceRanker();
  const facts = useMemo<WayFacts[]>(() => host.streams.map((stream, index) => ({
    direct: !!directLink(stream), height: host.infos[index]?.height, sizeBytes: host.infos[index]?.sizeBytes, rank: ranker(stream.provider),
  })), [host.streams, host.infos, ranker]);
  const pick = downloadPick(facts, host.best);
  const versions = directOrder(facts);
  const torrents = notDirect(facts);
  const series = host.type === "series" && !!host.episode;

  const tags = useMemo(() => {
    const found = [...host.subtitles, ...host.streams.flatMap((stream) => Array.isArray(stream.subtitles) ? stream.subtitles : [])]
      .map((sub) => mediaLanguageTag(sub?.lang ?? "", language())).filter(Boolean);
    const mine = mediaLanguageTag(language(), language());
    return subtitleChoices([...(found.includes(mine) ? [mine] : []), ...found]);
  }, [host.subtitles, host.streams]);
  const [subs, setSubs] = useState(() => localStorage.getItem(SUBS_KEY) ?? "off");
  const subsShown = tags.includes(subs) ? subs : "off";

  const close = () => { setView("main"); onClose(); };
  const withFolder = (run: () => void) => {
    if (!host.folder) { toast(t("Pick a download folder first."), "info", "stremio"); host.pickFolder(); return; }
    run();
  };
  /** Queues one stream of one video, with its subtitles beside it when asked. */
  const queue = async (stream: Stream, video: Video | undefined, shared: Subtitle[]) => {
    const request = host.request(stream, video);
    if (!request) throw new Error("not-direct");
    const job = await host.add(request);
    const sub = subtitleFor(stream, shared, subsShown);
    if (sub && job?.id) await coreSubtitleAdd(sub.url, job.id, subsShown).catch(() => toast(t("The subtitles couldn't be saved."), "warn", "stremio"));
    return job;
  };
  const downloadIndex = (index: number) => withFolder(() => {
    const stream = host.streams[index];
    if (!stream) return;
    void queue(stream, host.episode, host.subtitles).catch(() => toast(t("That one can't be downloaded."), "warn", "stremio"));
  });
  // A season: each episode's ways are looked up from the add-ons, the best direct link of each is queued.
  const downloadSeason = (scope: "rest" | "all") => withFolder(() => {
    const list = seasonEpisodes(host.season ?? [], host.episode?.id, scope);
    if (!list.length) return;
    toast(t("Looking up {n} episodes. Downloads join Activities as they're found.", { n: list.length }), "info", "stremio");
    void (async () => {
      let queued = 0, missing = 0;
      for (const video of list) {
        try {
          const [streams, shared] = await Promise.all([getStreams(host.addons, host.type, video.id), getSubtitles(host.addons, host.type, video.id).catch(() => [])]);
          const infos = streams.map((stream) => streamInfo(stream, language()));
          const ways = streams.map((stream, index) => ({ direct: !!directLink(stream), height: infos[index].height, sizeBytes: infos[index].sizeBytes, rank: ranker(stream.provider) }));
          const best = bestMatch(infos, ways.map((way) => way.direct), ways.map((way) => way.rank ?? 0));
          const index = downloadPick(ways, best);
          if (index < 0) { missing += 1; continue; }
          await queue(streams[index], video, shared);
          queued += 1;
        } catch { missing += 1; }
      }
      toast(missing ? t("Queued {queued} of {total}. {missing} had no direct link.", { queued, total: list.length, missing })
        : t("Queued all {total}.", { total: list.length }), missing ? "info" : "good", "stremio");
    })();
  });

  const pickedInfo = pick >= 0 ? host.infos[pick] : undefined;
  const wayLine = (info?: StreamInfo) => info ? [qualityWord(info), info.provider, info.size].filter(Boolean).join(" · ") : "";
  const seasonList = host.season ?? [];
  const rest = seasonEpisodes(seasonList, host.episode?.id, "rest").length;
  const downloads: SheetRow[] = [
    { id: "best", label: t("Download best match"), sub: pickedInfo ? wayLine(pickedInfo) : t("No direct link for this one"), icon: SHEET_ICONS.download,
      value: pickedInfo ? t("Direct link") : undefined, disabled: pick < 0, run: () => downloadIndex(pick) },
    { id: "versions", label: t("Pick a version"), sub: versions.length ? t("{n} direct links, by quality and size", { n: versions.length }) : t("None are direct links"),
      icon: SHEET_ICONS.list, chevron: true, disabled: !versions.length, run: () => { setView("versions"); return "stay"; } },
    ...(series ? [
      { id: "episode", label: t("Download this episode"), sub: [episodeCode(host.episode), pickedInfo && wayLine(pickedInfo)].filter(Boolean).join(" · "),
        icon: SHEET_ICONS.download, disabled: pick < 0, run: () => downloadIndex(pick) },
      ...(rest > 1 && rest < seasonList.length ? [{ id: "rest", label: t("Download the rest of the season"),
        sub: t("Season {s} · {n} episodes from this one", { s: host.seasonNumber ?? "?", n: rest }), icon: SHEET_ICONS.library, run: () => downloadSeason("rest") }] : []),
      ...(seasonList.length > 1 ? [{ id: "season", label: t("Download the whole season"),
        sub: t("Season {s} · {n} episodes", { s: host.seasonNumber ?? "?", n: seasonList.length }), icon: SHEET_ICONS.library, run: () => downloadSeason("all") }] : []),
    ] : []),
    { id: "subs", label: t("Subtitles"), sub: tags.length > 1 ? t("Saved beside the video") : t("None offered for this one"), icon: SHEET_ICONS.subtitles,
      value: label(subsShown), disabled: tags.length <= 1, run: () => { const next = nextChoice(tags, subsShown); setSubs(next); localStorage.setItem(SUBS_KEY, next); return "stay"; } },
    { id: "folder", label: t("Download folder"), sub: host.folder ? t("A picks another") : t("Not chosen yet"), icon: SHEET_ICONS.folder,
      value: host.folder ? host.folder : t("Choose"), run: () => host.pickFolder() },
  ];
  const more: SheetRow[] = [
    { id: "library", label: host.inLibrary ? t("Remove from Library") : t("Add to Library"), icon: SHEET_ICONS.star, danger: host.inLibrary,
      run: () => host.toggleLibrary() },
    { id: "autoplay", label: t("Play the best match by itself"), sub: t("After a short countdown"), icon: SHEET_ICONS.play, value: autoplay ? t("On") : t("Off"),
      run: () => { void setEternal({ autoPlayBest: !autoplay }); return "stay"; } },
  ];
  const versionRows: SheetRow[] = versions.map((index) => {
    const info = host.infos[index];
    return { id: `v${index}`, label: [qualityWord(info), info.picture[0]].filter(Boolean).join(" · "), sub: [info.provider, info.size].filter(Boolean).join(" · "),
      icon: SHEET_ICONS.download, run: () => { downloadIndex(index); close(); } };
  });
  const context = series ? `${host.name} · ${episodeCode(host.episode)}` : host.name;
  return <>
    <OptionsSheet open={open && view === "main"} context={context} onClose={close}
      sections={[{ title: t("Download"), rows: downloads }, { title: t("Also"), rows: more }]}
      note={t("Direct links only: files your add-ons link to. Torrent-only ways aren't offered.")} />
    <OptionsSheet open={open && view === "versions"} title={t("Pick a version")}
      context={[episodeCode(host.episode), t("{n} direct links", { n: versions.length })].filter(Boolean).join(" · ")}
      onClose={() => setView("main")} sections={[{ rows: versionRows }]}
      note={torrents ? (torrents === 1 ? t("1 more way is a torrent only, so it isn't listed.") : t("{n} more ways are torrents only, so they aren't listed.", { n: torrents })) : undefined} />
  </>;
}
