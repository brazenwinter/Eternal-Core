// Core 2.4.0 (2.3.0 tour, "Options needed when clicking on entire show/movie", board T23Stremio): X on any show or film,
// from its tile, Continue watching or its page, opens one Options sheet for the whole title: Resume (or Play) and Play
// from the start; Download the season, the whole show or the movie (best direct link each, queueBest.ts), Subtitles and
// the Download folder; Mark watched, Autoplay for this show and Preferred source (kept per show in Core's settings,
// showPrefs.ts); Library, Remove from Continue watching and Details. On an episode of the title's page X shows that
// episode's rows first, then "Whole show". Start stays the page's own menu (TitleOptions.tsx). The rows are chosen by
// titleSheetRules.ts.
import { useEffect, useMemo, useState } from "react";
import { api } from "../../api";
import type { CinemaDownload, CinemaDownloadRequest } from "../../cinemaState";
import { language, t } from "../../i18n";
import { toast } from "../../store";
import { getStreams, getTitleMetadata, type Manifest, type Meta, type Stream, type Video } from "../../stremio";
import { mediaLanguageTag } from "../../views/cinemaStreamDetails";
import { episodeOrder } from "../media/pipEpisodes";
import { useEternal } from "../settings";
import { OptionsSheet, SHEET_ICONS, type SheetRow, type SheetSection } from "../ui/OptionsSheet";
import { directOrder, nextChoice, notDirect } from "./downloadRules";
import { queueBest, queueStream } from "./queueBest";
import { wayFailed } from "./failedWays";
import { directLink } from "../directDownload";
import { streamInfo, type StreamInfo } from "./streamInfo";
import { qualityWord } from "./WaysHero";
import "./title-sheet25.css";
import { useSimkl } from "./simkl"; // Core 3.4.0
import { simklPageOf } from "./simklRules";
import { setShowPrefs, useShowPrefs } from "./showPrefs";
import { nextSource, showAutoplay } from "./showRules";
import { loadStreamAddons, useSourceRanker, useStreamAddons } from "./sourcePrefs";
import { code, seasonOf, titleRows, type TitleRowId } from "./titleSheetRules";

type Addon = { url: string; manifest: Manifest };
const SUBS_KEY = "core.streamDownloadSubtitles"; // shared with Start's Options (TitleOptions.tsx)

export type TitleSheetHost = {
  meta: Meta;
  /** The add-on the title came from (its full details, with every episode, are asked there). */
  origin: string;
  addons: Addon[];
  /** Where he stopped: the episode and the line under it ("14 min left"). */
  resume?: { video?: Video; line?: string };
  /** X was pressed on this episode of the title's page: its rows come first. */
  episode?: Video;
  /** The season the page shows, when it's open. */
  season?: number;
  inLibrary: boolean;
  toggleLibrary: () => void;
  inHistory: boolean;
  removeHistory: () => void;
  /** Plays `video` (a series) or the film; `fromStart` starts it at the beginning. Opens the page first when needed. */
  play: (video: Video | undefined, fromStart: boolean, meta: Meta) => void;
  /** Continue watching moves on past these (null: the film is watched). */
  markWatched: (after: Video | undefined, meta: Meta) => void;
  details: () => void;
  request: (stream: Stream, video: Video | undefined, meta: Meta) => CinemaDownloadRequest | null;
  add: (request: CinemaDownloadRequest) => Promise<CinemaDownload>;
  folder?: string | null;
  pickFolder: () => void;
};

const subtitleLabel = (tag: string) => {
  if (tag === "off") return t("Off");
  try { const name = new Intl.DisplayNames(language(), { type: "language" }).of(tag) ?? tag; return name.charAt(0).toLocaleUpperCase() + name.slice(1); }
  catch { return tag; }
};

export function TitleSheet({ open, host, onClose }: { open: boolean; host: TitleSheetHost; onClose: () => void }) {
  const [view, setView] = useState<"episode" | "title" | "versions">(host.episode ? "episode" : "title");
  const [meta, setMeta] = useState<Meta>(host.meta);
  const own = useShowPrefs(host.meta.id);
  const globalAuto = useEternal("autoPlayNext");
  const ranker = useSourceRanker(host.meta.id);
  const addonNames = useStreamAddons((state) => state.names);
  const [subs, setSubs] = useState(() => localStorage.getItem(SUBS_KEY) ?? "off");
  const series = host.meta.type === "series";

  // Every episode: the tile's details often have none, so the title's full details are asked once the sheet opens.
  useEffect(() => {
    if (!open) return;
    setView(host.episode ? "episode" : "title");
    setMeta(host.meta);
    void loadStreamAddons();
    if (!series || host.meta.videos?.length) return;
    let live = true;
    void getTitleMetadata(host.origin, host.meta).then((found) => { if (live && found?.meta) setMeta((before) => ({ ...before, ...found.meta })); }).catch(() => {});
    return () => { live = false; };
  }, [open, host.meta.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const episodes = useMemo(() => series ? episodeOrder(meta.videos) : [], [series, meta.videos]);
  const resumeVideo = host.resume?.video && episodes.find((video) => video.id === host.resume!.video!.id) || host.resume?.video;
  const season = resumeVideo?.season ?? host.season ?? episodes.find((video) => (video.season ?? 0) > 0)?.season;
  const facts = { type: host.meta.type, resume: host.resume, episodes, season, inLibrary: host.inLibrary, inHistory: host.inHistory };
  const rows = titleRows(facts);
  const simklPage = useSimkl((state) => simklPageOf(state.places, host.meta.id)); // Core 3.4.0 (Simkl)
  const { list: seasonList, after: afterSeason } = seasonOf(facts);
  const mine = mediaLanguageTag(language(), language());
  const subChoices = useMemo(() => ["off", ...(mine ? [mine] : [])], [mine]);
  const autoplay = showAutoplay(own, globalAuto);

  const watched = (after: Video | undefined) => {
    host.markWatched(after, meta);
    toast(after ? t("Marked as watched. Up next: {code}", { code: code(after) }) : t("Marked as watched."), "good", "stremio");
  };
  const close = () => { setView(host.episode ? "episode" : "title"); onClose(); };
  const withFolder = (run: () => void) => {
    if (!host.folder) { toast(t("Pick a download folder first."), "info", "stremio"); host.pickFolder(); return; }
    run();
  };
  const download = (videos: (Video | undefined)[]) => withFolder(() => {
    void queueBest({ addons: host.addons, type: host.meta.type, id: host.meta.id, ranker, subtitles: subs,
      request: (stream, video) => host.request(stream, video, meta), add: host.add }, videos);
  });
  const waiting = series && !episodes.length;
  const count = (n: number) => n === 1 ? t("1 episode") : t("{n} episodes", { n });

  const row = (id: TitleRowId): SheetRow => {
    switch (id) {
      case "resume": return { id, label: resumeVideo ? t("Resume {code}", { code: code(resumeVideo) }) : t("Resume"), sub: host.resume?.line,
        icon: SHEET_ICONS.play, run: () => host.play(resumeVideo, false, meta) };
      case "play": return { id, label: t("Play"), sub: series ? code(episodes[0]) || undefined : undefined, icon: SHEET_ICONS.play,
        run: () => host.play(series ? episodes[0] : undefined, false, meta) };
      case "start": return { id, label: t("Play from the start"), sub: series ? code(episodes[0]) || undefined : undefined, icon: SHEET_ICONS.undo,
        disabled: waiting, run: () => host.play(series ? episodes[0] : undefined, true, meta) };
      case "season": return { id, label: t("Download season {n}", { n: season ?? "" }), sub: count(seasonList.length), icon: SHEET_ICONS.download,
        run: () => download(seasonList) };
      case "show": return { id, label: t("Download the whole show"), sub: count(episodes.length), icon: SHEET_ICONS.library, run: () => download(episodes) };
      case "movie": return { id, label: t("Download the movie"), sub: t("Best match, direct link"), icon: SHEET_ICONS.download, run: () => download([undefined]) };
      case "subs": return { id, label: t("Subtitles"), sub: t("Saved beside downloads"), icon: SHEET_ICONS.subtitles, value: subtitleLabel(subChoices.includes(subs) ? subs : "off"),
        run: () => { const next = nextChoice(subChoices, subChoices.includes(subs) ? subs : "off"); setSubs(next); localStorage.setItem(SUBS_KEY, next); return "stay"; } };
      case "folder": return { id, label: t("Download folder"), icon: SHEET_ICONS.folder, value: host.folder ? host.folder : t("Choose"), run: () => host.pickFolder() };
      case "watched": return series
        ? { id, label: t("Mark season {n} watched", { n: season ?? "" }), sub: afterSeason ? t("Continue watching moves on to {code}", { code: code(afterSeason) }) : undefined,
          icon: SHEET_ICONS.check, disabled: !seasonList.length, run: () => watched(afterSeason) }
        : { id, label: t("Mark watched"), icon: SHEET_ICONS.check, run: () => watched(undefined) };
      case "autoplay": return { id, label: t("Autoplay for this show"), sub: own?.autoplay === undefined ? t("As in Settings") : undefined, icon: SHEET_ICONS.play,
        value: autoplay ? t("On") : t("Off"), run: () => { void setShowPrefs(host.meta.id, { autoplay: !autoplay }); return "stay"; } };
      case "source": return { id, label: t("Preferred source"), sub: own?.source ? t("For this title only") : t("As in Settings"), icon: SHEET_ICONS.sort,
        value: own?.source ?? t("Any"), disabled: !addonNames.length,
        run: () => { void setShowPrefs(host.meta.id, { source: nextSource(addonNames, own?.source) }); return "stay"; } };
      case "library": return host.inLibrary
        ? { id, label: t("Remove from Library"), icon: SHEET_ICONS.star, danger: true, run: () => host.toggleLibrary() }
        : { id, label: t("Add to Library"), icon: SHEET_ICONS.star, run: () => host.toggleLibrary() };
      case "history": return { id, label: t("Remove from Continue watching"), icon: SHEET_ICONS.trash, danger: true, run: () => host.removeHistory() };
      case "details": return { id, label: t("Details and cast"), icon: SHEET_ICONS.list, chevron: true, run: () => host.details() };
      default: return { id, label: id, run: () => undefined };
    }
  };
  // Core 3.4.0 (code check N1310): under an episode, "Whole show" and "Pick a version" go back to the episode on B only.
  // A row that does its job (Play, Details, a version) closes the whole sheet, so nothing is left over the player.
  const finishing = (item: SheetRow): SheetRow => !host.episode ? item : { ...item, run: () => {
    const result = item.run();
    if (result === "stay") return "stay";
    close();
    return "stay";
  } };
  const sections: SheetSection[] = [
    { rows: rows.watch.map(row).map(finishing) },
    { title: t("Download"), rows: rows.download.map(row).map(finishing) },
    { title: t("Watching"), rows: rows.watching.map(row).map(finishing) },
    { rows: rows.library.map(row).map(finishing) },
    // Core 3.4.0 (Simkl's rule): a title Core shows from Simkl's data links to its Simkl page.
    ...(simklPage ? [{ rows: [{ id: "simkl", label: t("See it on Simkl"), sub: t("Its page at Simkl, where your Nuvio place came from"), icon: SHEET_ICONS.external,
      run: () => { void api.openUrl(simklPage).catch(() => undefined); } }] }] : []),
  ];
  // 2.5.0 (his 2.4.0 tour, "options menu when clicking on just episode is half empty"): the episode's sheet is complete on its
  // own. Its picture, title and a two-line summary at the top, then Play, Play from the start, Download this episode, Pick a
  // version (its ways looked up when opened, the same list as Start's Options), Subtitles, Mark watched up to here, Autoplay
  // for this show and Preferred source, each showing its current value, then Whole show ›.
  const episode = host.episode;
  const [ways, setWays] = useState<{ id: string; loading: boolean; streams: Stream[]; infos: StreamInfo[] } | null>(null);
  useEffect(() => { if (!open) setWays(null); }, [open]);
  const lookUpWays = (video: Video) => {
    if (ways?.id === video.id && (ways.loading || ways.streams.length)) return;
    setWays({ id: video.id, loading: true, streams: [], infos: [] });
    const locale = language();
    const done = (streams: Stream[]) => setWays((now) => now?.id === video.id ? { id: video.id, loading: false, streams, infos: streams.map((stream) => streamInfo(stream, locale)) } : now);
    let latest: Stream[] = [];
    const cap = window.setTimeout(() => done(latest), 12_000);
    void getStreams(host.addons, host.meta.type, video.id, (arrived) => { latest = arrived; })
      .then((all) => { window.clearTimeout(cap); done(all.length ? all : latest); }, () => { window.clearTimeout(cap); done(latest); });
  };
  const wayFacts = useMemo(() => (ways?.streams ?? []).map((stream, index) => ({ direct: !!directLink(stream), height: ways!.infos[index]?.height,
    sizeBytes: ways!.infos[index]?.sizeBytes, rank: ranker(stream.provider), failed: wayFailed(ways!.infos[index]?.identity) })), [ways, ranker]);
  const versionOrder = directOrder(wayFacts);
  const versionsValue = !ways || ways.id !== episode?.id ? undefined : ways.loading ? t("Looking…") : versionOrder.length ? String(versionOrder.length) : t("None");
  const resumeHere = !!episode && host.resume?.video?.id === episode.id;
  // Core 3.4.0 (code check N0550, N1312): an episode missing from the ordered list (or a list not loaded yet) never
  // sends Continue watching back to the first episode or marks the show finished: the row waits instead.
  const episodeAt = episode ? episodes.findIndex((video) => video.id === episode.id) : -1;
  const after = episodeAt >= 0 ? episodes[episodeAt + 1] : undefined;
  const episodeSections: SheetSection[] = episode ? [
    { rows: [
      { id: "ep-play", label: resumeHere ? t("Resume {code}", { code: code(episode) }) : t("Play {code}", { code: code(episode) }),
        sub: resumeHere ? host.resume?.line : episode.title || episode.name, icon: SHEET_ICONS.play, run: () => host.play(episode, false, meta) },
      { id: "ep-start", label: t("Play from the start"), sub: code(episode) || undefined, icon: SHEET_ICONS.undo, run: () => host.play(episode, true, meta) },
    ] },
    { title: t("Download"), rows: [
      { id: "ep-download", label: t("Download this episode"), sub: host.folder ? t("Best match, direct link") : t("Pick a download folder first"),
        icon: SHEET_ICONS.download, value: host.folder ? t("Best match") : t("Choose"), run: () => download([episode]) },
      { id: "ep-versions", label: t("Pick a version"), sub: versionsValue === undefined ? t("Looks up this episode's ways") : t("Direct links, by quality and size"),
        icon: SHEET_ICONS.list, value: versionsValue, chevron: true, run: () => { lookUpWays(episode); setView("versions"); return "stay"; } },
      { id: "ep-subs", label: t("Subtitles"), sub: t("Saved beside downloads"), icon: SHEET_ICONS.subtitles, value: subtitleLabel(subChoices.includes(subs) ? subs : "off"),
        run: () => { const next = nextChoice(subChoices, subChoices.includes(subs) ? subs : "off"); setSubs(next); localStorage.setItem(SUBS_KEY, next); return "stay"; } },
    ] },
    { title: t("Watching"), rows: [
      { id: "ep-watched", label: t("Mark watched up to here"), sub: after ? t("Continue watching moves on to {code}", { code: code(after) }) : t("The last one out"),
        icon: SHEET_ICONS.check, disabled: episodeAt < 0, run: () => watched(after) },
      { id: "ep-autoplay", label: t("Autoplay for this show"), sub: own?.autoplay === undefined ? t("As in Settings") : undefined, icon: SHEET_ICONS.play,
        value: autoplay ? t("On") : t("Off"), run: () => { void setShowPrefs(host.meta.id, { autoplay: !autoplay }); return "stay"; } },
      { id: "ep-source", label: t("Preferred source"), sub: own?.source ? t("For this show only") : t("As in Settings"), icon: SHEET_ICONS.sort,
        value: own?.source ?? t("Any"), disabled: !addonNames.length,
        run: () => { void setShowPrefs(host.meta.id, { source: nextSource(addonNames, own?.source) }); return "stay"; } },
    ] },
    { rows: [{ id: "whole", label: t("Whole show"), sub: host.meta.name, icon: SHEET_ICONS.library, chevron: true, run: () => { setView("title"); return "stay"; } }] },
  ] : [];
  const summary = episode ? (episode.overview || episode.description || "").trim() : "";
  const episodeLead = episode ? <div className="core-ep-lead">
    <span className="core-ep-lead-art">{episode.thumbnail ? <img src={episode.thumbnail} alt="" /> : null}</span>
    <span className="core-ep-lead-copy">
      <strong>{[code(episode), episode.title || episode.name].filter(Boolean).join(" · ")}</strong>
      {summary && <small>{summary}</small>}
    </span>
  </div> : null;
  const versionRows: SheetRow[] = versionOrder.map((index) => {
    const info = ways!.infos[index];
    return finishing({ id: `v${index}`, label: [qualityWord(info), info.picture[0]].filter(Boolean).join(" · ") || t("A version"), sub: [info.provider, info.size].filter(Boolean).join(" · "),
      icon: SHEET_ICONS.download, run: () => withFolder(() => {
        const stream = ways!.streams[index];
        if (!stream || !episode) return;
        void queueStream({ addons: host.addons, type: host.meta.type, id: host.meta.id, ranker, subtitles: subs,
          request: (way, video) => host.request(way, video, meta), add: host.add }, stream, episode, [])
          .catch(() => toast(t("That one can't be downloaded."), "warn", "stremio"));
      }) });
  });
  const torrents = notDirect(wayFacts);

  return <>
    <OptionsSheet open={open && view === "episode" && !!episode} context={`${host.meta.name} · ${code(episode)}`} onClose={close} sections={episodeSections}
      lead={episodeLead} />
    <OptionsSheet open={open && view === "versions" && !!episode} title={t("Pick a version")}
      context={[code(episode), ways?.loading ? t("Looking up its ways…") : t("{n} direct links", { n: versionOrder.length })].filter(Boolean).join(" · ")}
      onClose={() => setView("episode")} sections={[{ rows: versionRows }]}
      note={ways?.loading ? t("Asking your add-ons…") : !versionOrder.length ? t("None of this episode's ways is a direct link.")
        : torrents ? (torrents === 1 ? t("1 more way is a torrent only, so it isn't listed.") : t("{n} more ways are torrents only, so they aren't listed.", { n: torrents })) : undefined} />
    <OptionsSheet open={open && view === "title"} context={`${host.meta.name} · ${series ? t("Whole show") : t("Movie")}`}
      onClose={() => (episode ? setView("episode") : close())} sections={sections}
      note={waiting ? t("Looking up the episodes…") : t("Downloads use direct links only.")} />
  </>;
}
