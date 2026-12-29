// Core 2.3.0 (2.2.0 tour: "Apps: needs to be expanded upon and retouched across the board", board T22Apps): the Apps tab
// in Core's look. Sections on L1/R1 (Recent, Pinned, Media, Music, Chat, Browsers, Tools, Store apps, each shown once it
// has an app) in a bar that moves like Orbit's; a hero like Home's (the section and place, the name or logo, Running in
// green, when it was last opened, Resume); one shelf of square tiles with Core's ring and short white line, a green line
// on a running app; and, under Recent, apps Core found on this PC that aren't added yet, A adds one. X opens the app's
// Options from the right (Resume, Close: A closes, hold A forces it, Pin, Artwork and launch options, Remove from Core
// last and red: it uninstalls nothing). Y searches the apps, hold Y is Jarvis. Start is the page's menu (Add an app).
// Tools takes the Steam tools that 2.3.0 leaves out of Quick Resume. Aster mode keeps Aster's page (views/Apps.tsx).
// Core 2.5.0 (2.4.0 tour: "Apps: still don't love it, feels cluttered", board T24Apps, signed off): black with the stars and
// no backdrop; the bar, one centred grid of two rows of 200 px tiles, and one line under it (the name, then Running or
// when it was last opened). Actions live in the hints only. "Found on this PC" moved into Start › Add an app, with one
// "N apps found" chip at the end of Recent's grid that opens it.
// Core 3.0.0 (2.5.0 tour L8, "it feels like every update it regressed in design", board Tour25Apps): back to the 2.0 to 2.2
// stage, the one that followed Aster. The focused app's own art is the backdrop (Background.tsx draws an app's real hero art;
// without one, only the stars), its logo or name at the bottom left with one line under it (Running in green, or when it was
// last opened), and one shelf of 184 px tiles under that, the focused one first and grown to 200 px (Aster's rail spring).
// Kept from 2.3 to 2.5: the sections on the top bar's ribbon (L1/R1), X Options, the actions only in the hints (Y Search is
// back), and "Found on this PC" as one dashed tile at the end of Recent.
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { spring, useRem } from "../../motion";
import { api } from "../../api";
import { AddApp } from "../../components/AddGame";
import { AppRemovalConfirmation } from "../../components/ActionConfirmation";
import { useHints, type Hint } from "../../components/Hints";
import { Img } from "../../components/Img";
import { TextPrompt } from "../../components/TextPrompt";
import { errorText, t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { closeRunning, launch, removeAppFromAster, setFocus, setSelected, toast, useStore } from "../../store";
import type { AppChoice, Game } from "../../types";
import { core } from "../coreApi";
import { hint } from "../controls/map";
import { useMeanings } from "../controls/useMeanings";
import { agoText } from "../resume/api";
import { setEternal, useEternal } from "../settings";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { isSteamUtility, isTool } from "../utilities";
import { APP_SECTIONS, appsIn, MOVABLE_SECTIONS, moveApp, placedIn, sectionOf, shelfSlot, shelfStep, shownSections, togglePin, type AppSection } from "./appsRules";
import { SectionRibbon } from "../../components/SectionRibbon";
import "./apps.css";

const SECTION_NAMES: Record<AppSection, string> = {
  recent: "Recent", pinned: "Pinned", media: "Media", music: "Music", chat: "Chat", browsers: "Browsers", tools: "Tools", store: "Store apps",
};
const icon = (d: ReactNode) => <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{typeof d === "string" ? <path d={d} /> : d}</svg>;
const SECTION_ICONS: Record<AppSection, ReactNode> = {
  recent: icon(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>),
  pinned: icon(<><path d="M12 22s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z" /><circle cx="12" cy="10" r="2.6" /></>),
  media: icon(<><rect x="3" y="5" width="18" height="13" rx="2.5" /><path d="m10 9 5 2.5-5 2.5z" /></>),
  music: icon("M9 18V6l11-3v12M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm11-3a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"),
  chat: icon("M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"),
  browsers: icon(<><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3Z" /></>),
  tools: icon("M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"),
  store: icon("M4 8h16l-1 12H5zM9 8V6a3 3 0 0 1 6 0v2"),
};
const PLUS = icon("M12 5v14M5 12h14");
const FOUND = icon(<><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M8 21h8M12 17v4" /></>);

type Tile = { kind: "app"; app: Game } | { kind: "add" } | { kind: "found" };
type AppFacts = Game & { tool: boolean };

/** Apps Core found on this PC that fit a section, for "Found on this PC" (Aster's own list, which leaves out added ones). */
function useFound(active: boolean) {
  const [found, setFound] = useState<AppChoice[] | null>(null);
  useEffect(() => {
    if (!active || found) return;
    let live = true;
    api.appChoices().then((choices) => {
      if (!live) return;
      const fits = choices.filter((choice) => choice.kind !== "site" && (choice.kind === "store" || sectionOf({ name: choice.name }) !== null));
      setFound(fits.slice(0, 12));
    }, () => { if (live) setFound([]); });
    return () => { live = false; };
  }, [active, found]);
  return [found ?? [], () => setFound(null)] as const;
}

export function CoreApps({ active }: { active: boolean }) {
  const games = useStore((state) => state.games);
  const running = useStore((state) => state.running);
  const closingIds = useStore((state) => state.closing);
  const pins = useEternal("appPins");
  const moved = useEternal("appSections");

  const [query, setQuery] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Game | null>(null);
  const [sheet, setSheet] = useState<"app" | "page" | "move" | null>(null);
  /** 3.0.0: after X › Move to section, the page follows the app to its new section once that section shows. */
  const [follow, setFollow] = useState<AppSection | null>(null);
  // 3.4.0 (N0299): the section is kept by its id. An index meant another section once Pinned came or went.
  const [sectionId, setSectionId] = useState<AppSection | null>(null);
  /** 3.4.0 (N0299): the app whose Options are open, so pinning (which can move the focus) never retargets the sheet. */
  const [sheetAppId, setSheetAppId] = useState<string | null>(null);
  const [places, setPlaces] = useState<Partial<Record<AppSection, string | null>>>({});
  const [found, reloadFound] = useFound(active);

  // Apps, and the Steam tools in the library (Lossless Scaling, Wallpaper Engine…), which live under Tools.
  const all = useMemo<AppFacts[]>(() => {
    const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase();
    const words = query ? fold(query).split(/\s+/).filter(Boolean) : [];
    return games
      .filter((game) => !game.hidden && (game.kind === "app" || (isSteamUtility(game) && game.installed)))
      .map((game) => ({ ...game, tool: game.kind !== "app" || isTool(game) }))
      .filter((game) => words.every((word) => fold(`${game.name} ${game.site ?? ""}`).includes(word)));
  }, [games, query]);
  const lists = useMemo(() => Object.fromEntries(APP_SECTIONS.map((section) => [section, appsIn(section, all, pins, moved)])) as Record<AppSection, AppFacts[]>, [all, pins, moved]);
  const sections = shownSections(Object.fromEntries(APP_SECTIONS.map((section) => [section, lists[section].length])));
  const section = sectionId && sections.includes(sectionId) ? sectionId : sections[0];
  // 2.5.0: the section's apps, then, in Recent, one "N apps found" chip (Start › Add an app); "add" only when it's empty.
  const showFound = section === "recent" && query === null && found.length > 0;
  const tiles: Tile[] = useMemo(() => {
    const apps = lists[section].map((app) => ({ kind: "app" as const, app }));
    if (showFound) return [...apps, { kind: "found" as const }];
    return apps.length || query !== null ? apps : [{ kind: "add" as const }];
  }, [lists, section, query, showFound]);

  const placeId = places[section];
  const at = Math.max(0, placeId === null ? tiles.length - 1 : tiles.findIndex((tile) => tile.kind === "app" && tile.app.id === placeId));
  const tile: Tile | undefined = tiles[at];
  const focusedApp = tile?.kind === "app" ? tile.app : undefined;
  const focusRunning = !!focusedApp && running.some((entry) => entry.id === focusedApp.id);
  const focusClosing = !!focusedApp && closingIds.includes(focusedApp.id);
  const sheetApp = sheetAppId && (sheet === "app" || sheet === "move") ? all.find((entry) => entry.id === sheetAppId) : undefined;
  const app = sheetApp ?? (sheet === "app" || sheet === "move" ? undefined : focusedApp);
  const isRunning = !!app && running.some((entry) => entry.id === app.id);
  const closing = !!app && closingIds.includes(app.id);
  // The app went away while its Options were open (removed, hidden): close the sheet so the page takes the controller back.
  useEffect(() => {
    if ((sheet === "app" || sheet === "move") && !sheetApp) setSheet(null);
  }, [sheet, sheetApp]);
  // 3.4.0 (N0301): a search lands on the first section with results (a tool searched from Recent is under Tools).
  useEffect(() => {
    if (query === null || lists[section].length) return;
    const withResults = sections.find((entry) => lists[entry].length);
    if (withResults) setSectionId(withResults);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  useEffect(() => {
    if (!active) return;
    setSelected(focusedApp?.id ?? null);
    if (focusedApp) setFocus(focusedApp);
  }, [active, focusedApp]);
  useEffect(() => api.on("app-focus-returned", (id) => {
    if (typeof id !== "string") return;
    const index = sections.indexOf("recent");
    if (index >= 0 && lists.recent.some((entry) => entry.id === id)) { setSectionId("recent"); setPlaces((p) => ({ ...p, recent: id })); }
  }), [sections, lists]);

  useEffect(() => {
    if (!follow) return;
    if (sections.includes(follow)) setSectionId(follow);
    setFollow(null);
  }, [follow, sections]);

  const placeAt = (index: number) => {
    const next = tiles[index];
    setPlaces((before) => ({ ...before, [section]: next?.kind === "app" ? next.app.id : null }));
  };
  const move = (way: "up" | "down" | "left" | "right") => {
    const next = shelfStep(at, tiles.length, way);
    return next === "edge" ? "edge" as const : placeAt(next);
  };
  const switchSection = (side: number) => {
    const next = sections.indexOf(section) + side;
    if (next < 0 || next >= sections.length) return "edge" as const;
    setSectionId(sections[next]);
  };

  const open = () => {
    if (!tile) return;
    if (tile.kind === "add" || tile.kind === "found") return setAdding(true);
    launch(tile.app);
    return "silent" as const;
  };
  const forceClose = (target: Game) => {
    void core("app_force_close", { id: target.id }).catch((error) => toast(errorText(error), "warn"));
  };

  const busy = adding || searching || !!removing || !!sheet;
  useMeanings("screen", {
    select: () => open(),
    options: () => (focusedApp ? (setSheetAppId(focusedApp.id), setSheet("app")) : tile ? setSheet("page") : "edge"),
    search: () => setSearching(true),
    tabs: (side) => switchSection(side),
    more: () => setSheet("page"),
    back: () => (query !== null ? setQuery(null) : false),
  }, Layer.view, active && !busy);
  useInput((action) => {
    switch (action) {
      case "left": case "right": case "up": case "down": return move(action);
      default: return false;
    }
  }, Layer.view, active && !busy);

  // 3.0.0 (Tour25Apps): L1 R1 Sections, A Resume or Open, X Options, Y Search (back after 2.5.0 dropped it), Start Add an app.
  const hints: Hint[] = [];
  if (sections.length > 1) hints.push([["lb", "rb"], "Sections"]);
  if (tile) hints.push(["a", tile.kind === "add" || tile.kind === "found" ? "Add an app" : focusRunning ? "Resume" : "Open"]);
  hints.push(
    ["x", "Options"],
    hint("search", "Search"),
    hint("more", "Add an app"),
  );
  if (query !== null) hints.push(["b", "Show all apps"]);
  useHints(hints, Layer.view, active && !busy);

  // The app's Options, from the right (Tour25Apps): Resume, Close (hold A forces it), Pin to the front, Artwork, Move to section,
  // and Remove last, in red.
  const pinned = !!app && pins.includes(app.id);
  const appTool = !!app && (app.kind !== "app" || isTool(app));
  const place = app && !appTool ? placedIn(app, moved) : null;
  const appRows: SheetRow[] = !app ? [] : [
    { id: "open", label: isRunning ? t("Resume") : t("Open"), sub: isRunning ? t("Running") : lastOpened(app), icon: SHEET_ICONS.play, run: () => launch(app) },
    ...(isRunning ? [{ id: "close", label: closing ? t("Closing…") : t("Close app"), sub: t("Hold A to force close"), icon: SHEET_ICONS.close,
      disabled: closing, run: () => void closeRunning(app.id), forGood: () => forceClose(app), forGoodLabel: t("force it closed") }] : []),
    { id: "pin", label: t("Pin to the front"), sub: t("In Pinned, and first in Apps"), icon: SHEET_ICONS.pin, value: pinned ? t("On") : t("Off"),
      run: () => { void setEternal({ appPins: togglePin(pins, app.id) }); return "stay" as const; } },
    { id: "more", label: t("Artwork"), sub: t("Logo, picture, tile and launch options"), icon: SHEET_ICONS.image, chevron: true,
      run: () => useStore.setState({ gameMenu: app }) },
    ...(!appTool ? [{ id: "move", label: t("Move to section"), icon: SHEET_ICONS.move, value: place ? t(SECTION_NAMES[place]) : t("None"), chevron: true,
      run: () => { setSheet("move"); return "stay" as const; } }] : []),
    ...(app.kind === "app" ? [{ id: "remove", label: t("Remove from Apps"), sub: t("Uninstalls nothing"), icon: SHEET_ICONS.trash, danger: true,
      run: () => setRemoving(app) }] : []),
  ];
  // 3.0.0 (Tour25Apps): X › Move to section. The page follows the app there.
  const moveRows: SheetRow[] = !app ? [] : MOVABLE_SECTIONS.map((target) => ({
    id: `move:${target}`, label: t(SECTION_NAMES[target]), icon: SECTION_ICONS[target], chosen: place === target,
    sub: sectionOf(app) === target ? t("Where Core would put it") : undefined,
    run: () => {
      if (place === target) return;
      void setEternal({ appSections: moveApp(moved, app, target) });
      setPlaces((before) => ({ ...before, [target]: app.id }));
      setFollow(target);
    },
  }));
  const pageRows: SheetRow[] = [
    { id: "add", label: t("Add an app"), sub: t("Programs, Microsoft Store apps and websites"), icon: SHEET_ICONS.download, chevron: true, run: () => setAdding(true) },
    ...(query !== null ? [{ id: "all", label: t("Show all apps"), sub: t("Clears the search"), icon: SHEET_ICONS.list, run: () => setQuery(null) }] : []),
  ];

  // 3.0.0: the stage. The hero names what's focused; the shelf slides under the focused tile, which always leads.
  const rem = useRem();
  const reduceMotion = useReducedMotion();
  const heroArt = !!focusedApp?.art.hero.length;
  // A search that found nothing says so (2.5.0 showed "Add an app" with nothing focused); Y searches again, B shows all.
  const noMatch = !tile && query !== null;
  const title = tile?.kind === "app" ? tile.app.name : tile?.kind === "found" ? t("{n} apps found", { n: found.length })
    : noMatch ? t("No apps match «{query}»", { query }) : t("Add an app");
  const lineSub = tile?.kind === "app" ? (focusRunning ? null : lastOpened(tile.app))
    : tile?.kind === "found" ? t("On this PC, not in Apps yet") : noMatch ? t("Search again, or show all apps")
    : t("Programs, Microsoft Store apps and websites");
  const viewRem = (typeof window === "undefined" ? 1920 : window.innerWidth) / rem;

  return <main className={`apps-scene core-apps is-stage${heroArt ? " has-art" : ""}`}>
    {/* The app's art fades to the stars from halfway down (apps.css); this shade keeps the name readable over bright art. */}
    <div className="core-apps-shade" aria-hidden="true" />
    {/* 2.4.0 (2.3.0 tour): the sections sit on the shared bar in the top bar, as Orbit's, the Library's and Emulation's
        (libraryBar.tsx): icons, the one you're on with its name on the gliding glass pill. */}
    {sections.length > 1 && <SectionRibbon active={active && !busy} preserveSpace={false} showAll coreBar label={t("Sections")} value={section}
      items={sections.map((entry) => ({ id: entry, label: t(SECTION_NAMES[entry]), icon: SECTION_ICONS[entry] }))}
      onSelect={(id) => setSectionId(id)} />}
    <section className="core-apps-hero" key={`hero:${section}:${tile?.kind === "app" ? tile.app.id : tile?.kind ?? "none"}`} aria-live="polite">
      {query !== null && !noMatch && <p className="core-apps-search" role="status">{t(lists[section].length ? "Results for «{query}»" : "No apps match «{query}»", { query })}</p>}
      <h1 className="core-apps-name" aria-label={title}>
        {focusedApp?.art.logo.length ? <Img srcs={focusedApp.art.logo} trim className="core-apps-logo" fallback={title} /> : title}
      </h1>
      <div className="core-apps-meta">
        {tile?.kind === "app" && focusRunning ? <span className="core-apps-running"><i aria-hidden="true" />{focusClosing ? t("Closing") : t("Running")}</span>
          : lineSub && <span className="core-apps-quiet">{lineSub}</span>}
      </div>
    </section>
    <div className="core-apps-shelf" aria-label={t(SECTION_NAMES[section])}>
      {tiles.map((entry, index) => {
        const focused = index === at;
        const key = entry.kind === "app" ? entry.app.id : entry.kind;
        const slot = shelfSlot(index, at, viewRem);
        return <motion.div key={`${section}:${key}`} className="core-apps-slot" initial={false}
          animate={{ x: slot.x * rem, scale: slot.scale, opacity: slot.opacity }}
          transition={reduceMotion ? { duration: 0 } : spring.rail}>
          {entry.kind === "found"
            ? <button type="button" className={`core-apps-tile is-found${focused ? " is-focused" : ""}`} tabIndex={focused ? 0 : -1}
                aria-label={t("{n} apps found", { n: found.length })} onClick={() => { placeAt(index); if (focused) setAdding(true); }}>
                <span className="core-apps-found-icon">{FOUND}</span>
                <b>{t("{n} found", { n: found.length })}</b>
                <span className="core-apps-found-sub">{t("on this PC")}</span>
                {focused && <span className="core-apps-line" aria-hidden="true" />}
              </button>
            : <AppTileView tile={entry} focused={focused} nearby={slot.nearby} running={entry.kind === "app" && running.some((r) => r.id === entry.app.id)}
                onClick={() => { placeAt(index); if (focused) open(); }} />}
        </motion.div>;
      })}
    </div>
    {searching && <TextPrompt title={t("Search apps")} hint={t("Apps")} initial={query ?? ""} maxLength={60}
      onDone={(value) => { setSearching(false); if (value !== null) { setQuery(value.trim() || null); setPlaces({}); } }} />}
    {adding && <AddApp onClose={() => { setAdding(false); reloadFound(); }} />}
    <OptionsSheet open={sheet === "app" && !!app} context={app?.name} sections={[{ rows: appRows }]} onClose={() => setSheet(null)} />
    <OptionsSheet open={sheet === "page"} title={t("Apps")} sections={[{ rows: pageRows }]} onClose={() => setSheet(null)} />
    <OptionsSheet open={sheet === "move" && !!app} context={app?.name} title={t("Move to section")} sections={[{ rows: moveRows }]} onClose={() => setSheet(null)} />
    <AnimatePresence>{active && removing && <AppRemovalConfirmation key={removing.id} name={removing.name}
      close={() => setRemoving(null)} confirm={async () => {
        await removeAppFromAster(removing);
        if (pins.includes(removing.id)) void setEternal({ appPins: pins.filter((id) => id !== removing.id) });
        setRemoving(null);
      }} />}</AnimatePresence>
  </main>;
}

function lastOpened(app: Game) {
  return app.lastPlayed ? t("Last opened {when}", { when: agoText(app.lastPlayed * 1000) }) : t("Not opened from Core yet");
}

function AppTileView({ tile, focused, nearby, running, onClick }: { tile: Tile; focused: boolean; nearby: boolean; running: boolean; onClick: () => void }) {
  if (tile.kind === "add") return <button type="button" className={`core-apps-tile is-add${focused ? " is-focused" : ""}`} onClick={onClick} aria-label={t("Add app")} tabIndex={focused ? 0 : -1}>
    <span className="core-apps-tile-plus">{PLUS}</span>
    {focused && <span className="core-apps-line" aria-hidden="true" />}
  </button>;
  if (tile.kind !== "app") return null;
  const name = tile.app.name;
  const color = tile.app.color;
  const art = tile.app.art.squareCover?.length ? tile.app.art.squareCover : tile.app.art.icon;
  const cover = !!tile.app.art.squareCover?.length;
  return <button type="button" className={`core-apps-tile${focused ? " is-focused" : ""}`} onClick={onClick} aria-label={name} title={name} tabIndex={focused ? 0 : -1}
    style={{ "--tile": color ?? undefined } as CSSProperties}>
    {art.length ? <Img srcs={[...art]} className={cover ? "core-apps-tile-cover" : "core-apps-tile-icon"} trim={!cover} lazy={!nearby}
      fallback={<span className="core-apps-tile-letter">{name}</span>} /> : <span className="core-apps-tile-letter">{name}</span>}
    {running && <span className="core-apps-tile-run" aria-hidden="true" />}
    {focused && <span className="core-apps-line" aria-hidden="true" />}
  </button>;
}
