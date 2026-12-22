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
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "../../api";
import { ArtPicker } from "../../components/ArtPicker";
import { GameMediaSettings } from "../../components/GameMediaSettings";
import { GameThemePreview } from "../../components/GameTheme";
import { GameWorkspace } from "../../components/GameWorkspace";
import { useHints, type Hint } from "../../components/Hints";
import { Img } from "../../components/Img";
import { persistGameMedia, type CurtainSettings, type GameTrack } from "../../gameMedia";
import { errorText, t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { useScrollFocus } from "../../hooks";
import { publishGameArtwork, toast, useStore } from "../../store";
import type { ArtKind, Game } from "../../types";
import { coreArtworkDraft } from "./options";
import { customizeLayout, cycleValue, gridMove } from "./customizeRules";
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
const IMAGE = ICON("M3 5h18v14H3zM7 15l3-3 3 3 3-5 5 6M8 9h.01");
const SLIDERS = ICON("M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4");

const VOLUMES = [20, 40, 50, 60, 80, 100];
const STARTS = [0, 5, 10, 20, 30];
const CLOSE_DELAYS = [500, 1000, 1700, 3000, 5000];
const seconds = (ms: number) => t("{n} s", { n: Number((ms / 1000).toFixed(1)) });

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

  const saveTheme = (patch: Partial<GameTrack>) => {
    if (!theme) return;
    void persistGameMedia(live.id, { theme: { ...theme, ...patch } }).catch((error) => toast(errorText(error), "warn"));
  };
  const saveCurtain = (patch: Partial<CurtainSettings>) => {
    const before = useStore.getState().settings?.aster?.gameMedia?.[live.id]?.curtain;
    void persistGameMedia(live.id, { curtain: { ...before, ...patch } }).catch((error) => toast(errorText(error), "warn"));
  };
  const resetArt = (slot: ArtKind) => {
    if (!picks[slot]) return;
    void api.setArt(live.id, slot, null).then((result) => { publishGameArtwork(slot, result); toast(t("Back to the store's art"), "good"); },
      (error) => toast(errorText(error), "warn"));
  };

  const rows = useMemo<Row[]>(() => {
    const art = (slot: ArtKind, label: string, detail: string, srcs: string[]): Row => {
      const changed = !!picks[slot];
      return { id: `art-${slot}`, column: 0, label, value: changed ? t("Your pick") : emulated ? t("Found by Core") : t("The store's"), detail, changed,
        art: { slot, srcs }, press: () => setSub({ kind: "art", slot }), reset: changed ? () => resetArt(slot) : undefined };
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
        { id: "theme-on", column: 1, label: t("Theme music"), icon: NOTE, value: theme.enabled === false ? t("Off") : t("On"), changed: theme.enabled === false,
          press: () => saveTheme({ enabled: theme.enabled === false }), reset: theme.enabled === false ? () => saveTheme({ enabled: true }) : undefined, preview: true },
        { id: "theme-track", column: 1, label: t("Track"), icon: NOTE, value: track, press: () => setSub({ kind: "theme" }), preview: true },
        { id: "theme-volume", column: 1, label: t("Volume"), icon: VOLUME, value: `${volume}%`, changed: volume !== 50,
          press: () => saveTheme({ volume: cycleValue(VOLUMES, volume) }), reset: volume !== 50 ? () => saveTheme({ volume: 50 }) : undefined, preview: true },
        { id: "theme-start", column: 1, label: t("Starts at"), icon: CLOCK, value: start ? t("{n} s in", { n: start }) : t("The beginning"), changed: !!start,
          press: () => saveTheme({ start: cycleValue(STARTS, start) }), reset: start ? () => saveTheme({ start: 0 }) : undefined, preview: true },
      );
    } else {
      out.push({ id: "theme-track", column: 1, label: t("Track"), icon: NOTE, value: track, detail: t("Pick one on this PC or find it on YouTube"),
        press: () => setSub({ kind: "theme" }) });
    }
    // Launch curtain.
    const shown = !curtain?.hidden;
    const logo = curtain?.showLogo !== false;
    const delay = curtain?.finishDelay ?? 1700;
    const sound = curtain?.track ? curtain.track.title || t("A sound") : t("None");
    out.push(
      { id: "curtain-on", column: 2, label: t("Launch curtain"), icon: CURTAIN, value: shown ? t("On") : t("Off"), changed: !shown,
        press: () => saveCurtain({ hidden: shown }), reset: !shown ? () => saveCurtain({ hidden: false }) : undefined },
      { id: "curtain-logo", column: 2, label: t("Game logo"), icon: EYE, value: logo ? t("Shown") : t("Hidden"), changed: !logo,
        press: () => saveCurtain({ showLogo: !logo }), reset: !logo ? () => saveCurtain({ showLogo: true }) : undefined },
      { id: "curtain-delay", column: 2, label: t("Lifts after"), icon: CLOCK, value: seconds(delay), changed: delay !== 1700,
        press: () => saveCurtain({ finishDelay: cycleValue(CLOSE_DELAYS, delay) }), reset: delay !== 1700 ? () => saveCurtain({ finishDelay: undefined }) : undefined },
      { id: "curtain-more", column: 2, label: t("Background and sound"), icon: SLIDERS,
        value: [curtain?.background ? t("Your background") : t("The game's art"), sound !== t("None") ? sound : null].filter(Boolean).join(" · "),
        press: () => setSub({ kind: "curtain" }) },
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
  useEffect(() => { if (sub) setPreview(false); }, [sub]);

  if (sub?.kind === "art") return <ArtPicker game={live} onClose={() => setSub(null)} initialKind={sub.slot}
    draft={sub.slot === "cover" ? coreArtworkDraft(live) : undefined} />;
  if (sub?.kind === "theme") return <GameMediaSettings key="theme" game={live} category="theme" onClose={() => setSub(null)} />;
  if (sub?.kind === "curtain") return <GameMediaSettings key="curtain" game={live} category="curtain" onClose={() => setSub(null)} />;

  const changedIn = (column: number) => rows.filter((row) => row.column === column && row.changed).length;
  const status = (column: number) => { const n = changedIn(column); return n ? (n === 1 ? t("1 changed") : t("{n} changed", { n })) : t("Default"); };
  const curtainArt = [curtain?.background, live.art.launchBackground, ...live.art.hero].filter((src): src is string => !!src);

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
    <p className="core-cz-intro">{t("Everything you can change for this game, on one page. Each value changes when you press it.")}</p>
    <div className="core-cz">
      <section className="core-cz-col">
        <h2 className="core-cz-head">{t("Artwork")}<span>{status(0)}</span></h2>
        <div className="core-cz-list">{columns[0].map(({ row, index }) => tile(row, index))}</div>
      </section>
      <section className="core-cz-col">
        <h2 className="core-cz-head">{t("Game theme")}<span>{theme ? status(1) : t("None yet")}</span></h2>
        <div className={`core-cz-grid${theme ? "" : " is-one"}`}>{columns[1].map(({ row, index }) => tile(row, index))}</div>
        <div className="core-cz-note">{IMAGE}<span>{t("Plays on the game's page, quietly under the trailers")}</span></div>
        {theme && <p className="core-cz-quiet">{t("Options on a theme tile plays a few seconds of the track here.")}</p>}
      </section>
      <section className="core-cz-col">
        <h2 className="core-cz-head">{t("Launch curtain")}<span>{status(2)}</span></h2>
        <div className="core-cz-grid">{columns[2].map(({ row, index }) => tile(row, index))}</div>
        <div className={`core-cz-preview${curtain?.hidden ? " is-off" : ""}`} aria-label={t("Preview")}>
          {curtainArt.length > 0 && <Img srcs={curtainArt} className="core-cz-preview-art" lazy />}
          <span className="core-cz-preview-shade" aria-hidden="true" />
          {curtain?.showLogo !== false && live.art.logo.length > 0 && <Img srcs={live.art.logo} className="core-cz-preview-logo" lazy />}
          <span className="core-cz-preview-line" aria-hidden="true"><b /></span>
          <span className="core-cz-preview-chip">{curtain?.hidden ? t("Off: the game starts on its own") : t("Preview · 16:9")}</span>
        </div>
      </section>
    </div>
    </div>
    <OptionsSheet open={sheet} context={current ? `${live.name} · ${current.label}` : live.name} sections={[{ rows: sheetRows }]}
      onClose={() => setSheet(false)} />
    {preview && theme && <GameThemePreview track={theme} active={active} onStop={() => setPreview(false)}
      onFailure={() => { setPreview(false); toast(t("Could not play this track"), "warn"); }} />}
  </GameWorkspace>;
}
