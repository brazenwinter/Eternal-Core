// Core 2.3.0 (2.2.0 tour: "Apps: needs to be expanded upon and retouched across the board", board T22Apps): the Apps tab
// in Core's look. Sections on L1/R1 (Recent, Pinned, Media, Music, Chat, Browsers, Tools, Store apps, each shown once it
// has an app) in a bar that moves like Orbit's; a hero like Home's (the section and place, the name or logo, Running in
// green, when it was last opened, Resume); one shelf of square tiles with Core's ring and short white line, a green line
// on a running app; and, under Recent, apps Core found on this PC that aren't added yet, A adds one. X opens the app's
// Options from the right (Resume, Close: A closes, hold A forces it, Pin, Artwork and launch options, Remove from Core
// last and red: it uninstalls nothing). Y searches the apps, hold Y is Jarvis. Start is the page's menu (Add an app).
// Tools takes the Steam tools that 2.3.0 leaves out of Quick Resume. Aster mode keeps Aster's page (views/Apps.tsx).
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { api } from "../../api";
import { AddApp } from "../../components/AddGame";
import { AppRemovalConfirmation } from "../../components/ActionConfirmation";
import { AppsBackdrop } from "../../components/AppsBackdrop";
import { Glyph } from "../../components/Glyph";
import { useHints, type Hint } from "../../components/Hints";
import { Img } from "../../components/Img";
import { TextPrompt } from "../../components/TextPrompt";
import { errorText, t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { spring, useRem } from "../../motion";
import { closeRunning, launch, removeAppFromAster, setFocus, setSelected, toast, useStore } from "../../store";
import type { AppChoice, Game } from "../../types";
import { core } from "../coreApi";
import { useMeanings } from "../controls/useMeanings";
import { agoText } from "../resume/api";
import { setEternal, useEternal } from "../settings";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { isSteamUtility, isTool } from "../utilities";
import { APP_SECTIONS, appsIn, sectionOf, shownSections, togglePin, type AppSection } from "./appsRules";
import "./apps.css";

const SECTION_NAMES: Record<AppSection, string> = {
  recent: "Recent", pinned: "Pinned", media: "Media", music: "Music", chat: "Chat", browsers: "Browsers", tools: "Tools", store: "Store apps",
};
const SECTION_SUBS: Record<AppSection, string> = {
  recent: "by last used", pinned: "in the order you pinned them", media: "video and streaming", music: "music and podcasts",
  chat: "friends and calls", browsers: "the web", tools: "tools and utilities", store: "from the Microsoft Store",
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

type Tile = { kind: "app"; app: Game } | { kind: "add" } | { kind: "found"; choice: AppChoice };
type AppFacts = Game & { tool: boolean };

const TILE_REM = 10.5;
const GAP_REM = 1.5;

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
  const reduced = useReducedMotion();
  const rem = useRem();

  const [query, setQuery] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Game | null>(null);
  const [sheet, setSheet] = useState<"app" | "page" | null>(null);
  const [sectionIndex, setSectionIndex] = useState(0);
  const [row, setRow] = useState<"apps" | "found">("apps");
  const [places, setPlaces] = useState<Partial<Record<AppSection, string | null>>>({});
  const [foundAt, setFoundAt] = useState(0);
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
  const lists = useMemo(() => Object.fromEntries(APP_SECTIONS.map((section) => [section, appsIn(section, all, pins)])) as Record<AppSection, AppFacts[]>, [all, pins]);
  const sections = shownSections(Object.fromEntries(APP_SECTIONS.map((section) => [section, lists[section].length])));
  const section = sections[Math.min(sectionIndex, sections.length - 1)];
  const tiles: Tile[] = useMemo(() => [...lists[section].map((app) => ({ kind: "app" as const, app })), ...(section === "recent" && query === null ? [{ kind: "add" as const }] : [])],
    [lists, section, query]);
  const showFound = section === "recent" && query === null && found.length > 0;
  const onFound = row === "found" && showFound;

  const placeId = places[section];
  const at = Math.max(0, placeId === null ? tiles.length - 1 : tiles.findIndex((tile) => tile.kind === "app" && tile.app.id === placeId));
  const tile: Tile | undefined = onFound ? { kind: "found", choice: found[Math.min(foundAt, found.length - 1)] } : tiles[at];
  const app = tile?.kind === "app" ? tile.app : undefined;
  const isRunning = !!app && running.some((entry) => entry.id === app.id);
  const closing = !!app && closingIds.includes(app.id);

  useEffect(() => {
    if (!active) return;
    setSelected(app?.id ?? null);
    if (app) setFocus(app);
  }, [active, app]);
  useEffect(() => api.on("app-focus-returned", (id) => {
    if (typeof id !== "string") return;
    const index = sections.indexOf("recent");
    if (index >= 0 && lists.recent.some((entry) => entry.id === id)) { setSectionIndex(index); setRow("apps"); setPlaces((p) => ({ ...p, recent: id })); }
  }), [sections, lists]);

  const placeAt = (index: number) => {
    const next = tiles[index];
    setPlaces((before) => ({ ...before, [section]: next?.kind === "app" ? next.app.id : null }));
  };
  const step = (by: -1 | 1) => {
    if (onFound) {
      const next = foundAt + by;
      if (next < 0 || next >= found.length) return "edge" as const;
      return setFoundAt(next);
    }
    const next = at + by;
    if (next < 0 || next >= tiles.length) return "edge" as const;
    return placeAt(next);
  };
  const switchSection = (side: number) => {
    const next = sections.indexOf(section) + side;
    if (next < 0 || next >= sections.length) return "edge" as const;
    setSectionIndex(next);
    setRow("apps");
  };

  const addFound = async (choice: AppChoice) => {
    try {
      useStore.setState({ games: await api.addApp(choice.target) });
      toast(t("Added {name} to Apps", { name: choice.name }), "good");
      setRow("apps");
      reloadFound();
    } catch (error) { toast(errorText(error), "warn"); }
  };
  const open = () => {
    if (!tile) return;
    if (tile.kind === "add") return setAdding(true);
    if (tile.kind === "found") return void addFound(tile.choice);
    launch(tile.app);
    return "silent" as const;
  };
  const forceClose = (target: Game) => {
    void core("app_force_close", { id: target.id }).catch((error) => toast(errorText(error), "warn"));
  };

  const busy = adding || searching || !!removing || !!sheet;
  useMeanings("screen", {
    select: () => open(),
    options: () => (app ? setSheet("app") : tile?.kind === "add" || tile?.kind === "found" ? setSheet("page") : "edge"),
    search: () => setSearching(true),
    tabs: (side) => switchSection(side),
    more: () => setSheet("page"),
    back: () => (query !== null ? setQuery(null) : false),
  }, Layer.view, active && !busy);
  useInput((action) => {
    switch (action) {
      case "left": return step(-1);
      case "right": return step(1);
      case "down": return showFound && row === "apps" ? setRow("found") : "edge";
      case "up": return row === "found" ? setRow("apps") : false;
      default: return false;
    }
  }, Layer.view, active && !busy);

  const hints: Hint[] = [
    ["a", !tile ? "Select" : tile.kind === "add" ? "Add app" : tile.kind === "found" ? "Add" : isRunning ? "Resume" : "Open"],
    ["x", "Options"],
    ["y", "Search"],
  ];
  if (sections.length > 1) hints.push([["lb", "rb"], "Sections"]);
  if (query !== null) hints.push(["b", "Show all apps"]);
  useHints(hints, Layer.view, active && !busy);

  // The app's Options, from the right.
  const pinned = !!app && pins.includes(app.id);
  const appRows: SheetRow[] = !app ? [] : [
    { id: "open", label: isRunning ? t("Resume") : t("Open"), sub: isRunning ? t("Running") : lastOpened(app), icon: SHEET_ICONS.play, run: () => launch(app) },
    ...(isRunning ? [{ id: "close", label: closing ? t("Closing…") : t("Close app"), sub: t("A closes it · hold A forces it"), icon: SHEET_ICONS.close,
      disabled: closing, run: () => void closeRunning(app.id), forGood: () => forceClose(app), forGoodLabel: t("force it closed") }] : []),
    { id: "pin", label: t("Pin"), sub: t("In Pinned, at the front of Apps"), icon: SHEET_ICONS.pin, value: pinned ? t("On") : t("Off"),
      run: () => { void setEternal({ appPins: togglePin(pins, app.id) }); return "stay" as const; } },
    { id: "more", label: t("Artwork and launch options"), sub: t("Tile, logo, background, arguments"), icon: SHEET_ICONS.sliders, chevron: true,
      run: () => useStore.setState({ gameMenu: app }) },
    ...(app.kind === "app" ? [{ id: "remove", label: t("Remove from Core"), sub: t("Uninstalls nothing"), icon: SHEET_ICONS.trash, danger: true,
      run: () => setRemoving(app) }] : []),
  ];
  const pageRows: SheetRow[] = [
    { id: "add", label: t("Add an app"), sub: t("Programs, Microsoft Store apps and websites"), icon: SHEET_ICONS.download, chevron: true, run: () => setAdding(true) },
    ...(query !== null ? [{ id: "all", label: t("Show all apps"), sub: t("Clears the search"), icon: SHEET_ICONS.list, run: () => setQuery(null) }] : []),
  ];

  const shelf = (list: Tile[], focused: number, rowOn: boolean, tileRem = TILE_REM) => list.map((entry, index) => {
    const step_px = (tileRem + GAP_REM) * rem;
    const offset = index - focused;
    const hidden = offset < -1 || offset * step_px > 125 * rem;
    const isFocused = rowOn && index === focused;
    const key = entry.kind === "app" ? entry.app.id : entry.kind === "found" ? `found:${entry.choice.target}` : "add";
    return <motion.div key={key} className="core-apps-slot" initial={false}
      animate={{ x: offset * step_px, opacity: hidden ? 0 : offset === -1 ? .4 : 1 }}
      transition={reduced ? { duration: 0 } : spring.rail}>
      <AppTileView tile={entry} focused={isFocused} running={entry.kind === "app" && running.some((r) => r.id === entry.app.id)}
        onClick={() => {
          if (entry.kind === "found") { setRow("found"); setFoundAt(index); if (isFocused) void addFound(entry.choice); return; }
          setRow("apps"); placeAt(index); if (isFocused) open();
        }} />
    </motion.div>;
  });

  const heroName = tile?.kind === "app" ? tile.app.name : tile?.kind === "found" ? tile.choice.name : t("Add an app");
  const position = tile?.kind === "found" ? t("Found on this PC") : tiles.length && tile?.kind === "app"
    ? t("{section} · {n} of {total}", { section: t(SECTION_NAMES[section]), n: at + 1, total: lists[section].length }) : t(SECTION_NAMES[section]);

  return <main className={`apps-scene core-apps${app?.art.hero.length ? " has-art" : ""}`}>
    {!app?.art.hero.length && <AppsBackdrop app={app} />}
    <nav className="core-apps-bar" aria-label={t("Sections")}>
      {sections.length > 1 && <span className="core-apps-key"><Glyph b="lb" /></span>}
      <div className="core-apps-tabs">
        {sections.map((entry) => {
          const on = entry === section;
          return <button key={entry} type="button" className={`core-apps-tab${on ? " is-on" : ""}`} onClick={() => { setSectionIndex(sections.indexOf(entry)); setRow("apps"); }}>
            {on && <motion.span layoutId="core-apps-pill" className="core-apps-pill" transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 520, damping: 42 }} />}
            <span className="core-apps-tab-icon">{SECTION_ICONS[entry]}</span>
            <span className="core-apps-tab-name"><span>{t(SECTION_NAMES[entry])}</span></span>
          </button>;
        })}
      </div>
      {sections.length > 1 && <span className="core-apps-key"><Glyph b="rb" /></span>}
    </nav>
    <section className="core-apps-hero" key={`hero:${tile?.kind === "app" ? tile.app.id : tile?.kind ?? "none"}`}>
      <div className="core-apps-place">{position}</div>
      <h1 className="core-apps-name" aria-label={heroName}>
        {app?.art.logo.length ? <Img srcs={app.art.logo} trim className="core-apps-logo" fallback={app.name} /> : heroName}
      </h1>
      <div className="core-apps-meta">
        {tile?.kind === "app" && isRunning && <span className="core-apps-running"><i aria-hidden="true" />{closing ? t("Closing") : t("Running")}</span>}
        <span className="core-apps-quiet">{tile?.kind === "app" ? lastOpened(tile.app)
          : tile?.kind === "found" ? t("Not added yet. A adds it to Apps.") : t("Programs, Microsoft Store apps and websites")}</span>
      </div>
      {tile && <div className="core-apps-actions">
        <span className="core-apps-action is-main"><Glyph b="a" />{tile.kind === "add" ? t("Add app") : tile.kind === "found" ? t("Add") : isRunning ? t("Resume") : t("Open")}</span>
        {tile.kind === "app" && <span className="core-apps-action"><Glyph b="x" />{t("Options")}</span>}
      </div>}
    </section>
    {query !== null && <p className="core-apps-search" role="status">{t(lists[section].length ? "Results for «{query}»" : "No apps match «{query}»", { query })}</p>}
    <div className="core-apps-heading"><b>{t(SECTION_NAMES[section])}</b><span>{t(SECTION_SUBS[section])}</span></div>
    <div className={`core-apps-shelf${onFound ? " is-resting" : ""}`}>{shelf(tiles, at, !onFound)}</div>
    {showFound && <>
      <div className="core-apps-heading is-found"><b>{t("Found on this PC")}</b><span>{t("A adds it")}</span></div>
      <div className={`core-apps-shelf is-found${onFound ? "" : " is-resting"}`}>{shelf(found.map((choice) => ({ kind: "found" as const, choice })), Math.min(foundAt, found.length - 1), onFound, 7.5)}</div>
    </>}
    {searching && <TextPrompt title={t("Search apps")} hint={t("Apps")} initial={query ?? ""} maxLength={60}
      onDone={(value) => { setSearching(false); if (value !== null) { setQuery(value.trim() || null); setPlaces({}); } }} />}
    {adding && <AddApp onClose={() => { setAdding(false); reloadFound(); }} />}
    <OptionsSheet open={sheet === "app" && !!app} context={app?.name} sections={[{ rows: appRows }]} onClose={() => setSheet(null)} />
    <OptionsSheet open={sheet === "page"} title={t("Apps")} sections={[{ rows: pageRows }]} onClose={() => setSheet(null)} />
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

function AppTileView({ tile, focused, running, onClick }: { tile: Tile; focused: boolean; running: boolean; onClick: () => void }) {
  if (tile.kind === "add") return <button type="button" className={`core-apps-tile is-add${focused ? " is-focused" : ""}`} onClick={onClick} aria-label={t("Add app")} tabIndex={focused ? 0 : -1}>
    <span className="core-apps-tile-plus">{PLUS}</span>
    {focused && <span className="core-apps-line" aria-hidden="true" />}
  </button>;
  const name = tile.kind === "app" ? tile.app.name : tile.choice.name;
  const color = tile.kind === "app" ? tile.app.color : tile.choice.color;
  const art = tile.kind === "app" ? (tile.app.art.squareCover?.length ? tile.app.art.squareCover : tile.app.art.icon) : tile.choice.icon ? [tile.choice.icon] : [];
  const cover = tile.kind === "app" && !!tile.app.art.squareCover?.length;
  return <button type="button" className={`core-apps-tile${focused ? " is-focused" : ""}`} onClick={onClick} aria-label={name} title={name} tabIndex={focused ? 0 : -1}
    style={{ "--tile": color ?? undefined } as CSSProperties}>
    {art.length ? <Img srcs={[...art]} className={cover ? "core-apps-tile-cover" : "core-apps-tile-icon"} trim={!cover} lazy
      fallback={<span className="core-apps-tile-letter">{name}</span>} /> : <span className="core-apps-tile-letter">{name}</span>}
    {tile.kind === "found" && <span className="core-apps-tile-badge" aria-hidden="true">{PLUS}</span>}
    {running && <span className="core-apps-tile-run" aria-hidden="true" />}
    {focused && <span className="core-apps-line" aria-hidden="true" />}
  </button>;
}
