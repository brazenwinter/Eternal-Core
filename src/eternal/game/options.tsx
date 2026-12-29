// Core 2.3.0 (2.2.0 tour, board T22GameView): the sheet slides in from the right, between the text column and the trailers'
// right edge, rows in two columns under the full time to beat (sheetBox.ts, options.css, GameQuickMenu.tsx's motion).
// Core 2.1.0 (2.0.0 tour, board T20Game): the page is back to 1.4.0's icon row (GameTiles.tsx); Options is a wide sheet
// sitting exactly above the trailers row, the rows in three columns (options.css), Close game, Cancel and Manage in Steam
// back on the page, and "Artwork and theme" is Customization, a link to Settings › Customization for the game (customize.ts).
// Core 2.0.0 (1.4.0 tour, board T15Game): with the five tiles, Options is a sheet at the right of the page, one row
// after another: the full time to beat at the top, then Game settings, Artwork and theme (one row for artwork, the
// game theme and the launch curtain), DLC, the Mods profile (Forge), Aster's own rows, Mark as complete, and Uninstall
// in red, last, for every game (and Remove for a local game). While the game runs or downloads, Close game, Cancel and
// Manage in Steam sit at the top, since they left the page. Aster mode keeps 1.4.0's grid below.
// Core 1.4.0: Core's rows in a game's Options (components/GameQuickMenu.tsx, two `Core:` lines), from boards
// T13RomOptions and T13Dlc: Game settings and DLC first; Mark as complete, and on a ROM a red Uninstall that takes
// a second press like every other game's (Vonn: "the same word as other games"), last. Install stays the main
// button on a ROM's page until the ROM is here.
import { useAdultOptionItems } from "../adult/optionRows"; // Core 3.5.0
import { offersDlc } from "../../gameLanguages"; // Core 3.3.0
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { emulatedGameSettings } from "../../emulator";
import { errorText, t } from "../../i18n";
import { closeGameDetails, removeCustomGameFromAster, toast, uninstall, useStore } from "../../store";
import type { Game } from "../../types";
import { useFaceLabels } from "../../components/Glyph";
import { isEmulatedGame } from "../../views/libraryView";
import { core } from "../coreApi";
import { isRommServerGame, rommVersionChoice } from "../romm/rommLibrary";
import { formatHours, useHltb } from "../hltb";
import { multiplayerHours, storyLengths } from "./beatRules"; // 2.2.0
import { useFiveTiles } from "./GameTiles";
import { isSteamUtility } from "../utilities";
import { toggleComplete, useCompletedOn } from "./complete";
import { openCoreGamePage } from "./pages";
import { forgeOptionItems } from "../forge/tile";
import { pickedRommArt, setPickedRommArt } from "./rommArt";
import { size as sizeText } from "../../util";
import { sheetBox } from "./sheetBox";
import { isSuspended, useIsSuspended } from "../resume/api";
import { openQuickResumePage } from "../resume/open";
import { useWalkthroughRow } from "./leftOff"; // 3.0.0: Walkthrough left the page for this sheet
import { useSecondScreenItem } from "../screens/openSecond"; // 3.3.0 (S2): Open on the second screen
import { openStoreSaves } from "../saves/StoreSaves"; import { storeSavesFor } from "../saves/storeSaveRules"; import { steamSavesHere } from "../devices/directStores"; // 3.3.0
import { askUninstall } from "./uninstallAsk"; // 3.1.0 (L2): Core's own confirm for a Steam uninstall
import { openSavesFor } from "../saves/screens"; // 3.1.0 (board M31Saves): Options › Saves on an emulated game's page
import { arcadeItems } from "../emulation/arcade"; // 3.3.0 (board T25Systems)
import { useLightsOptionItem } from "../lights/lightsRows"; // 3.2.0 (board M32Lights)
import { setEternal, useEternal } from "../settings"; import { finishKey } from "../jarvis/todayRules"; // 3.4.0 (tour 22)
import { usePlayTogetherRows } from "../parsec/playTogether"; // 3.4.0 (tour 37)
import "./options.css";
import { useNewGameOptionItems } from "../newgames/Ports";
import { CURVE, SEC } from "../look/motion";
import { orderOptionSheet, type OrderGroups } from "./optionOrder"; // 3.4.0 (code check 23)

type Item = { id: string; label?: string; icon?: ReactNode; checked?: boolean; busy?: boolean; note?: string; run: () => void;
  /** 2.0.0 sheet: a second line under the label, and a chevron for a row that opens a page. */
  sub?: string; chevron?: boolean;
  /** 2.1.0: a row that leaves for another place (Settings): the outward arrow instead of the chevron. */
  external?: boolean;
  /** 3.5.0 (drawing 61): a short value at the row's end ("Yes"). */
  value?: string };

const SETTINGS = <><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></>;
const DLC = <path d="M9 4h4a1 1 0 0 1 1 1v1.5a1.5 1.5 0 0 0 3 0V5a1 1 0 0 1 1-1h1a1 1 0 0 1 1 1v4h-1.5a1.5 1.5 0 0 0 0 3H20v4a1 1 0 0 1-1 1h-4v-1.5a1.5 1.5 0 0 0-3 0V17H8a1 1 0 0 1-1-1v-3.5H5.5a1.5 1.5 0 0 1 0-3H7V5a1 1 0 0 1 1-1z" />;
const PEOPLE = <><circle cx="9" cy="8" r="3.2" /><path d="M3 20c.6-3.4 3-5.4 6-5.4s5.4 2 6 5.4" /><circle cx="17" cy="9" r="2.6" /><path d="M16.5 14.6c2.4.3 4 2 4.5 4.6" /></>; // 3.4.0
const FLAG = <><path d="M5 21V4" /><path d="M5 4h11l-2 4 2 4H5" /></>; // 3.4.0
const CHECK = <><circle cx="12" cy="12" r="9" /><path d="m8 12.5 3 3 5-6" /></>;
const TRASH = <path d="M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />;
const MOON = <path d="M17 3.5A8.5 8.5 0 1 0 20.5 15 7 7 0 0 1 17 3.5z" />;
const SAVES = <><path d="M5 5.5A1.5 1.5 0 0 1 6.5 4h9.4L19 7.1v11.4a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 18.5z" /><path d="M8 4v4.5h7V4M8.5 20v-5.5h7V20" /></>;
const IMAGE = <><rect x="3" y="4.5" width="18" height="15" rx="2.5" /><circle cx="8.5" cy="9.5" r="1.7" /><path d="m21 16-5-5-8.5 8.5" /></>;

const GONE = ["{name} is in the Recycle Bin. Install brings it back from RomM.", "{name} is off this PC, in the Recycle Bin if you change your mind."];
let goneLine = 0;

async function uninstallRom(game: Game) {
  // Core 3.4.0 (code check N1270): never under a running or suspended emulator.
  if (useStore.getState().running.some((entry) => entry.id === game.id) || isSuspended(game.id)) throw new Error(t("Close the game first"));
  const saved = await emulatedGameSettings(game.id).catch(() => null);
  const paths = [saved?.romPath, ...(saved?.discs ?? []).map((disc) => disc.path)].filter((path): path is string => !!path);
  if (!paths.length) throw new Error(t("The game's file isn't on this PC"));
  await core<number>("rom_to_recycle_bin", { paths });
  await removeCustomGameFromAster(game.id);
  toast(t(GONE[goneLine++ % GONE.length], { name: game.name }), "good");
}

const VERSIONS = <><rect x="4" y="7" width="13" height="13" rx="2" /><path d="M8 4h10a2 2 0 0 1 2 2v10" /></>;
/** Core 2.4.0: Version on a RomM server game with more than one file (regions, revisions): the current one, A steps on. */
function rommVersionItems(game: Game): Item[] {
  const choice = rommVersionChoice(game);
  if (!choice) return [];
  return [{ id: "core-romm-version", label: t("Version"), icon: VERSIONS,
    sub: t("{version} · {count} versions on your server", { version: choice.label, count: choice.count }), run: choice.next }];
}

/** Twice to confirm, as every Uninstall: the label says so, and the second press runs it. */
function useArmed() {
  const [armed, setArmed] = useState<string | null>(null);
  const disarm = useRef(0);
  useEffect(() => () => window.clearTimeout(disarm.current), []);
  const arm = (id: string) => {
    setArmed(id);
    window.clearTimeout(disarm.current);
    disarm.current = window.setTimeout(() => setArmed(null), 4000);
  };
  return { armed, arm, clear: () => setArmed(null) };
}

const STORE_UNINSTALL = ["itch", "battlenet", "gog", "ea", "ubisoft"];

/**
 * Core's items for Options. Aster mode (and apps): `first` before Aster's, `last` after them, as in 1.4.0. With the five
 * tiles (`sheet`): `top` (Close game, Cancel, Manage in Steam), `mods` (Forge's profile) and `end` (Uninstall or Remove),
 * placed by `coreOptionOrder`.
 */
export function useCoreOptionItems(game: Game, inLibrary: boolean, close: () => void): { first: Item[]; last: Item[]; top: Item[]; mods: Item[]; end: Item[]; sheet: boolean; customize?: Item } {
  const faceLabel = useFaceLabels();
  const completed = useCompletedOn(game.id);
  const nearEnd = useEternal("jarvisNearEnd") ?? []; // 3.4.0 (tour 22)
  const playTogether = usePlayTogetherRows(!isEmulatedGame(game) && inLibrary, useStore((state) => state.running.some((entry) => entry.id === game.id)), PEOPLE); // 3.4.0 (tour 37)
  const { armed, arm, clear } = useArmed();
  const [busy, setBusy] = useState(false);
  // A RomM server title (not in the library yet) gets the sheet too: its Cancel left the page with the five tiles.
  const sheet = useFiveTiles(game) && (inLibrary || isRommServerGame(game));
  const running = useStore((state) => state.running.some((entry) => entry.id === game.id));
  const suspended = useIsSuspended(game.id); // Core 2.4.0
  const walkthrough = useWalkthroughRow(inLibrary ? game : null); // 3.0.0 (review L2)
  const lights = useLightsOptionItem(inLibrary ? game : null); // 3.2.0 (board M32Lights): the game's own scene
  const second = useSecondScreenItem(inLibrary ? game : null, close); // 3.3.0 (S2): only while the monitor is on
  const newGames = useNewGameOptionItems(inLibrary ? game : null, close); // 3.4.0: Launch with, Not today, VR or TV
  const adultItems = useAdultOptionItems(inLibrary || isRommServerGame(game) ? game : null); // 3.5.0 (drawing 61)
  const none = { first: [], last: [], top: [], mods: [], end: [], sheet: false };
  if (game.kind === "app" || game.site || isSteamUtility(game)) return none;
  const rom = isEmulatedGame(game);
  const steam = game.source === "steam" && inLibrary && (game.steamAppId ?? Number(game.sourceId)) > 0;
  const addOns = steam || inLibrary && offersDlc(game); // 3.3.0 (T25Dlc): also GOG and Epic games Core installed, and Xbox
  const again = t("Press {button} again", { button: faceLabel("a") });
  // Core 2.0.0: Forge's Mods profile (and Play patched/original), src/eternal/forge/tile.tsx; in the sheet, `mods`.
  const forgeRows = inLibrary ? forgeOptionItems(game) : [];
  const first: Item[] = [
    ...newGames,
    ...arcadeItems(game, close), // Core 3.3.0: a game MAME and FinalBurn Neo both have: which one plays it
    ...rommVersionItems(game), // Core 2.4.0: a RomM game's other regions and revisions (one tile per game)
    ...(inLibrary ? [{ id: "core-game-settings", label: t("Game settings"), icon: SETTINGS, sub: t("Performance, launch options, controls"), chevron: true,
      run: () => openCoreGamePage("settings", game) }] : []),
    ...(addOns ? [{ id: "core-dlc", label: t("DLC"), icon: DLC, sub: t("Add-ons you own, and the rest"), chevron: true, run: () => openCoreGamePage("dlc", game) }] : []),
    // 3.0.0 (2.5.0 tour, review L2, board Tour25GameView): Walkthrough, once he has watched one, beside DLC and Forge.
    ...(walkthrough ? [{ ...walkthrough, run: () => { close(); walkthrough.run(); } }] : []),
    ...(lights ? [lights] : []), // 3.2.0 (board M32Lights): "One game its own scene? Its Options have one."
    ...(second ? [second] : []), // 3.3.0 (S2, Tour32Second): Open on the second screen, or Move to the TV
    // 3.1.0 (board M31Saves): every save this game has made, where each came from, and one hold to go back.
    ...(rom && inLibrary ? [{ id: "core-saves", label: t("Saves"), icon: SAVES, sub: t("Every save, and going back to one"), chevron: true,
      run: () => { close(); openSavesFor(game); } }] : []),
    // 3.3.0 (board T25CloudSave): a store game's save backups, the last five.
    ...(!rom && inLibrary && storeSavesFor(game, steamSavesHere()) ? [{ id: "core-store-saves", label: t("Saves"), icon: SAVES, sub: t("Backups of this game's save"), chevron: true,
      run: () => { close(); openStoreSaves(game); } }] : []),
    ...(sheet ? [] : forgeRows), // Aster mode: Forge's rows with Core's first ones
    // Core 2.4.0: a suspended game's Options lead to every suspended game (Close all is there).
    ...(suspended ? [{ id: "core-quick-resume", label: t("Quick Resume"), icon: MOON, sub: t("Every suspended game, and Close all"), chevron: true,
      run: () => { close(); openQuickResumePage(); } }] : []),
  ];
  const last: Item[] = inLibrary ? [
    { id: "core-mark-complete", label: t("Mark as complete"), icon: CHECK, checked: !!completed, sub: t("Moves it to the Complete tab"), run: () => void toggleComplete(game) },
    // 3.4.0 (his 3.3.0 tour 22): his own answer, so Jarvis says "close to finishing" only when he or the story achievements say so.
    ...(!completed ? [{ id: "core-near-end", label: t("Near the end"), icon: FLAG, checked: nearEnd.includes(finishKey(game)),
      sub: t("Jarvis brings it up as close to finishing"), run: () => void setEternal({ jarvisNearEnd: nearEnd.includes(finishKey(game))
        ? nearEnd.filter((key) => key !== finishKey(game)) : [...nearEnd.filter((key) => key !== finishKey(game)), finishKey(game)].slice(-300) }) }] : []),
    ...playTogether,
  ] : [];
  const end: Item[] = [];
  if (rom && inLibrary && game.installed && !isRommServerGame(game) && !running && !suspended) {
    const item: Item = {
      id: "core-rom-uninstall", icon: TRASH, busy,
      label: busy ? t("Uninstalling…") : armed === "rom" ? again : t("Uninstall"),
      note: t("Moves it to the Recycle Bin. RomM keeps its copy, and Install brings it back."),
      sub: t("To the Recycle Bin. RomM keeps its copy."),
      run: () => {
        if (busy) return;
        if (armed !== "rom") return arm("rom");
        clear();
        setBusy(true);
        void uninstallRom(game).then(() => {
          close();
          if (useStore.getState().detailsId === game.id) closeGameDetails(false);
        }, (error) => toast(errorText(error), "warn")).finally(() => setBusy(false));
      },
    };
    if (sheet) end.push(item);
    else last.push(item);
  }
  if (!sheet) return { first, last, top: [], mods: [], end: [], sheet: false };
  // 2.1.0: Close game, Cancel and Manage in Steam are back on the page's row (GameTiles.tsx), so the sheet has no `top`.
  const top: Item[] = [...adultItems]; // Core 3.5.0 (drawing 61): Adult game first, and Leave Discord open for one
  const mods: Item[] = forgeRows;
  const storeGame = game.managedInstall || game.source === "xbox" || game.source === "steam" || STORE_UNINSTALL.includes(game.source);
  if (!rom && game.installed && storeGame && !running) {
    end.push({ id: "core-uninstall", icon: TRASH, busy,
      label: armed === "uninstall" ? again : t("Uninstall"),
      sub: game.sizeBytes ? t("Frees {size}", { size: sizeText(game.sizeBytes) }) : t("Takes it off this PC"),
      run: () => {
        // Core 3.1.0 (L2): a Steam game asks in Core (hold A 1 s with the ring), then Steam removes it in the background;
        // everything else still takes a second press.
        if (game.source === "steam") { clear(); close(); askUninstall(game); return; }
        if (armed !== "uninstall") return arm("uninstall");
        clear();
        close();
        void uninstall(game);
      } });
  } else if (!rom && game.source === "custom" && !game.sourceId.startsWith("emu-") && inLibrary) {
    end.push({ id: "core-remove", icon: TRASH, label: armed === "remove" ? again : t("Remove"), sub: t("Takes it out of Core. Its files stay."),
      run: () => {
        if (armed !== "remove") return arm("remove");
        clear();
        close();
        if (useStore.getState().detailsId === game.id) closeGameDetails(false);
        void removeCustomGameFromAster(game.id).then(() => toast(t("Removed {name} from Core", { name: game.name })), (error) => toast(errorText(error), "warn"));
      } });
  }
  // 2.1.0 (T20Game): "Artwork and theme" became Customization. 2.2.0 (T21Customize): it opens the game's own
  // Customization page (CustomizePage.tsx), not Settings; Settings › Customization stays as it was.
  const customize: Item = { id: "core-customize", label: t("Customization"), icon: IMAGE, sub: t("Artwork, theme and launch curtain"), chevron: true,
    run: () => openCoreGamePage("customize", game) };
  return { first, last, top, mods, end, sheet: true, customize };
}

const ASTER_SUBS: Record<string, string> = {
  properties: "Files, name, launch options",
  artwork: "Cover, background and logo",
  theme: "Music on the game's page",
  curtain: "What shows while it starts",
  emulator: "This game's emulator settings",
  enhancements: "Cheats, patches and texture packs",
};

/** The sheet's order (2.0.0, board T15Game); Aster mode and apps keep Aster's list as it is. */
export function coreOptionOrder<I extends Item>(core: ReturnType<typeof useCoreOptionItems>, list: I[], openLook: () => void): I[] {
  if (!core.sheet) return list;
  // 3.4.0 (code check 23): optionOrder.ts keeps every row Core built; before, most of `first` was dropped.
  return orderOptionSheet(core as unknown as OrderGroups<I>, list,
    () => (core.customize ?? { id: "core-look", label: t("Customization"), icon: IMAGE, chevron: true, run: openLook }) as I,
    (id) => (ASTER_SUBS[id] ? t(ASTER_SUBS[id]) : undefined));
}

/** The Artwork and theme page in the sheet: Aster's three rows, each opening its own page. */
export function coreLookRows<I extends Item>(list: I[]): I[] {
  return ["artwork", "theme", "curtain"].flatMap((id) => {
    const item = list.find((entry) => entry.id === id);
    return item ? [{ ...item, sub: t(ASTER_SUBS[id]), chevron: true }] : [];
  });
}

/** A row's second line and chevron in the sheet (GameQuickMenu.tsx draws them with one line each). */
export function CoreOptionSub({ item }: { item: object }) {
  const { sub } = item as { sub?: string };
  return sub ? <span className="core-option-sub">{sub}</span> : null;
}
export function CoreOptionChevron({ item }: { item: object }) {
  const { chevron, checked, external, value } = item as { chevron?: boolean; checked?: boolean; external?: boolean; value?: string };
  if (value) return <span className="core-option-value">{value}</span>; // Core 3.5.0 (drawing 61)
  if (external) return <svg className="core-option-chevron is-external" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>;
  return chevron && checked === undefined
    ? <svg className="core-option-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
    : null;
}

const mark = (hours: number, scale: number) => <span className="core-beat-mark" style={{ left: `${(hours / scale) * 100}%` }} />;

/** 2.3.0 (2.2.0 tour, board T22GameView: "Options should pop up on right hand side with nice animation and appear above
 *  the trailers and to the right of all of the text"): the sheet's left edge is 2 rem right of the page's text column
 *  (the widest of the eyebrow, title, figures, buttons and description), its right edge the trailers row's right edge,
 *  its foot 16 px above that row (2.1.0's rule). With no row, the page's right padding and the foot above the hints.
 *  Measured from the game page behind (views/Details.tsx), written on the sheet's overlay as --core-sheet-*. */
/** The sheet's motion (2.3.0, board T22GameView): in from the right in 300 ms on Core's ease-out (Orbit's curve), out to the
 *  right in 200 ms. Reduced motion: it simply appears and goes. Spread on GameQuickMenu.tsx's popover. */
export function coreSheetMotion(reduced: boolean) {
  return {
    initial: reduced ? false as const : { x: "100%", opacity: 0 },
    animate: { x: 0, y: 0, opacity: 1, transition: { duration: reduced ? 0 : SEC.move, ease: CURVE.out } },
    exit: { x: reduced ? 0 : "100%", opacity: 0, transition: { duration: reduced ? 0 : SEC.base, ease: CURVE.in } },
  };
}

function useSheetBesideText(anchor: React.RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const overlay = anchor.current?.closest<HTMLElement>(".game-menu-overlay[data-core-sheet]");
    if (!overlay) return;
    const place = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const shots = [...document.querySelectorAll<HTMLElement>(".details-page .shots .shot")].map((shot) => shot.getBoundingClientRect())
        .filter((box) => box.width > 0 && box.top < window.innerHeight);
      const row = shots.length ? { left: Math.max(0, shots[0].left), right: Math.min(window.innerWidth, Math.max(...shots.map((box) => box.right))), top: shots[0].top } : null;
      const body = document.querySelector<HTMLElement>(".details-page .details-body");
      const parts = body ? [...body.querySelectorAll<HTMLElement>(":scope > :is(.details-eyebrow, .details-title, .hero-stats, .details-desc, .details-credits, .details-tags, .details-note), :scope > .details-actions > *")] : [];
      const text = Math.max(0, ...parts.map((part) => part.getBoundingClientRect()).filter((box) => box.width > 0 && box.top < window.innerHeight).map((box) => box.right));
      if (!text && !row) {
        ["--core-sheet-left", "--core-sheet-right", "--core-sheet-bottom"].forEach((name) => overlay.style.removeProperty(name));
        overlay.removeAttribute("data-core-sheet-narrow");
        return;
      }
      const box = sheetBox(text, row, { width: window.innerWidth, height: window.innerHeight }, rem);
      overlay.style.setProperty("--core-sheet-left", `${box.left}px`);
      overlay.style.setProperty("--core-sheet-right", `${box.right}px`);
      if (box.bottom != null) overlay.style.setProperty("--core-sheet-bottom", `${box.bottom}px`);
      else overlay.style.removeProperty("--core-sheet-bottom");
      overlay.toggleAttribute("data-core-sheet-narrow", box.narrow); // 3.5.0 (tour note 34): one column when space is short
    };
    place();
    const watch = new ResizeObserver(place);
    const page = document.querySelector(".details-page");
    if (page) watch.observe(page);
    window.addEventListener("resize", place);
    return () => { watch.disconnect(); window.removeEventListener("resize", place); };
  }, [anchor]);
}

export function CoreOptionsHead({ game }: { game: Game }) {
  const anchor = useRef<HTMLSpanElement>(null);
  useSheetBesideText(anchor);
  return <><span ref={anchor} hidden /><CoreOptionsBeat game={game} /></>;
}

/** The full time to beat, at the top of the sheet (board T15Game): the three lengths, and where your hours sit. */
function CoreOptionsBeat({ game }: { game: Game }) {
  const times = useHltb(game);
  // 2.2.0: no story lengths for a multiplayer-only game; its multiplayer hours where HowLongToBeat has them (beatRules.ts).
  const shown = storyLengths(times);
  const played = (game.playtimeMinutes || 0) / 60;
  const multiplayer = multiplayerHours(times);
  if (!shown.length && multiplayer > 0) return (
    <section className="core-options-beat" aria-label={t("Time to beat")}>
      <div className="core-options-beat-head"><span>{t("Time played")}</span><span>{t("from HowLongToBeat")}</span></div>
      <div className="core-options-beat-lengths"><div><span className="v">{formatHours(multiplayer)}</span><span className="k">{t("Multiplayer")}</span></div></div>
      <p>{played > 0 ? t("You've played {played}. Multiplayer has no finish line; that's what players usually put in.", { played: formatHours(played) })
        : t("Multiplayer has no finish line; that's what players usually put in.")}</p>
    </section>
  );
  if (!shown.length) return null;
  const scale = Math.max(played, ...shown.map(([, value]) => value)) || 1;
  const next = shown.find(([, value]) => played < value);
  const passed = [...shown].reverse().find(([, value]) => played >= value);
  const line = played <= 0 ? t("Not started yet.")
    : next && passed ? t("You've played {played}: past {passed}, {left} to {next}.", { played: formatHours(played), passed: t(passed[0]), left: formatHours(next[1] - played), next: t(next[0]) })
    : next ? t("You've played {played}: {left} to {next}.", { played: formatHours(played), left: formatHours(next[1] - played), next: t(next[0]) })
    : t("You've played {played}: past every length. Thorough.", { played: formatHours(played) });
  return (
    <section className="core-options-beat" aria-label={t("Time to beat")}>
      <div className="core-options-beat-head"><span>{t("Time to beat")}</span><span>{t("from HowLongToBeat")}</span></div>
      <div className="core-options-beat-lengths">{shown.map(([label, value]) => (
        <div key={label}><span className="v">{formatHours(value)}</span><span className="k">{t(label)}</span></div>
      ))}</div>
      <div className="core-options-beat-track" aria-hidden="true">
        <span className="core-options-beat-fill" style={{ width: `${Math.min(100, (played / scale) * 100)}%` }} />
        {shown.slice(0, -1).map(([label, value]) => <span key={label}>{mark(value, scale)}</span>)}
      </div>
      <p>{line}</p>
    </section>
  );
}

/**
 * The artwork picker on a RomM server tile (a game not on this PC yet): Aster's picker searches by title, and Core
 * keeps the cover picked for the tile and gives it to the game when it installs (rommArt.ts). Undefined: Aster's
 * own picker, which saves to the library game.
 */
export function coreArtworkDraft(game: Game) {
  if (!isRommServerGame(game) || !game.emulationPlatform) return undefined;
  const console = game.emulationPlatform;
  return {
    kind: "cover" as const,
    picked: { cover: pickedRommArt(console, game.name) ?? null },
    pick: async (src: string | null) => { setPickedRommArt(console, game.name, src); return src; },
  };
}
