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

const simklShell = (place: SimklPlace, imdb: string): WatchMeta => ({ id: imdb, type: place.kind, name: place.title, poster: cinemetaPoster(imdb) });

const useRow = create<{ open: boolean; index: number; list: ContinueEntry[]; known: Readonly<Record<string, WatchMeta>> }>(() => ({ open: false, index: 0, list: [], known: {} }));

/** Home's shelf (or the Holiday picks row), Down at its edge: opens Continue watching when there's anything in it. */
export function coreContinueDown(): boolean {
  if (!useRow.getState().list.length) return false;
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

export function HomeContinue({ active }: { active: boolean }) {
  const enabled = useEternal("homeContinue") !== false;
  const profile = useServiceLinks((state) => state.stremioProfile);
  const onHome = useStore((state) => state.view === "home" && !state.detailsId && !state.overlay);
  const { open: wanted, index: rawIndex, list, known } = useRow();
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
  const open = wanted && onHome && list.length > 0;
  const index = Math.min(rawIndex, Math.max(0, list.length - 1));
  const current = list[index];
  const close = () => { setSheet(false); useRow.setState({ open: false }); };
  // Simkl's rule: a title shown from Simkl's data links to its Simkl page.
  const simklPage = current ? simklPageOf(simklPlaces, current.meta.id) : null;

  const live = active && open && !sheet;
  useMeanings("screen", {
    select: () => { if (current) openTitle(current); },
    back: close,
    options: () => setSheet(true),
  }, Layer.view + 2, live);
  useInput((action) => {
    switch (action) {
      case "left": return index > 0 ? useRow.setState({ index: index - 1 }) : "edge";
      case "right": return index < list.length - 1 ? useRow.setState({ index: index + 1 }) : "edge";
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
    const lift = stageLift({ rowHeight: row.offsetHeight, rowBottom, shelfBottom });
    root.style.setProperty("--core-cw-lift", `${lift}px`);
    root.classList.add("core-cw-up");
    api.log("info", `[core:home] continue watching up: Home's stage lifted ${lift} px (row ${row.offsetHeight} px from ${Math.round(rowBottom)} px, shelf ended ${Math.round(shelfBottom)} px up)`);
  }, [open, list.length]);
  useEffect(() => () => document.documentElement.classList.remove("core-cw-up"), []);
  const cards = useMemo(() => list.map((entry, position) => {
    const series = entry.meta.type === "series";
    return <button key={`${entry.meta.type}:${entry.meta.id}`} type="button" className={`core-cw-card${position === index ? " is-focused" : ""}`}
      onClick={() => openTitle(entry)} onMouseEnter={() => useRow.setState({ index: position })}>
      <span className="core-cw-art">
        <TileArt entry={entry} known={known[`${entry.meta.type}:${entry.meta.id}`]} />
        <span className="core-cw-progress" aria-hidden="true"><b style={{ width: `${Math.round(progressOf(entry) * 100)}%` }} /></span>
        <EpisodesLeft meta={entry.meta} />{/* Core 3.4.0: drawing 29 */}
      </span>
      <span className="core-cw-name">{entry.meta.name}</span>
      <span className="core-cw-sub">{series && entry.title && entry.title !== entry.meta.name ? `${entry.title} · ${left(entry)}` : left(entry)}</span>
    </button>;
  }), [list, index, known]);
  if (!enabled || !onHome || !list.length) return null;
  return <>
    {!visible && <div className="core-cw-peek" aria-hidden="true">{t("Continue watching")}<span className="core-cw-peek-arrow">▾</span></div>}
    {visible && <section ref={rowRef} className={`core-cw${closing && !open ? " is-closing" : ""}`} data-reduced={reduced || undefined} aria-label={t("Continue watching")}
      inert={!open} onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && closing && !open) { setShown(false); setClosing(false); }
      }}>
      <header className="core-cw-head"><h2>{t("Continue watching")}</h2><span>{t("From Stremio")}</span></header>
      <div className="core-cw-row"><div className="core-cw-track" style={{ translate: `${-Math.max(0, index - 3) * 20.375}rem 0` }}>{cards}</div></div>
    </section>}
    <OptionsSheet open={sheet} context={current?.meta.name ?? t("Continue watching")} onClose={() => setSheet(false)} sections={[{ rows: [
      ...(current ? [{ id: "watch", label: t("Watch"), sub: t("Opens it in Streaming, where you left off"), icon: SHEET_ICONS.play, run: () => openTitle(current) }] : []),
      { id: "streaming", label: t("Go to Streaming"), icon: SHEET_ICONS.library, chevron: true, run: () => { close(); useStore.setState({ view: "streaming", detailsId: null }); } },
      ...(simklPage ? [{ id: "simkl", label: t("See it on Simkl"), sub: t("Its page at Simkl, where your Nuvio place came from"), icon: SHEET_ICONS.external,
        run: () => { close(); void api.openUrl(simklPage).catch(() => undefined); } }] : []),
      { id: "hide", label: t("Hide this row on Home"), sub: t("Home info in Settings brings it back"), icon: SHEET_ICONS.eye,
        run: () => { close(); void setEternal({ homeContinue: false }); } },
    ] }]} />
  </>;
}
