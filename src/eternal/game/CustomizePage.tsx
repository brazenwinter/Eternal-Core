// Core 2.2.0 (the 2.1.0 tour, board T21Customize: "Customization needs a per game page to edit the 3 categories"):
// one page per game with its Artwork, Game theme and Launch curtain side by side, opened from the game's Options.
// Every row shows what's set now and A moves it to the next choice, as on the widgets; only an image (and choosing a
// track or the curtain's layout) opens a page, Aster's own: the Artwork picker, the Game theme page, the curtain editor,
// and B there comes back here. B goes back to the game.
// Core 2.3.0 (2.2.0 tour, board T22Customize, causes-shell §4): the page scrolls (its own scroll box, the focused tile kept
// in view, the right stick scrolls it), the Launch curtain's four tiles move every way (two to a line, as drawn), and its
// preview is 16:9 with a lighter shade, so the whole curtain shows. Controls follow the 22 Dec rules: X opens the tile's
// Options (Preview the track, Back to default), Y is search and hold Y Jarvis (left to the shell). Settings › Customization stays exactly as it was (the owner: "Customization in settings should stay as is, just
// need the per game page.").
// Core 2.4.0 (2.3.0 tour, "Pages you left blank"): one live preview across the top (the tile, the Home hero, the launch
// curtain and the theme music, the one you're changing lit), X's Options gain Apply to the whole series and Back to
// default for the whole page, and the last change can be undone (Undo, first in X's Options). A picture copied from this
// PC can't come back once replaced (Core sets it aside in its media bin), so undo skips it and says so.
// Core 2.5.0 (2.4.0 tour, "order for doesn't make sense … Game theme preview doesn't play anything"): one order everywhere,
// Artwork (the tile and Home), Launch curtain, Theme music, and each column carries its own preview at its top, so the two
// can't drift apart again. The preview restarted on every redraw (its stop and failure callbacks were new each time and
// sat in GameThemePreview's effect); they're stable now. Resting on a Theme music tile for 0.6 s (Home's own dwell) plays a
// few seconds of the track, which stops when you leave; X › Preview the track still plays it on demand. The log says
// "[core:customize] theme preview playing …" or why it didn't.
// 3.0.0 (2.5.0 tour, review L4 "feels like text is repeated", board Tour25Small (c)): no caption over the Launch curtain and
// Theme music previews (their headings sit right under them), the on/off tiles read Shown and Plays, the music preview
// drops the volume and start the tiles already show, and one help line stays (under the tiles).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "../../api";
import { ArtPicker } from "../../components/ArtPicker";
import { GameMediaSettings } from "../../components/GameMediaSettings";
import { GameThemePreview, HOME_THEME_DWELL_MS } from "../../components/GameTheme";
import { GameWorkspace } from "../../components/GameWorkspace";
import { useHints, type Hint } from "../../components/Hints";
import { Img } from "../../components/Img";
import { persistGameMedia, type CurtainSettings, type GameTrack } from "../../gameMedia";
import { patchAster } from "../../aster";
import { useGameSeries } from "../../gameSeries";
import { cleanTitle } from "../../sagaOrder";
import { errorText, t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { useScrollFocus } from "../../hooks";
import { publishGameArtwork, toast, useStore } from "../../store";
import type { ArtKind, Game } from "../../types";
import { coreArtworkDraft } from "./options";
import { artUndoable, customizeLayout, cycleValue, defaultEntry, differsFromDefault, gridMove, seriesCopy, seriesMates, withEntries, type MediaEntry } from "./customizeRules";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { stickScroll } from "../ui/stickScroll";
import { useMeanings } from "../controls/useMeanings";
import "./customize.css";

type Sub = { kind: "art"; slot: ArtKind } | { kind: "theme" } | { kind: "curtain" } | null;
type Row = { id: string; column: 0 | 1 | 2; label: string; value: string; icon?: ReactNode; detail?: string; changed?: boolean;
  art?: { slot: ArtKind; srcs: string[] }; press: () => void; reset?: () => void; preview?: boolean };

const ICON = (d: string) => <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
const NOTE = ICON("M9 18V6l11-3v12M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm11-3a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z");
const VOLUME = ICON("M4 9v6h4l5 4V5L8 9H4Zm12.5-.5a5 5 0 0 1 0 7");
const CLOCK = ICON("M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z");
const CURTAIN = ICON("M4 6h16v12H4zM10 9l5 3-5 3Z");
const EYE = ICON("M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z");
const SLIDERS = ICON("M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4");

const VOLUMES = [20, 40, 50, 60, 80, 100];
const STARTS = [0, 5, 10, 20, 30];
const CLOSE_DELAYS = [500, 1000, 1700, 3000, 5000];
const seconds = (ms: number) => t("{n} s", { n: Number((ms / 1000).toFixed(1)) });
/** 2.5.0: resting on a Theme music tile plays this much of the track. */
const PREVIEW_MS = 8000;
/** The track's name for the log: its title or file name, never a web address's query. */
const trackName = (track: GameTrack) => (track.title || track.src.split(/[?#]/)[0].split(/[\\/]/).pop() || "a track").slice(0, 80);

/** The curtain choices tied to a game's own art; Apply to the whole series leaves the other games' own. */
const OWN_CURTAIN = ["background", "backgroundX", "backgroundY", "zoom", "logoX", "logoY"];

type Media = NonNullable<NonNullable<ReturnType<typeof useStore.getState>["settings"]>["aster"]>["gameMedia"];
/** These games' media as they are now (undefined: none), for an undo. */
function mediaSnapshot(ids: string[]): Record<string, MediaEntry | undefined> {
  const all = useStore.getState().settings?.aster?.gameMedia ?? {};
  return Object.fromEntries(ids.map((id) => [id, all[id] as MediaEntry | undefined]));
}
/** Puts a snapshot back over today's media, in one save. */
function restoreMedia(snapshot: Record<string, MediaEntry | undefined>) {
  if (!Object.keys(snapshot).length) return Promise.resolve();
  const all = (useStore.getState().settings?.aster?.gameMedia ?? {}) as NonNullable<Media>;
  return patchAster({ gameMedia: withEntries(all, snapshot as Record<string, NonNullable<Media>[string] | undefined>) });
}

function useArtPicks(game: Game) {
  const [picked, setPicked] = useState<Partial<Record<ArtKind, string | null>>>({});
  const version = useStore((state) => state.games.find((entry) => entry.id === game.id)?.art);
  useEffect(() => {
    let live = true;
    for (const slot of ["cover", "hero", "logo"] as ArtKind[]) {
      void api.artChoices(game.id, slot, true).then((choices) => { if (live) setPicked((before) => ({ ...before, [slot]: choices.picked })); }, () => {});
    }
    return () => { live = false; };
  }, [game.id, version]);
  return picked;
}

export function CustomizePage({ game, onClose }: { game: Game; onClose: () => void }) {
  const live = useStore((state) => state.games.find((entry) => entry.id === game.id)) ?? game;
  const media = useStore((state) => state.settings?.aster?.gameMedia?.[game.id]);
  const theme = media?.theme;
  const curtain = media?.curtain;
  const picks = useArtPicks(live);
  const [sub, setSub] = useState<Sub>(null);
  const [focus, setFocus] = useState(0);
  const [preview, setPreview] = useState(false);
  const emulated = !!live.emulationPlatform;
  const allGames = useStore((state) => state.games);

  // One undo: the last change, as a way to put it back.
  const [undo, setUndo] = useState<{ label: string; run: () => Promise<unknown> } | null>(null);
  const remember = useCallback((label: string, ids: string[], art?: Partial<Record<ArtKind, string | null>>) => {
    // Core 3.4.0 (code check N0398, N1256): a change made on this page is never taken for one made in the Artwork
    // picker, so its own undo (the whole page) isn't replaced by an art-only one as the pictures are read again.
    opened.current = null;
    const media = mediaSnapshot(ids);
    const gameId = live.id;
    setUndo({ label, run: async () => {
      await restoreMedia(media);
      for (const [slot, src] of Object.entries(art ?? {}) as [ArtKind, string | null][]) {
        const result = await api.setArt(gameId, slot, src);
        publishGameArtwork(slot, result);
      }
    } });
  }, [live.id]);

  const saveTheme = (patch: Partial<GameTrack>, label = t("the theme music")) => {
    if (!theme) return;
    remember(label, [live.id]);
    void persistGameMedia(live.id, { theme: { ...theme, ...patch } }).catch((error) => toast(errorText(error), "warn"));
  };
  const saveCurtain = (patch: Partial<CurtainSettings>, label = t("the launch curtain")) => {
    const before = useStore.getState().settings?.aster?.gameMedia?.[live.id]?.curtain;
    remember(label, [live.id]);
    void persistGameMedia(live.id, { curtain: { ...before, ...patch } }).catch((error) => toast(errorText(error), "warn"));
  };
  const resetArt = (slot: ArtKind) => {
    const before = picks[slot];
    if (!before) return;
    if (artUndoable(before)) remember(t("the art"), [], { [slot]: before });
    else { opened.current = null; setUndo(null); }
    void api.setArt(live.id, slot, null).then((result) => { publishGameArtwork(slot, result); toast(t("Back to the store's art"), "good"); },
      (error) => toast(errorText(error), "warn"));
  };

  // A change made on one of Aster's own pages (the Artwork picker, the Game theme page, the curtain editor) is caught
  // when you come back: the media by comparing it, the art once its new pick has been read.
  const opened = useRef<{ media: string; picks: Partial<Record<ArtKind, string | null>> } | null>(null);
  const openSub = (next: NonNullable<Sub>) => {
    opened.current = { media: JSON.stringify(useStore.getState().settings?.aster?.gameMedia?.[live.id] ?? null), picks: { ...picks } };
    snapshotBefore.current = mediaSnapshot([live.id]);
    setSub(next);
  };
  const snapshotBefore = useRef<Record<string, MediaEntry | undefined>>({});
  const closeSub = () => {
    const was = opened.current;
    if (was && JSON.stringify(useStore.getState().settings?.aster?.gameMedia?.[live.id] ?? null) !== was.media) {
      const media = snapshotBefore.current;
      setUndo({ label: sub?.kind === "theme" ? t("the theme music") : t("the launch curtain"), run: () => restoreMedia(media) });
    }
    if (sub?.kind !== "art") opened.current = null;
    setSub(null);
  };
  useEffect(() => {
    const was = opened.current;
    if (!was || sub) return;
    const changed = (["cover", "hero", "logo"] as ArtKind[]).filter((slot) => slot in picks && slot in was.picks && picks[slot] !== was.picks[slot]);
    if (!changed.length) return;
    opened.current = null;
    const back = Object.fromEntries(changed.filter((slot) => artUndoable(was.picks[slot])).map((slot) => [slot, was.picks[slot] ?? null]));
    if (Object.keys(back).length) {
      const gameId = live.id;
      setUndo({ label: t("the art"), run: async () => {
        for (const [slot, src] of Object.entries(back) as [ArtKind, string | null][]) publishGameArtwork(slot, await api.setArt(gameId, slot, src));
      } });
    } else setUndo(null);
  }, [picks, sub, live.id]);

  // The series this game belongs to (the Library's IGDB lookup) and the other games in it.
  const series = useGameSeries(allGames);
  const mates = useMemo(() => {
    const collections = new Map<string, readonly string[] | undefined>();
    for (const game of allGames) if (game.kind !== "app" && !game.hidden) collections.set(game.id, series.get(cleanTitle(game.name))?.collections);
    collections.set(live.id, series.get(cleanTitle(live.name))?.collections);
    return seriesMates(live.id, collections);
  }, [allGames, series, live.id, live.name]);
  const applyToSeries = () => {
    if (!mates) return;
    const all = useStore.getState().settings?.aster?.gameMedia ?? {};
    const copy = seriesCopy(all[live.id] as MediaEntry | undefined);
    if (!copy.theme && !copy.curtain) { toast(t("Nothing here to share yet"), "info"); return; }
    remember(t("{series} for the series", { series: mates.name }), mates.ids);
    const entries: Record<string, (typeof all)[string]> = {};
    for (const id of mates.ids) {
      const mine = all[id];
      const own = Object.fromEntries(Object.entries(mine?.curtain ?? {}).filter(([key]) => OWN_CURTAIN.includes(key)));
      // Core 3.4.0 (code check N1257): this game's downloaded curtain sound isn't shared, so each mate keeps its own.
      const keptTrack = (all[live.id]?.curtain as { track?: { downloaded?: boolean } } | undefined)?.track?.downloaded && mine?.curtain?.track
        ? { track: mine.curtain.track } : {};
      entries[id] = { ...mine, ...(copy.theme ? { theme: copy.theme as GameTrack } : {}), ...(copy.curtain ? { curtain: { ...keptTrack, ...copy.curtain, ...own } as CurtainSettings } : {}) };
    }
    void patchAster({ gameMedia: withEntries(all, entries) }).then(
      () => toast(mates.ids.length === 1 ? t("Done for 1 more game in {series}", { series: mates.name }) : t("Done for {n} more games in {series}", { n: mates.ids.length, series: mates.name }), "good"),
      (error) => toast(errorText(error), "warn"));
  };
  const backToDefault = () => {
    const all = useStore.getState().settings?.aster?.gameMedia ?? {};
    const art = Object.fromEntries((["cover", "hero", "logo"] as ArtKind[]).filter((slot) => picks[slot] && artUndoable(picks[slot])).map((slot) => [slot, picks[slot] ?? null]));
    remember(t("the whole page"), [live.id], art);
    const fresh = defaultEntry(all[live.id] as MediaEntry | undefined);
    void patchAster({ gameMedia: withEntries(all, { [live.id]: fresh.theme ? fresh as (typeof all)[string] : undefined }) }).catch((error) => toast(errorText(error), "warn"));
    for (const slot of ["cover", "hero", "logo"] as ArtKind[]) {
      if (!picks[slot]) continue;
      void api.setArt(live.id, slot, null).then((result) => publishGameArtwork(slot, result), (error) => toast(errorText(error), "warn"));
    }
    toast(t("Everything is back as it came"), "good");
  };
  const runUndo = () => {
    const step = undo;
    if (!step) return;
    opened.current = null;
    setUndo(null);
    void step.run().then(() => toast(t("Undone: {what}", { what: step.label }), "good"), (error) => toast(errorText(error), "warn"));
  };

  const rows = useMemo<Row[]>(() => {
    const art = (slot: ArtKind, label: string, detail: string, srcs: string[]): Row => {
      const changed = !!picks[slot];
      return { id: `art-${slot}`, column: 0, label, value: changed ? t("Your pick") : emulated ? t("Found by Core") : t("The store's"), detail, changed,
        art: { slot, srcs }, press: () => openSub({ kind: "art", slot }), reset: changed ? () => resetArt(slot) : undefined };
    };
    const out: Row[] = [
      art("cover", t("Cover"), t("On the shelves and in the library"), [...live.art.cover, ...(live.art.squareCover ?? [])]),
      art("hero", t("Background"), t("Behind the game's page"), live.art.hero),
      art("logo", t("Logo"), t("Over the page and the curtain"), live.art.logo),
    ];
    // Game theme: a value per row while there's a track; choosing one opens the Game theme page.
    const track = theme ? theme.title || theme.src.split(/[\\/]/).pop() || t("A track") : t("None");
    if (theme) {
      const volume = theme.volume ?? 50;
      const start = theme.start ?? 0;
      out.push(
        { id: "theme-on", column: 2, label: t("Plays"), /* 3.0.0 (review L4): the heading already says Theme music */ icon: NOTE, value: theme.enabled === false ? t("Off") : t("On"), changed: theme.enabled === false,
          press: () => saveTheme({ enabled: theme.enabled === false }), reset: theme.enabled === false ? () => saveTheme({ enabled: true }) : undefined, preview: true },
        { id: "theme-track", column: 2, label: t("Track"), icon: NOTE, value: track, press: () => openSub({ kind: "theme" }), preview: true },
        { id: "theme-volume", column: 2, label: t("Volume"), icon: VOLUME, value: `${volume}%`, changed: volume !== 50,
          press: () => saveTheme({ volume: cycleValue(VOLUMES, volume) }), reset: volume !== 50 ? () => saveTheme({ volume: 50 }) : undefined, preview: true },
        { id: "theme-start", column: 2, label: t("Starts at"), icon: CLOCK, value: start ? t("{n} s in", { n: start }) : t("The beginning"), changed: !!start,
          press: () => saveTheme({ start: cycleValue(STARTS, start) }), reset: start ? () => saveTheme({ start: 0 }) : undefined, preview: true },
      );
    } else {
      out.push({ id: "theme-track", column: 2, label: t("Track"), icon: NOTE, value: track, detail: t("Pick one on this PC or find it on YouTube"),
        press: () => openSub({ kind: "theme" }) });
    }
    // Launch curtain.
    const shown = !curtain?.hidden;
    const logo = curtain?.showLogo !== false;
    const delay = curtain?.finishDelay ?? 1700;
    const sound = curtain?.track ? curtain.track.title || t("A sound") : t("None");
    out.push(
      { id: "curtain-on", column: 1, label: t("Shown"), /* 3.0.0 (review L4) */ icon: CURTAIN, value: shown ? t("On") : t("Off"), changed: !shown,
        press: () => saveCurtain({ hidden: shown }), reset: !shown ? () => saveCurtain({ hidden: false }) : undefined },
      { id: "curtain-logo", column: 1, label: t("Game logo"), icon: EYE, value: logo ? t("Shown") : t("Hidden"), changed: !logo,
        press: () => saveCurtain({ showLogo: !logo }), reset: !logo ? () => saveCurtain({ showLogo: true }) : undefined },
      { id: "curtain-delay", column: 1, label: t("Lifts after"), icon: CLOCK, value: seconds(delay), changed: delay !== 1700,
        press: () => saveCurtain({ finishDelay: cycleValue(CLOSE_DELAYS, delay) }), reset: delay !== 1700 ? () => saveCurtain({ finishDelay: undefined }) : undefined },
      { id: "curtain-more", column: 1, label: t("Background and sound"), icon: SLIDERS,
        value: [curtain?.background ? t("Your background") : t("The game's art"), sound !== t("None") ? sound : null].filter(Boolean).join(" · "),
        press: () => openSub({ kind: "curtain" }) },
    );
    return out;
  }, [live, picks, theme, curtain, emulated]); // eslint-disable-line react-hooks/exhaustive-deps

  const columns = [0, 1, 2].map((column) => rows.map((row, index) => ({ row, index })).filter(({ row }) => row.column === column));
  const at = Math.min(focus, rows.length - 1);
  const current = rows[at];
  const layout = customizeLayout(columns.map((list) => list.map(({ index }) => index)), !!theme);
  const [sheet, setSheet] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  const active = !sub && !sheet;
  useMeanings("screen", {
    back: () => onClose(),
    select: () => current?.press(),
    options: () => setSheet(true),
    scroll: (value, seconds) => stickScroll(scroller.current, value, seconds),
  }, Layer.modal - 1, active);
  useInput((action) => {
    switch (action) {
      case "up": case "down": case "left": case "right": {
        const next = gridMove(layout, at, action);
        return next === at ? "edge" : setFocus(next);
      }
      default: return false;
    }
  }, Layer.modal - 1, active);
  const hints: Hint[] = [["a", current?.art ? "Choose" : "Change"], ["x", "Options"], ["b", "Back to the game"]];
  useHints(hints, Layer.modal - 1, active);
  useScrollFocus(scroller, at, { enabled: active });
  const sheetRows: SheetRow[] = [];
  if (current) sheetRows.push({ id: "change", label: current.art ? t("Choose") : t("Change"), sub: `${current.label}: ${current.value}`, icon: SHEET_ICONS.sliders,
    chevron: !!current.art, run: () => current.press() });
  if (theme && current?.preview) sheetRows.unshift({ id: "preview", label: preview ? t("Stop the preview") : t("Preview the track"),
    sub: t("A few seconds of it, here"), icon: SHEET_ICONS.note, run: () => setPreview((on) => !on) });
  if (current?.reset) sheetRows.push({ id: "reset", label: t("Back to default"), sub: t("Puts this one back as it came"), icon: SHEET_ICONS.undo, run: () => current.reset?.() });
  // The whole page (2.4.0): undo first while there's something to undo, then the series and the page's default.
  const pageRows: SheetRow[] = [];
  if (undo) pageRows.push({ id: "undo", label: t("Undo"), sub: t("Puts back {what} as it was", { what: undo.label }), icon: SHEET_ICONS.undo, run: runUndo });
  if (mates) pageRows.push({ id: "series", label: t("Apply to the whole series"), icon: SHEET_ICONS.library,
    sub: mates.ids.length === 1 ? t("{series}: 1 more game gets this theme and curtain", { series: mates.name })
      : t("{series}: {n} more games get this theme and curtain", { series: mates.name, n: mates.ids.length }), run: applyToSeries });
  const ownPictures = (["cover", "hero", "logo"] as ArtKind[]).some((slot) => picks[slot] && !artUndoable(picks[slot]));
  if (differsFromDefault(media as MediaEntry | undefined, picks)) pageRows.push(ownPictures
    ? { id: "default", label: t("Back to default"), sub: t("The whole page. Your own pictures can't come back after this"), icon: SHEET_ICONS.refresh,
        run: () => { toast(t("Hold A to put the whole page back"), "info"); return "stay"; }, forGood: backToDefault, forGoodLabel: "put it all back" }
    : { id: "default", label: t("Back to default"), sub: t("The whole page, as it came"), icon: SHEET_ICONS.refresh, run: backToDefault });
  useEffect(() => { if (sub) setPreview(false); }, [sub]);
  // 2.5.0: resting on a Theme music tile plays a few seconds of the track; leaving it stops it.
  const onThemeTile = !!theme && !!current?.preview && theme.enabled !== false;
  useEffect(() => {
    if (!onThemeTile || !active) { setPreview(false); return; }
    const timer = window.setTimeout(() => setPreview(true), HOME_THEME_DWELL_MS);
    return () => window.clearTimeout(timer);
  }, [onThemeTile, active]);
  useEffect(() => {
    if (!preview) return;
    const timer = window.setTimeout(() => setPreview(false), PREVIEW_MS);
    // The log's proof: the first sound that starts while the preview is asked for.
    let said = false;
    const playing = (event: Event) => {
      if (said || !(event.target instanceof HTMLAudioElement) || !theme) return;
      said = true;
      api.log("info", `[core:customize] theme preview playing ${trackName(theme)}`);
    };
    document.addEventListener("playing", playing, true);
    return () => { window.clearTimeout(timer); document.removeEventListener("playing", playing, true); };
  }, [preview]); // eslint-disable-line react-hooks/exhaustive-deps
  // Stable, so the preview's effect (GameThemePreview) doesn't stop and claim again on every redraw.
  const stopPreview = useCallback(() => setPreview(false), []);
  const previewFailed = useCallback(() => {
    setPreview(false);
    api.log("warn", "[core:customize] theme preview failed: the track wouldn't load or another sound holds the preview");
    toast(t("Could not play this track"), "warn");
  }, []);

  if (sub?.kind === "art") return <ArtPicker game={live} onClose={closeSub} initialKind={sub.slot}
    draft={sub.slot === "cover" ? coreArtworkDraft(live) : undefined} />;
  if (sub?.kind === "theme") return <GameMediaSettings key="theme" game={live} category="theme" onClose={closeSub} />;
  if (sub?.kind === "curtain") return <GameMediaSettings key="curtain" game={live} category="curtain" onClose={closeSub} />;

  const changedIn = (column: number) => rows.filter((row) => row.column === column && row.changed).length;
  const status = (column: number) => { const n = changedIn(column); return n ? (n === 1 ? t("1 changed") : t("{n} changed", { n })) : t("Default"); };

  const tile = (row: Row, index: number) => {
    const focused = index === at;
    const click = () => (focused ? row.press() : setFocus(index));
    if (row.art) {
      const shape = row.art.slot === "cover" ? "is-cover" : row.art.slot === "logo" ? "is-logo" : "is-wide";
      return <div key={row.id} className={`core-cz-art${focused ? " is-focused" : ""}`} role="button" data-ui-click="" onClick={click} aria-label={`${row.label}: ${row.value}`}>
        <span className={`core-cz-thumb ${shape}`}><Img srcs={row.art.srcs} className="core-cz-thumb-img" lazy /></span>
        <span className="core-cz-art-text">
          <span className="core-cz-l">{row.label}</span>
          <span className="core-cz-v">{row.value}</span>
          {row.detail && <span className="core-cz-s">{row.detail}</span>}
        </span>
        <span className={`core-cz-tag${row.changed ? " is-changed" : ""}`}>{row.changed ? t("Changed") : t("Default")}</span>
        {focused && <span className="core-cz-line" aria-hidden="true" />}
      </div>;
    }
    return <div key={row.id} className={`core-cz-tile${focused ? " is-focused" : ""}`} role="button" data-ui-click="" onClick={click} aria-label={`${row.label}: ${row.value}`}>
      <span className="core-cz-l">{row.icon}{row.label}</span>
      <span className="core-cz-v">{row.value}</span>
      {row.detail && <span className="core-cz-s">{row.detail}</span>}
      {focused && <span className="core-cz-line" aria-hidden="true" />}
    </div>;
  };

  return <GameWorkspace game={live} title={t("Customization")} className="core-cz-workspace">
    <div className="core-cz-scroll" ref={scroller}>
    <p className="core-cz-intro">{t("Everything you can change for this game, on one page. Each value changes when you press it.")}
      {undo && <span className="core-cz-undo">{t("Options › Undo puts back {what}", { what: undo.label })}</span>}</p>
    <div className="core-cz">
      <section className="core-cz-col">
        <CustomizePreview part="art" game={live} focused={current?.id ?? ""} theme={theme} curtain={curtain} playing={preview} />
        <h2 className="core-cz-head">{t("Artwork")}<span>{status(0)}</span></h2>
        <div className="core-cz-list">{columns[0].map(({ row, index }) => tile(row, index))}</div>
      </section>
      <section className="core-cz-col">
        <CustomizePreview part="curtain" game={live} focused={current?.id ?? ""} theme={theme} curtain={curtain} playing={preview} />
        <h2 className="core-cz-head">{t("Launch curtain")}<span>{status(1)}</span></h2>
        <div className="core-cz-grid">{columns[1].map(({ row, index }) => tile(row, index))}</div>
      </section>
      <section className="core-cz-col">
        <CustomizePreview part="music" game={live} focused={current?.id ?? ""} theme={theme} curtain={curtain} playing={preview} />
        <h2 className="core-cz-head">{t("Theme music")}<span>{theme ? status(2) : t("None yet")}</span></h2>
        <div className={`core-cz-grid${theme ? "" : " is-one"}`}>{columns[2].map(({ row, index }) => tile(row, index))}</div>
        <div className="core-cz-note">{NOTE}<span>{t("Plays on the game's page, quietly under the trailers")}</span></div>
        {theme && <p className="core-cz-quiet">{t("Rest on a tile here and a few seconds of the track play.")}</p>}
      </section>
    </div>
    </div>
    <OptionsSheet open={sheet} context={current ? `${live.name} · ${current.label}` : live.name}
      sections={pageRows.length ? [{ rows: sheetRows }, { title: t("This page"), rows: pageRows }] : [{ rows: sheetRows }]}
      onClose={() => setSheet(false)} />
    {preview && theme && <GameThemePreview track={theme} active={active} onStop={stopPreview} onFailure={previewFailed} />}
  </GameWorkspace>;
}

/** Which frame of the preview the focused tile changes. */
function frameOf(id: string): "tile" | "hero" | "curtain" | "music" | "" {
  if (id === "art-cover") return "tile";
  if (id === "art-hero" || id === "art-logo") return "hero";
  if (id.startsWith("theme-")) return "music";
  if (id.startsWith("curtain-")) return "curtain";
  return "";
}

/** Core 2.4.0: the result as it will look: the library tile, the Home hero, the launch curtain (16:9) and the theme music.
 *  It follows every change at once; the frame the focused tile changes is lit. 2.5.0: each column draws its own part at
 *  its top (`part`), in the columns' order. */
function CustomizePreview({ part, game, focused, theme, curtain, playing }: {
  part: "art" | "curtain" | "music"; game: Game; focused: string; theme?: GameTrack; curtain?: CurtainSettings; playing: boolean;
}) {
  const lit = frameOf(focused);
  const frame = (name: string) => `core-cz-frame is-${name}${lit === name ? " is-lit" : ""}`;
  const curtainArt = [curtain?.background, game.art.launchBackground, ...game.art.hero].filter((src): src is string => !!src);
  const logo = game.art.logo.length > 0;
  const track = theme ? theme.title || theme.src.split(/[\\/]/).pop() || t("A track") : "";
  // 3.0.0 (review L4): the Volume and Starts at tiles under it say those already; the preview says only whether it's off.
  const music = !theme ? t("No theme music") : theme.enabled === false ? t("Off") : "";
  if (part === "art") return <div className="core-cz-strip is-art" aria-label={t("Preview")}>
    <figure className={frame("tile")}>
      <span className="core-cz-frame-box"><Img srcs={[...game.art.cover, ...(game.art.squareCover ?? [])]} className="core-cz-frame-img" lazy /></span>
      <figcaption>{t("Tile")}</figcaption>
    </figure>
    <figure className={frame("hero")}>
      <span className="core-cz-frame-box">
        <Img srcs={game.art.hero} className="core-cz-frame-img" lazy />
        <span className="core-cz-frame-shade" aria-hidden="true" />
        {logo ? <Img srcs={game.art.logo} className="core-cz-frame-logo" lazy /> : <b className="core-cz-frame-name">{game.name}</b>}
      </span>
      <figcaption>{t("Home")}</figcaption>
    </figure>
  </div>;
  if (part === "curtain") return <div className="core-cz-strip" aria-label={t("Preview")}>
    <figure className={`${frame("curtain")}${curtain?.hidden ? " is-off" : ""}`}>
      <span className="core-cz-frame-box">
        {curtainArt.length > 0 && <Img srcs={curtainArt} className="core-cz-frame-img is-dim" lazy />}
        {curtain?.showLogo !== false && logo && <Img srcs={game.art.logo} className="core-cz-frame-logo is-curtain" lazy />}
        <span className="core-cz-frame-line" aria-hidden="true"><b /></span>
        {curtain?.hidden && <span className="core-cz-frame-chip">{t("Off: the game starts on its own")}</span>}
      </span>
    </figure>
  </div>;
  return <div className="core-cz-strip" aria-label={t("Preview")}>
    <figure className={`${frame("music")}${playing ? " is-playing" : ""}`}>
      <span className="core-cz-frame-box core-cz-frame-music">
        <span className="core-cz-eq" aria-hidden="true"><i /><i /><i /></span>
        <b>{track || t("None yet")}</b>
        {music && <span>{music}</span>}
        {playing && <span className="core-cz-frame-hint">{t("Playing here")}</span>}{/* 3.0.0: one help line, under the tiles */}
      </span>
    </figure>
  </div>;
}
