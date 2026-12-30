// Core 2.4.0 (2.3.0 tour, "Pages you left blank": Home): a Continue watching row from Stremio, under Home's shelf. Down at
// the shelf opens it (after Holiday picks while they show), as the picks row does: it rises from the bottom; A opens the
// title in Streaming (Streaming's own page, which resumes it), X its Options, B or Up puts it away. Read from Streaming's
// own lists on this PC (cinemaState.ts), never from Stremio's servers: nothing is fetched to draw it. With no Stremio
// profile, or nothing half-watched, there is no row and no peek.
// 3.0.0 (2.5.0 tour, review L3: "revert continue watching to where it was before"): 2.4.0's version again, as he saw it:
// no row at rest, the small "Continue watching ▾" at the bottom right, Down from the shelf shows Holiday picks first and
// then slides the row up from the bottom, B or Up sinks it back, and the shelf and hero never move. 2.5.0's always-on row
// (bbed32c, board T24Home) is gone; its log line stays.
import { api } from "../../api";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { readCinemaAccount, readCinemaHistory, readCinemaLibrary } from "../../cinemaState";
import { useHints } from "../../components/Hints";
import { Img } from "../../components/Img";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { useServiceLinks } from "../../serviceLinks";
import { useStore } from "../../store";
import { useReducedMotionSetting } from "../shell/marks";
import { useMeanings } from "../controls/useMeanings";
import { OptionsSheet, SHEET_ICONS } from "../ui/OptionsSheet";
import { setEternal, useEternal } from "../settings";
import { artLine, artSourceOf, continueArt, continueList, knownMetas, leftText, progressOf, stageLift, type ArtSource, type ContinueEntry, type WatchAccount,
  type WatchHistory, type WatchMeta } from "./continueRules";
import "./continue.css";
import { EpisodesLeft } from "../streams/EpisodesLeft";
import { followShows, freshShow } from "../streams/showEpisodes";
import { freshFirst } from "../streams/episodesLeftRules";
import { readSimklPlaces, refreshSimkl, useSimkl } from "../streams/simkl";
import { cinemetaPoster, mergeSimkl, simklPageOf, type SimklPlace } from "../streams/simklRules";
import { AsterIcon } from "../../components/AsterIcon";
import { refreshYouTube, playYouTube, useYouTube } from "../youtube/youtube"; // Core 4.0.0 (drawing 43): YouTube joins the row
import { freshHidden, minutesLeft, shown as shownYouTube, watchedAt, type YtVideo } from "../youtube/rules";

/** Core 4.0.0 (drawing 43): one card in the row, Stremio's or YouTube's, with when it was last watched. */
type Item = { kind: "stremio"; key: string; entry: ContinueEntry; at: number } | { kind: "youtube"; key: string; video: YtVideo; at: number };

/** 4.0.0 (his 3.5.0 tour, item 3): the room between Home's games and the row while it is up, in rem. */
export const CW_GAP_REM = 2;

const simklShell = (place: SimklPlace, imdb: string): WatchMeta => ({ id: imdb, type: place.kind, name: place.title, poster: cinemetaPoster(imdb) });

const useRow = create<{ open: boolean; index: number; list: ContinueEntry[]; known: Readonly<Record<string, WatchMeta>>; count: number }>(() => ({ open: false, index: 0, list: [], known: {}, count: 0 }));

/** Home's shelf (or the Holiday picks row), Down at its edge: opens Continue watching when there's anything in it. */
export function coreContinueDown(): boolean {
  if (!useRow.getState().count) return false;
  useRow.setState({ open: true, index: 0 });
  return true;
}

function read(profile: string | null): { list: ContinueEntry[]; known: Record<string, WatchMeta> } {
  if (!profile) return { list: [], known: {} };
  const history = readCinemaHistory(profile) as unknown as WatchHistory[];
  // Core 3.4.0 (Simkl): his saved places at Simkl (from Nuvio) join in; per title the newer place wins; nothing is taken away.
  const places = useSimkl.getState().places;
  const withSimkl = places.length ? mergeSimkl(history, places, simklShell) : history;
  const byTime = continueList(withSimkl, readCinemaAccount(profile) as unknown as WatchAccount[]);
  // Core 3.4.0 (tour 29): a show with new episodes since he last watched comes first, as in Streaming.
  followShows(byTime);
  const list = freshFirst(byTime, (entry) => freshShow(entry.meta.id));
  // 3.1.0: what this PC knows of each title (its background and episodes), for the ones the account gives a poster only.
  const known = knownMetas([...history.map((item) => item.meta), ...readCinemaLibrary(profile).map((item) => item.meta as unknown as WatchMeta)]);
  return { list, known };
}

// 3.1.0 (his words, 23 Dec: "The main problem with continue watching was the artwork getting cut off"): each tile shows its
// subject whole. Real wide art first (the episode's thumbnail, the title's background), checked to be wide when it loads;
// a portrait poster is never cropped into the 16:9 tile: it shows whole on a blurred copy of itself. Which one each tile
// used is logged once per run.
const logged = new Set<string>();
function logArt(title: string, id: string, source: ArtSource) {
  const key = `${id}:${source}`;
  if (logged.has(key)) return;
  if (logged.size > 200) logged.clear();
  logged.add(key);
  api.log("info", artLine(title, source));
}

function TileArt({ entry, known }: { entry: ContinueEntry; known: WatchMeta | undefined }) {
  const art = useMemo(() => continueArt(entry, known), [entry, known]);
  const { name, id } = entry.meta;
  useEffect(() => { if (!art.wide.length && !art.poster) logArt(name, id, "none"); }, [art, name, id]);
  const whole = art.poster
    ? <span className="core-cw-art-whole">
      <Img className="core-cw-art-blur" srcs={[art.poster]} />
      <Img className="core-cw-art-poster" srcs={[art.poster]} onLoad={() => logArt(name, id, "poster")} />
    </span>
    : <span className="core-cw-art-none" aria-hidden="true">{name}</span>;
  if (!art.wide.length) return whole;
  return <Img className="core-cw-art-wide" srcs={art.wide.map((pick) => pick.src)} requireShape="landscape" fallback={whole}
    onLoad={(_src, _size, _cropped, original) => logArt(name, id, artSourceOf(art.wide, original))} />;
}

function openTitle(entry: ContinueEntry) {
  useRow.setState({ open: false });
  useStore.setState({ view: "streaming", detailsId: null });
  // Streaming opens the title's page as soon as it's ready (watch/watch.ts holds the ask), as Core's search does.
  window.dispatchEvent(new CustomEvent("core:open-title", { detail: { type: entry.meta.type, id: entry.meta.id, name: entry.meta.name,
    poster: entry.meta.poster, background: entry.meta.background } }));
}

function left(entry: ContinueEntry) {
  const { h, m } = leftText(entry);
  return h ? t("{h} h {m} min left", { h, m }) : t("{m} min left", { m });
}

/** Core 4.0.0 (drawing 43): a YouTube card plays in YouTube's own player, at the second he left. */
function openVideo(video: YtVideo) {
  useRow.setState({ open: false });
  playYouTube(video, true);
}

export function HomeContinue({ active }: { active: boolean }) {
  const enabled = useEternal("homeContinue") !== false;
  const profile = useServiceLinks((state) => state.stremioProfile);
  const onHome = useStore((state) => state.view === "home" && !state.detailsId && !state.overlay);
  const { open: wanted, index: rawIndex, list, known } = useRow();
  // Core 4.0.0 (drawing 43): his unfinished YouTube videos join the row (read from YouTube's own pages, youtube.ts).
  const tubeLists = useYouTube((state) => state.lists);
  const hiddenTube = useEternal("youtubeHidden");
  useEffect(() => { if (onHome && enabled) void refreshYouTube(); }, [onHome, enabled]);
  const items = useMemo((): Item[] => {
    const now = Date.now();
    const tube = shownYouTube(tubeLists, freshHidden(hiddenTube, now)).keep.slice(0, 6)
      .map((video, position): Item => ({ kind: "youtube", key: `youtube:${video.id}`, video, at: watchedAt(video.section, position, now) }));
    const films = list.map((entry): Item => ({ kind: "stremio", key: `${entry.meta.type}:${entry.meta.id}`, entry, at: entry.updated }));
    return [...films, ...tube].sort((a, b) => b.at - a.at);
  }, [list, tubeLists, hiddenTube]);
  useEffect(() => { useRow.setState({ count: items.length }); }, [items.length]);
  const [sheet, setSheet] = useState(false);
  const reduced = useReducedMotionSetting();
  // Core 3.4.0 (Simkl): Home coming into view is a visible action: Simkl's saved places are asked for, at most every 20 minutes.
  const simklPlaces = useSimkl((state) => state.places);
  useEffect(() => { if (onHome && enabled) void refreshSimkl().then(() => readSimklPlaces()); }, [onHome, enabled]);
  // Read again each time Home comes back (Streaming writes its lists as you watch).
  useEffect(() => {
    if (!onHome) return;
    const { list: next, known } = enabled ? read(profile) : { list: [], known: {} };
    const key = (entries: ContinueEntry[]) => entries.map((entry) => `${entry.meta.id}:${entry.videoId}:${Math.round(entry.position)}`).join();
    const before = useRow.getState().list;
    if (key(next) !== key(before)) {
      useRow.setState({ list: next, known });
      if (next.length !== before.length) api.log("info", `[core:home] continue watching: ${next.length} title${next.length === 1 ? "" : "s"}`);
    }
  }, [onHome, profile, enabled, simklPlaces]);
  useEffect(() => { if (!onHome && useRow.getState().open) useRow.setState({ open: false }); }, [onHome]);
  const open = wanted && onHome && items.length > 0;
  const index = Math.min(rawIndex, Math.max(0, items.length - 1));
  const item = items[index];
  const current = item?.kind === "stremio" ? item.entry : undefined;
  const currentVideo = item?.kind === "youtube" ? item.video : undefined;
  const close = () => { setSheet(false); useRow.setState({ open: false }); };
  // Simkl's rule: a title shown from Simkl's data links to its Simkl page.
  const simklPage = current ? simklPageOf(simklPlaces, current.meta.id) : null;

  const live = active && open && !sheet;
  useMeanings("screen", {
    select: () => { if (current) openTitle(current); else if (currentVideo) openVideo(currentVideo); },
    back: close,
    options: () => setSheet(true),
  }, Layer.view + 2, live);
  useInput((action) => {
    switch (action) {
      case "left": return index > 0 ? useRow.setState({ index: index - 1 }) : "edge";
      case "right": return index < items.length - 1 ? useRow.setState({ index: index + 1 }) : "edge";
      case "up": return close();
      case "down": return "edge";
      default: return false;
    }
  }, Layer.view + 2, live);
  useHints([["a", "Watch"], ["x", "Options"], ["b", "Back"]], Layer.view + 2, live);

  // Closing plays the rise backwards, as Holiday picks do.
  const [shown, setShown] = useState(open);
  const [closing, setClosing] = useState(false);
  useLayoutEffect(() => {
    if (open) { setShown(true); setClosing(false); }
    else if (shown) setClosing(true);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  // 4.0.0 (code check N0415): leaving Home mid-sink ends the sink, so coming back never replays it.
  useEffect(() => { if (!onHome) { setShown(false); setClosing(false); } }, [onHome]);
  const visible = open || shown;
  // 3.1.0 (3.0.0 tour H1, board Tour30Home): while the row is up, Home's art, hero and shelf slide up together by the
  // row's height (home/continue.css reads --core-cw-lift under .core-cw-up), so the games are never under the row; B or Up
  // slides them back as the row sinks.
  const rowRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const root = document.documentElement;
    const row = rowRef.current;
    if (!open || !row) { root.classList.remove("core-cw-up"); return; }
    const shelf = document.querySelector<HTMLElement>(".home .shelf");
    const rowBottom = parseFloat(getComputedStyle(row).bottom) || 0;
    const shelfBottom = shelf ? parseFloat(getComputedStyle(shelf).bottom) || 0 : 0;
    // 4.0.0 (his 3.5.0 tour, item 3): room between the two rows (2rem), as the row's foot now has room under its last line too.
    const rem = parseFloat(getComputedStyle(root).fontSize) || 16;
    const lift = stageLift({ rowHeight: row.offsetHeight, rowBottom, shelfBottom, gap: CW_GAP_REM * rem });
    root.style.setProperty("--core-cw-lift", `${lift}px`);
    root.classList.add("core-cw-up");
    api.log("info", `[core:home] continue watching up: Home's stage lifted ${lift} px (row ${row.offsetHeight} px from ${Math.round(rowBottom)} px, shelf ended ${Math.round(shelfBottom)} px up)`);
  }, [open, items.length]);
  useEffect(() => () => document.documentElement.classList.remove("core-cw-up"), []);
  const cards = useMemo(() => items.map((card, position) => {
    if (card.kind === "youtube") {
      const video = card.video;
      return <button key={card.key} type="button" className={`core-cw-card is-youtube${position === index ? " is-focused" : ""}`}
        onClick={() => openVideo(video)} onMouseEnter={() => useRow.setState({ index: position })}>
        <span className="core-cw-art">
          <Img className="core-cw-art-wide" srcs={[video.thumb, `https://i.ytimg.com/vi/${video.id}/mqdefault.jpg`].filter((src): src is string => !!src)}
            fallback={<span className="core-cw-art-none" aria-hidden="true">{video.title}</span>} />
          <span className="core-cw-mark" aria-hidden="true"><AsterIcon name="youtube" /></span>
          <span className="core-cw-left">{t("{m} min left", { m: minutesLeft(video) })}</span>
          <span className="core-cw-progress" aria-hidden="true"><b style={{ width: `${Math.round((video.progress ?? 0) * 100)}%` }} /></span>
        </span>
        <span className="core-cw-name">{video.title}</span>
        <span className="core-cw-sub">{["YouTube", video.channel].filter(Boolean).join(" · ")}</span>
      </button>;
    }
    const entry = card.entry;
    const series = entry.meta.type === "series";
    return <button key={card.key} type="button" className={`core-cw-card${position === index ? " is-focused" : ""}`}
      onClick={() => openTitle(entry)} onMouseEnter={() => useRow.setState({ index: position })}>
      <span className="core-cw-art">
        <TileArt entry={entry} known={known[`${entry.meta.type}:${entry.meta.id}`]} />
        <span className="core-cw-progress" aria-hidden="true"><b style={{ width: `${Math.round(progressOf(entry) * 100)}%` }} /></span>
        <EpisodesLeft meta={entry.meta} />{/* Core 3.4.0: drawing 29 */}
      </span>
      <span className="core-cw-name">{entry.meta.name}</span>
      <span className="core-cw-sub">{series && entry.title && entry.title !== entry.meta.name ? `${entry.title} · ${left(entry)}` : left(entry)}</span>
    </button>;
  }), [items, index, known]);
  if (!enabled || !onHome || !items.length) return null;
  return <>
    {!visible && <div className="core-cw-peek" aria-hidden="true">{t("Continue watching")}<span className="core-cw-peek-arrow">▾</span></div>}
    {visible && <section ref={rowRef} className={`core-cw${closing && !open ? " is-closing" : ""}`} data-reduced={reduced || undefined} aria-label={t("Continue watching")}
      inert={!open} onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && closing && !open) { setShown(false); setClosing(false); }
      }}>
      <header className="core-cw-head"><h2>{t("Continue watching")}</h2><span>{items.some((card) => card.kind === "youtube") ? t("From Stremio and YouTube") : t("From Stremio")}</span></header>
      <div className="core-cw-row"><div className="core-cw-track" style={{ translate: `${-Math.max(0, index - 3) * 20.375}rem 0` }}>{cards}</div></div>
    </section>}
    <OptionsSheet open={sheet} context={current?.meta.name ?? currentVideo?.title ?? t("Continue watching")} onClose={() => setSheet(false)} sections={[{ rows: [
      ...(current ? [{ id: "watch", label: t("Watch"), sub: t("Opens it in Streaming, where you left off"), icon: SHEET_ICONS.play, run: () => openTitle(current) }] : []),
      ...(currentVideo ? [{ id: "watch-yt", label: t("Watch"), sub: t("In YouTube's own player, where you left off"), icon: SHEET_ICONS.play, run: () => openVideo(currentVideo) },
        { id: "youtube", label: t("Go to YouTube"), icon: SHEET_ICONS.library, chevron: true, run: () => { close(); useStore.setState({ view: "youtube", detailsId: null }); } }] : []),
      { id: "streaming", label: t("Go to Streaming"), icon: SHEET_ICONS.library, chevron: true, run: () => { close(); useStore.setState({ view: "streaming", detailsId: null }); } },
      ...(simklPage ? [{ id: "simkl", label: t("See it on Simkl"), sub: t("Its page at Simkl, where your Nuvio place came from"), icon: SHEET_ICONS.external,
        run: () => { close(); void api.openUrl(simklPage).catch(() => undefined); } }] : []),
      { id: "hide", label: t("Hide this row on Home"), sub: t("Home info in Settings brings it back"), icon: SHEET_ICONS.eye,
        run: () => { close(); void setEternal({ homeContinue: false }); } },
    ] }]} />
  </>;
}
