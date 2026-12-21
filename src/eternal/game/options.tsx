// Core 2.0.0 (1.4.0 tour, board T15Game): with the five tiles, Options is a sheet at the right of the page, one row
// after another: the full time to beat at the top, then Game settings, Artwork and theme (one row for artwork, the
// game theme and the launch curtain), DLC, the Mods profile (Forge), Aster's own rows, Mark as complete, and Uninstall
// in red, last, for every game (and Remove for a local game). While the game runs or downloads, Close game, Cancel and
// Manage in Steam sit at the top, since they left the page. Aster mode keeps 1.4.0's grid below.
// Core 1.4.0: Core's rows in a game's Options (components/GameQuickMenu.tsx, two `Core:` lines), from boards
// T13RomOptions and T13Dlc: Game settings and DLC first; Mark as complete, and on a ROM a red Uninstall that takes
// a second press like every other game's (Vonn: "the same word as other games"), last. Install stays the main
// button on a ROM's page until the ROM is here.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { emulatedGameSettings } from "../../emulator";
import { api } from "../../api";
import { errorText, t } from "../../i18n";
import { askCancel, closeGameDetails, closeRunning, removeCustomGameFromAster, toast, uninstall, useStore } from "../../store";
import type { Game } from "../../types";
import { useFaceLabels } from "../../components/Glyph";
import { isEmulatedGame } from "../../views/libraryView";
import { core } from "../coreApi";
import { cancelRommGame, isRommServerGame, useRommInstall } from "../romm/rommLibrary";
import { formatHours, useHltb } from "../hltb";
import { useFiveTiles } from "./GameTiles";
import { isSteamUtility } from "../utilities";
import { toggleComplete, useCompletedOn } from "./complete";
import { openCoreGamePage } from "./pages";
import { forgeOptionItems } from "../forge/tile";
import { pickedRommArt, setPickedRommArt } from "./rommArt";
import { size as sizeText } from "../../util";
import "./options.css";

type Item = { id: string; label?: string; icon?: ReactNode; checked?: boolean; busy?: boolean; note?: string; run: () => void;
  /** 2.0.0 sheet: a second line under the label, and a chevron for a row that opens a page. */
  sub?: string; chevron?: boolean };

const SETTINGS = <><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></>;
const DLC = <path d="M9 4h4a1 1 0 0 1 1 1v1.5a1.5 1.5 0 0 0 3 0V5a1 1 0 0 1 1-1h1a1 1 0 0 1 1 1v4h-1.5a1.5 1.5 0 0 0 0 3H20v4a1 1 0 0 1-1 1h-4v-1.5a1.5 1.5 0 0 0-3 0V17H8a1 1 0 0 1-1-1v-3.5H5.5a1.5 1.5 0 0 1 0-3H7V5a1 1 0 0 1 1-1z" />;
const CHECK = <><circle cx="12" cy="12" r="9" /><path d="m8 12.5 3 3 5-6" /></>;
const TRASH = <path d="M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />;
const IMAGE = <><rect x="3" y="4.5" width="18" height="15" rx="2.5" /><circle cx="8.5" cy="9.5" r="1.7" /><path d="m21 16-5-5-8.5 8.5" /></>;
const STOP = <path d="M6 6l12 12M18 6 6 18" />;
const OPEN = <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />;

const GONE = ["{name} is in the Recycle Bin. Install brings it back from RomM.", "{name} is off this PC, in the Recycle Bin if you change your mind."];
let goneLine = 0;

async function uninstallRom(game: Game) {
  const saved = await emulatedGameSettings(game.id).catch(() => null);
  const paths = [saved?.romPath, ...(saved?.discs ?? []).map((disc) => disc.path)].filter((path): path is string => !!path);
  if (!paths.length) throw new Error(t("The game's file isn't on this PC"));
  await core<number>("rom_to_recycle_bin", { paths });
  await removeCustomGameFromAster(game.id);
  toast(t(GONE[goneLine++ % GONE.length], { name: game.name }), "good");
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
export function useCoreOptionItems(game: Game, inLibrary: boolean, close: () => void): { first: Item[]; last: Item[]; top: Item[]; mods: Item[]; end: Item[]; sheet: boolean } {
  const faceLabel = useFaceLabels();
  const completed = useCompletedOn(game.id);
  const { armed, arm, clear } = useArmed();
  const [busy, setBusy] = useState(false);
  // A RomM server title (not in the library yet) gets the sheet too: its Cancel left the page with the five tiles.
  const sheet = useFiveTiles(game) && (inLibrary || isRommServerGame(game));
  const running = useStore((state) => state.running.some((entry) => entry.id === game.id));
  const closing = useStore((state) => state.closing.includes(game.id));
  const storeInstall = useStore((state) => state.installs[game.id]);
  const rommInstall = useRommInstall(game.id);
  const install = storeInstall ?? rommInstall;
  const none = { first: [], last: [], top: [], mods: [], end: [], sheet: false };
  if (game.kind === "app" || game.site || isSteamUtility(game)) return none;
  const rom = isEmulatedGame(game);
  const steam = game.source === "steam" && inLibrary && (game.steamAppId ?? Number(game.sourceId)) > 0;
  const again = t("Press {button} again", { button: faceLabel("a") });
  // Core 2.0.0: Forge's Mods profile (and Play patched/original), src/eternal/forge/tile.tsx; in the sheet, `mods`.
  const forgeRows = inLibrary ? forgeOptionItems(game) : [];
  const first: Item[] = [
    ...(inLibrary ? [{ id: "core-game-settings", label: t("Game settings"), icon: SETTINGS, sub: t("Performance, launch options, controls"), chevron: true,
      run: () => openCoreGamePage("settings", game) }] : []),
    ...(steam ? [{ id: "core-dlc", label: t("DLC"), icon: DLC, sub: t("Add-ons you own, and the rest"), chevron: true, run: () => openCoreGamePage("dlc", game) }] : []),
    ...(sheet ? [] : forgeRows), // Aster mode: Forge's rows with Core's first ones
  ];
  const last: Item[] = inLibrary ? [
    { id: "core-mark-complete", label: t("Mark as complete"), icon: CHECK, checked: !!completed, sub: t("Moves it to the Complete tab"), run: () => void toggleComplete(game) },
  ] : [];
  const end: Item[] = [];
  if (rom && inLibrary && game.installed && !isRommServerGame(game)) {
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
  // 2.0.0: what left the page for Options.
  const top: Item[] = [];
  if (running && game.installed) top.push({ id: "core-close-game", icon: STOP, busy: closing,
    label: closing ? t("Closing…") : armed === "close" ? again : t("Close game"), sub: t("Ends {name}", { name: game.name }),
    run: () => {
      if (closing) return;
      if (armed !== "close") return arm("close");
      clear();
      close();
      void closeRunning(game.id);
    } });
  if (install && install.state !== "done" && !install.update) {
    top.push({ id: "core-cancel-download", icon: STOP, label: install.state === "canceling" ? t("Canceling…") : t("Cancel download"),
      sub: t("Stops it and frees the space"), busy: install.state === "canceling",
      run: () => { close(); if (isRommServerGame(game)) cancelRommGame(game); else askCancel(game); } });
    if (game.source === "steam") top.push({ id: "core-steam-downloads", icon: OPEN, label: t("Manage in Steam"), sub: t("Steam's own Downloads page"), chevron: true,
      run: () => { close(); void api.openSteamDownloads().catch((error) => toast(errorText(error), "warn")); } });
  }
  const mods: Item[] = forgeRows;
  const storeGame = game.managedInstall || game.source === "xbox" || game.source === "steam" || STORE_UNINSTALL.includes(game.source);
  if (!rom && game.installed && storeGame && !running) {
    end.push({ id: "core-uninstall", icon: TRASH, busy,
      label: armed === "uninstall" ? again : t("Uninstall"),
      sub: game.sizeBytes ? t("Frees {size}", { size: sizeText(game.sizeBytes) }) : t("Takes it off this PC"),
      run: () => {
        // Steam's own small dialog asks for itself; everything else takes a second press.
        if (game.source !== "steam" && armed !== "uninstall") return arm("uninstall");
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
  return { first, last, top, mods, end, sheet: true };
}

const ASTER_SUBS: Record<string, string> = {
  properties: "Files, name, launch options",
  artwork: "Cover, background and logo",
  theme: "Music on the game's page",
  curtain: "What shows while it starts",
  emulator: "This game's emulator settings",
  enhancements: "Texture packs and fixes",
};

/** The sheet's order (2.0.0, board T15Game); Aster mode and apps keep Aster's list as it is. */
export function coreOptionOrder<I extends Item>(core: ReturnType<typeof useCoreOptionItems>, list: I[], openLook: () => void): I[] {
  if (!core.sheet) return list;
  const by = new Map(list.map((item) => [item.id, item]));
  const pick = (id: string) => { const item = by.get(id); if (item) by.delete(id); return item ? [{ ...item, sub: item.sub ?? (ASTER_SUBS[id] ? t(ASTER_SUBS[id]) : undefined) }] : []; };
  const lookIds = ["artwork", "theme", "curtain"].filter((id) => by.has(id));
  lookIds.forEach((id) => by.delete(id));
  const look = lookIds.length ? [{ id: "core-look", label: t("Artwork and theme"), icon: IMAGE, sub: t("Artwork, game theme, launch curtain"), chevron: true, run: openLook } as I] : [];
  const coreIds = new Set([...core.first, ...core.last, ...core.top, ...core.mods, ...core.end].map((item) => item.id));
  for (const id of coreIds) by.delete(id);
  const settings = core.first.filter((item) => item.id === "core-game-settings") as I[];
  const dlc = core.first.filter((item) => item.id === "core-dlc") as I[];
  const rest = [...pick("favorite"), ...pick("home-pin"), ...pick("emulator"), ...pick("enhancements"), ...pick("properties")];
  return [...core.top as I[], ...settings, ...look, ...dlc, ...core.mods as I[], ...rest, ...[...by.values()],
    ...core.last as I[], ...core.end as I[]];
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
  const { chevron, checked } = item as { chevron?: boolean; checked?: boolean };
  return chevron && checked === undefined
    ? <svg className="core-option-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
    : null;
}

const mark = (hours: number, scale: number) => <span className="core-beat-mark" style={{ left: `${(hours / scale) * 100}%` }} />;

/** The full time to beat, at the top of the sheet (board T15Game): the three lengths, and where your hours sit. */
export function CoreOptionsHead({ game }: { game: Game }) {
  const times = useHltb(game);
  if (!times || !(times.main > 0 || times.extras > 0 || times.completionist > 0)) return null;
  const lengths: [string, number][] = [["Main", times.main], ["Main + extras", times.extras], ["Completionist", times.completionist]];
  const shown = lengths.filter(([, value]) => value > 0);
  const played = (game.playtimeMinutes || 0) / 60;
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
