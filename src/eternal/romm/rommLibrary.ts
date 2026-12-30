// Core 1.2.0: every game on Vonn's RomM server in the Emulation tab (approved preview "RomM in Emulation",
// 19 Dec 2026, with his two changes: server games follow the library's own dimming for games not installed,
// and carry no "On your server" mark). Games not on this PC are tiles like any other game that isn't
// installed; Y on one (or Install on its page) downloads it into Core's RomM folder, which is one of
// Aster's emulation folders, so Aster's own scan then lists it and its button becomes Play.
// The tiles are kept in the store's `storeGames` so the game page (gameById) can open them.
//
// Core 1.3.0 (owner's tour, 19 Dec): a download goes into the game folder Aster's library refresh reads for its
// console (src-tauri/src/eternal/romm_target.rs), not Core's own folder, which the refresh never read; when the
// console's emulator isn't ready, one line says what to set up instead of downloading. The tile stays until the
// library really has the game to play, and there's one notice when it's ready. Titles are clean ("Devil's Third"),
// and art comes from Aster's own catalog by title and console (rommArt.ts).
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, type ReactNode } from "react";
import { create } from "zustand";
import { setEternal } from "../settings"; // 2.4.0: the Version he chose
import { chosenVersion, groupVersions, sameGameKey, versionLabel } from "./versions"; // 2.4.0: one tile per game
import { activityProgress, trackActivityTransfer } from "../../activityTransfers";
import { api } from "../../api";
import { emulatorPresets } from "../../emulator";
import { errorText, t } from "../../i18n";
import { refreshLibrary, toast, useStore } from "../../store";
import type { Details, Game, InstallProgress } from "../../types";
import { core, refreshCoreSecrets, rommSignedIn, useCoreSecrets } from "../coreApi";
import { eternalSettings, useEternal } from "../settings";
import { catalogIdOf, knownArt, knownExtraArt, requestArt } from "./rommArt";
import { supplyCoreDetails } from "../game/detailsHook";
import { setAlternateTitle } from "../game/plainTitle";
import { carryPickedRommArt, onPickedRommArt, pickedRommArt } from "../game/rommArt";
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed

export type ServerGame = {
  id: number; platformId: number; console: string; name: string; fileName: string; size: number | null;
  covers: string[]; /** 2.0.0: IGDB's screenshots RomM lists (romm.rs), the page's background until the catalog has one. */
  backgrounds?: string[]; year: string | null; summary: string | null; downloaded: boolean;
  /** 2.4.0: RomM's database match ("igdb:1234"), the file's regions and revision (romm.rs), for one tile per game. */
  matchId?: string | null; regions?: string[]; revision?: string | null;
  /** 3.1.0 (emulation item 3): RomM keeps it as several files (discs, tracks, a PS3 folder, updates, DLC), and how many. */
  multi?: boolean; files?: number | null;
  /** 3.5.0 (adult games, drawing 61): RomM's answer says adult (IGDB's "Erotic" theme or an ESRB "AO"), romm.rs. */
  adult?: boolean;
};
type Install = { id: number; console: string; state: "queued" | "downloading" | "done" | "error" | "canceled";
  received: number; total: number | null; error: string | null; file: string | null;
  /** 3.1.0: its updates and DLC, placed for the emulator or waiting and why (romm_files.rs). */
  note?: string | null };
/** What the console's emulator lacks for a game (Rust `romm::Missing`). */
type Missing = { kind: "emulator" | "format" | "folder"; emulator: string; name: string | null; extension: string; console: string };

/** "[core] romm …" in Core's log. Never the server's key, username or password. */
export function rommLog(message: string) {
  void api.log("info", `[core] romm ${message}`);
}

const PREFIX = "romm:";
export const isRommServerGame = (game: Pick<Game, "id"> | null | undefined) => !!game?.id.startsWith(PREFIX);
const romOf = (game: Pick<Game, "id">) => Number(game.id.slice(PREFIX.length));

export const useRommLibrary = create<{ games: ServerGame[]; tiles: Game[]; installs: Record<number, Install>; loading: boolean; error: string | null;
  /** Library files Core placed, by server game: its tile hides once the library lists a game from that file. */
  placed: Record<number, string>;
  /** 2.4.0: each tile's game (its group key) and every file of it, best first (versions.ts). */
  versions: Record<string, { key: string; files: ServerGame[] }> }>(
  () => ({ games: [], tiles: [], installs: {}, loading: false, error: null, placed: {}, versions: {} }));

function ready() {
  const secrets = useCoreSecrets.getState().set;
  return !!eternalSettings().rommUrl && rommSignedIn(secrets); // 3.1.0: or paired by code
}

function tileOf(game: ServerGame): Game {
  // The cover picked in the artwork picker first (1.4.0, game/rommArt.ts), then Aster's catalog cover (by title and
  // console), IGDB's public one after it.
  const picked = pickedRommArt(game.console, game.name);
  const covers = [...(picked ? [picked] : []), ...knownArt(game.console, game.name) ?? [], ...game.covers];
  // 2.0.0: the background and logo too, fetched at sync whether it's installed or not (rommArt.ts).
  const { hero, logo } = knownExtraArt(game.console, game.name);
  return {
    id: PREFIX + game.id, source: "custom", sourceId: "romm-" + game.id, name: game.name,
    art: { cover: covers, squareCover: covers, hero: hero.length ? hero : game.backgrounds ?? [], logo, icon: [] },
    playtimeMinutes: 0, favorite: false, hidden: false, installed: false, sizeBytes: game.size,
    emulationPlatform: game.console, releaseDate: game.year,
  };
}

/** Core 2.1.0: a catalog game's page facts (Rust `catalog_details`, eternal/boxart.rs). */
type CatalogDetails = { description: string | null; genres: string[]; developers: string[]; publishers: string[]; releaseDate: string | null;
  screenshots: string[]; backgrounds: string[]; logos: string[] };

/**
 * Core 2.1.0 (2.0.0 tour: "All metadata should be pre scraped no matter its install condition"): a server game's page,
 * before it's on this PC, has what an installed game's page has: the description, genres, who made it, when it came
 * out, screenshots, background and logo. They come from the catalog Core keeps on this PC, matched at library sync
 * (rommArt.ts), so the page fills at once; RomM's own summary and screenshots stand in where the catalog has none.
 */
async function serverPage(id: string): Promise<Details | null> {
  const game = useRommLibrary.getState().games.find((entry) => PREFIX + entry.id === id);
  if (!game) return null;
  const catalogId = catalogIdOf(game.console, game.name);
  const facts = catalogId ? await core<CatalogDetails | null>("catalog_details", { console: game.console, id: catalogId }).catch(() => null) : null;
  const { hero, logo } = knownExtraArt(game.console, game.name);
  const list = (values: string[] | undefined) => values?.length ? values : null;
  return {
    description: facts?.description ?? game.summary ?? null,
    genres: list(facts?.genres),
    developers: list(facts?.developers),
    publishers: list(facts?.publishers),
    releaseDate: facts?.releaseDate ?? game.year ?? null,
    screenshots: facts?.screenshots.length ? facts.screenshots : game.backgrounds ?? [],
    background: hero[0] ?? facts?.backgrounds[0] ?? game.backgrounds?.[0] ?? null,
    logo: logo.length ? logo : facts?.logos ?? [],
  };
}
supplyCoreDetails((id) => id.startsWith(PREFIX) ? serverPage(id) : undefined);

let refreshing: Promise<void> | undefined;
/** Reads the server's games (kept ten minutes by the backend unless `fresh`). */
export function refreshRommLibrary(fresh = false): Promise<void> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    if (!useCoreSecrets.getState().loaded) await refreshCoreSecrets();
    if (!ready()) { publish([]); return; }
    useRommLibrary.setState({ loading: true });
    try {
      const list = await core<ServerGame[]>("romm_games", { address: eternalSettings().rommUrl, refresh: fresh });
      // Core 3.2.0 (tour P6, the Emulation page took 237 ms to show): every visit asked the server again and re-published
      // the same list, which rebuilt every tile, replaced the store's whole storeGames and redrew the page. Unchanged, it
      // now stops here.
      if (publishedKey(list) !== lastPublished || !useRommLibrary.getState().tiles.length) publish(list);
      useRommLibrary.setState({ error: null });
    } catch (error) {
      useRommLibrary.setState({ error: errorText(error) });
    } finally {
      useRommLibrary.setState({ loading: false });
    }
  })().finally(() => { refreshing = undefined; });
  return refreshing;
}

/** What the last publish was made from (the server's list and his Version choices), to skip a publish that changes nothing. */
let lastPublished = "";
const publishedKey = (games: ServerGame[]) => `${JSON.stringify(games)}|${JSON.stringify(eternalSettings().rommVersions ?? {})}`;

function publish(games: ServerGame[]) {
  lastPublished = publishedKey(games);
  const previous = new Map(useRommLibrary.getState().tiles.map((tile) => [tile.id, tile]));
  // Every server game has a tile; it hides in useRommServerTiles once the library has the game to play
  // (1.2.0 hid it as soon as the file was in Core's folder, before Aster had listed it).
  // 2.4.0: one tile per game, not per file: RomM's regions and revisions of a game share it (versions.ts), his region
  // first unless he chose another under Version.
  const choices = eternalSettings().rommVersions;
  const versions: Record<string, { key: string; files: ServerGame[] }> = {};
  const shown: ServerGame[] = [];
  for (const [key, files] of groupVersions(games)) {
    const chosen = chosenVersion(files, choices[key]);
    versions[PREFIX + chosen.id] = { key, files };
    shown.push(chosen);
  }
  if (shown.length < games.length) rommLog(`library: ${games.length} files, ${shown.length} games (regions and revisions share a tile)`);
  // The same object for an unchanged game, so its memoised tile isn't drawn again.
  const tiles = shown.map((game) => {
    const tile = tileOf(game), old = previous.get(tile.id);
    setAlternateTitle(tile.id, game.fileName); // 2.4.0: clean art tries the English file name too (game/plainTitle.ts)
    return old && JSON.stringify(old) === JSON.stringify(tile) ? old : tile;
  });
  useRommLibrary.setState({ games, tiles, versions });
  onPickedRommArt(() => publish(useRommLibrary.getState().games));
  requestArt(games.map((game) => ({ console: game.console, title: game.name })), () => publish(useRommLibrary.getState().games));
  useStore.setState((state) => ({ storeGames: {
    ...Object.fromEntries(Object.entries(state.storeGames).filter(([id]) => !id.startsWith(PREFIX))),
    ...Object.fromEntries(tiles.map((tile) => [tile.id, tile])),
  } }));
}

/** 2.4.0: a server tile's other versions (regions, revisions), for its Options: one value row that steps through them. */
export function rommVersionChoice(game: Pick<Game, "id">): { label: string; count: number; next: () => void } | null {
  if (!isRommServerGame(game)) return null;
  const entry = useRommLibrary.getState().versions[game.id];
  if (!entry || entry.files.length < 2) return null;
  const at = Math.max(0, entry.files.findIndex((file) => PREFIX + file.id === game.id));
  const current = entry.files[at];
  return {
    label: versionLabel(current),
    count: entry.files.length,
    next: () => {
      const file = entry.files[(at + 1) % entry.files.length];
      rommLog(`version: ${current.name} on ${current.console} now shows ${versionLabel(file)} (${file.id})`);
      void setEternal({ rommVersions: { ...eternalSettings().rommVersions, [entry.key]: file.id } }).then(() => {
        publish(useRommLibrary.getState().games);
        // The open page follows the tile to its new version.
        if (useStore.getState().detailsId === game.id) useStore.setState({ detailsId: PREFIX + file.id });
      });
    },
  };
}

/** A title as both lists write it: no region or disc tags, no punctuation, no leading "The". */
function titleKey(name: string) {
  return name.replace(/\.[a-z0-9]{1,4}$/i, "").replace(/[([].*?[)\]]/g, " ").toLowerCase().normalize("NFD").replace(/\p{Mark}/gu, "")
    .replace(/^the\s+/, "").replace(/[^a-z0-9]+/g, "");
}

/** The ROM file a library game launches, lower case, when its launch line names one. */
function launchText(game: Game) {
  return JSON.stringify([(game as Game & { launch?: unknown; romPath?: unknown }).launch ?? "", (game as Game & { romPath?: unknown }).romPath ?? ""]).toLowerCase();
}

/** The library's playable game for a server game: one launching the file Core placed, else the same console and title. */
function playable(library: readonly Game[], console: string | null | undefined, names: string[], file?: string) {
  const keys = new Set(names.map(titleKey).filter(Boolean));
  const path = file ? JSON.stringify(file.toLowerCase()).slice(1, -1) : "";
  return library.find((game) => !isRommServerGame(game) && game.installed && !game.hidden && game.emulationPlatform === console
    && ((path && launchText(game).includes(path)) || keys.has(titleKey(game.name))));
}

/**
 * The Emulation tab's server tiles: on while "Games on your RomM server" is on (Sort and filter), and
 * active when the tab is. A tile stays until the library has that game installed and playable (by the file
 * Core placed, or the same console and title), so it never vanishes for an entry the tab doesn't show.
 */
const NONE: Game[] = [];
export function useRommServerTiles(enabled: boolean, active: boolean, emulated: readonly Game[]): Game[] {
  const shown = useEternal("rommServerGames") && enabled;
  const tiles = useRommLibrary((state) => state.tiles);
  const games = useRommLibrary((state) => state.games);
  const placed = useRommLibrary((state) => state.placed);
  const versions = useRommLibrary((state) => state.versions);
  useEffect(() => { if (active && shown) void refreshRommLibrary(); }, [active, shown]);
  // Core 4.0.0 (his 29 Dec Xbox 360 note): Emulation opened looks at every game's file (romGone.ts), so a game his script
  // sent to the server and deleted here gives its place back to this tile, with Install.
  useEffect(() => {
    if (!active || !enabled) return;
    void import("../emulation/romGone").then((gone) => { gone.watchGameFiles(); return gone.checkAllGameFiles(); })
      .catch(quiet("emulation", "the look at the game files didn't run"));
  }, [active, enabled]);
  return useMemo(() => {
    if (!shown || !tiles.length) return NONE;
    const ready = emulated.filter((game) => !isRommServerGame(game) && game.installed && !game.hidden);
    // 2.4.0: names compared the forgiving way too ("Pokémon Black Version" and "Pokemon - Black (USA)"), against every
    // version of the game, so a copy on this PC hides the server's tile whichever region it is.
    const local = new Set(ready.flatMap((game) => [game.emulationPlatform + "|" + titleKey(game.name), game.emulationPlatform + "|" + sameGameKey(game.name)]));
    // Core 3.2.0 (tour P6): one search over every launch line at once, and the server's games by id, in place of a pass
    // over every library game for every tile (tiles × games each time the page drew). The lines are joined with a
    // newline, which a JSON-escaped file name can't hold, so a match never spans two lines: the answers are the same.
    // Core 3.4.0 (N0505): one block of launch lines per console, and a name counts only where a path starts or a folder
    // ends just before it, so "Ms. Pac-Man.nes" no longer hides "Pac-Man.nes", nor one console's Tetris.zip another's.
    const launches = new Map<string, string>();
    for (const game of ready) launches.set(game.emulationPlatform ?? "", (launches.get(game.emulationPlatform ?? "") ?? "") + "\n" + launchText(game));
    const launched = (name: string, console: string | null | undefined) => {
      const text = launches.get(console ?? "");
      if (!text) return false;
      const wanted = JSON.stringify(name.toLowerCase()).slice(1, -1);
      return ["\\\\", "/", "\""].some((before) => text.includes(before + wanted));
    };
    const byId = new Map(games.map((game) => [PREFIX + game.id, game]));
    const onPc = (file: ServerGame) => local.has(file.console + "|" + titleKey(file.name)) || local.has(file.console + "|" + titleKey(file.fileName))
      || local.has(file.console + "|" + sameGameKey(file.name)) || local.has(file.console + "|" + sameGameKey(file.fileName))
      || launched(file.fileName, file.console);
    return tiles.filter((tile) => {
      const file = placed[romOf(tile)];
      if (file && launched(file, tile.emulationPlatform)) return false;
      const own = byId.get(tile.id);
      const all = versions[tile.id]?.files ?? (own ? [own] : []);
      return !all.some(onPc) && !local.has(tile.emulationPlatform + "|" + titleKey(tile.name));
    });
  }, [shown, tiles, games, placed, versions, shown ? emulated : NONE]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Core 4.0.0: the server's tile for a library game whose file just went (same console, the same title either way). */
export function serverTileFor(game: Game): Game | undefined {
  const keys = new Set([titleKey(game.name), sameGameKey(game.name)]);
  return useRommLibrary.getState().tiles.find((tile) => tile.emulationPlatform === game.emulationPlatform
    && (keys.has(titleKey(tile.name)) || keys.has(sameGameKey(tile.name))));
}

/** Emulation is set up at all (Aster's library exists and has an emulator). */
function emulationReady() {
  const aster = useStore.getState().settings?.aster;
  return !!aster?.emulation && !aster.emulation.libraryRemoved && !!aster.emulatorProfiles?.length;
}

const emulatorName = (preset: string) => emulatorPresets.find((entry) => entry.id === preset)?.name || preset || t("an emulator");

/** One line on what the console's emulator lacks, with Aster's real menu path. */
export function missingLine(missing: Missing) {
  const name = missing.name || emulatorName(missing.emulator);
  // Core 4.0.0: a file with no extension (an Xbox 360 package) read "doesn't open . files".
  if (missing.kind === "format" && !missing.extension)
    return t("{emulator} doesn't open this kind of file: pick one that does in Settings › Emulation", { emulator: name });
  if (missing.kind === "format")
    return t("{emulator} doesn't open .{ext} files: pick one that does in Settings › Emulation", { emulator: name, ext: missing.extension });
  // Core 3.4.0: the choice this pointed to is gone (upstream removed it); Core makes the folder when the console is set up.
  if (missing.kind === "folder")
    return t("{emulator} has no game folder yet, and Core couldn't tell where your games are kept: set up {console} in Settings › Emulation", { emulator: name, console: shortConsole(missing.console) });
  // Core 2.4.0: no emulator for the console at all. "RetroArch isn't ready" read as if RetroArch were broken.
  return t("No {console} emulator set up yet: pick one in Settings › Emulation", { console: shortConsole(missing.console) });
}

/** "Nintendo DS" → "DS", "Sony PlayStation 2" → "PlayStation 2" (the same rule as romm.rs short_console). */
export function shortConsole(name: string): string {
  const rest = name.replace(/^(Nintendo|Sony|Sega|Microsoft|SNK|NEC|Atari) /, "");
  return rest || name;
}

const jobs = new Map<number, ReturnType<typeof trackActivityTransfer>>();
let polling = false;

/** Y on a server tile, or Install on its page. */
export async function installRommGame(game: Game) {
  if (!isRommServerGame(game)) return;
  const rom = romOf(game);
  const current = useRommLibrary.getState().installs[rom];
  if (current && (current.state === "queued" || current.state === "downloading")) return;
  rommLog(`install ${rom}: asked for "${game.name}" (${game.emulationPlatform ?? "?"})`);
  try {
    if (!emulationReady()) {
      rommLog(`install ${rom}: emulation isn't set up`);
      return toast(t("Set up emulation in Settings › Emulation first, then install from RomM"), "warn");
    }
    let missing = await core<Missing | null>("romm_install", { address: eternalSettings().rommUrl, rom });
    // Core 3.4.0 (his "Retroarch has no game folder yet for SNES install"): the console's game folder is made and linked, then
    // the install is asked once more.
    if (missing?.kind === "folder" && game.emulationPlatform) {
      const { linkConsoleFolder } = await import("../emulation/coreSetup");
      if (await linkConsoleFolder(game.emulationPlatform)) {
        rommLog(`install ${rom}: game folder made for ${game.emulationPlatform}, asking again`);
        missing = await core<Missing | null>("romm_install", { address: eternalSettings().rommUrl, rom });
      }
    }
    if (missing) {
      rommLog(`install ${rom}: not started, ${missing.kind} missing (${missing.emulator || "emulator"})`);
      return toast(missingLine(missing), "warn");
    }
  } catch (error) {
    rommLog(`install ${rom}: refused: ${errorText(error)}`);
    return toast(errorText(error), "warn");
  }
  useRommLibrary.setState((state) => ({ installs: { ...state.installs,
    [rom]: { id: rom, console: game.emulationPlatform ?? "", state: "queued", received: 0, total: game.sizeBytes ?? null, error: null, file: null } } }));
  if (!jobs.has(rom)) jobs.set(rom, trackActivityTransfer({
    id: `core:romm:${rom}`, kind: "install", state: "queued", title: game.name, gameId: game.id,
    icon: "install-start", image: game.art.cover[0], secondary: t("Waiting to install…"),
    open: () => useStore.setState({ detailsId: game.id, overlay: null }),
    action: { kind: "cancel", run: () => cancelRommGame(game) },
  }));
  poll();
}

export function cancelRommGame(game: Pick<Game, "id">) {
  if (!isRommServerGame(game)) return;
  void core("romm_cancel", { rom: romOf(game) }).catch(quiet("romm", "a RomM download wasn't cancelled"));
}

// Core 3.4.0 (N0506): an install started while a tick is waiting asks for one more look, and a failed read tries again.
let pollAgain = false;
function poll() {
  pollAgain = true;
  if (polling) return;
  polling = true;
  let misses = 0;
  const tick = async () => {
    pollAgain = false;
    const list = await core<Install[]>("romm_installs").catch(() => null);
    if (!list) {
      if (++misses <= 5) { window.setTimeout(() => void tick(), 2000); return; }
      polling = false;
      return;
    }
    misses = 0;
    const finished: Install[] = [];
    useRommLibrary.setState({ installs: Object.fromEntries(list.map((install) => [install.id, install])) });
    for (const install of list) {
      const job = jobs.get(install.id);
      if (install.state === "queued" || install.state === "downloading") {
        job?.update({ state: install.state === "queued" ? "queued" : "running", secondary: install.state === "queued" ? t("Waiting to install…") : t("Downloading…"),
          progress: activityProgress(install.received, install.total, "bytes") });
        continue;
      }
      finished.push(install);
    }
    for (const install of finished) void settle(install);
    if (finished.length) await core("romm_clear_finished", { ids: finished.map((install) => install.id) }).catch(quiet("romm", "RomM's finished downloads weren't cleared"));
    if (pollAgain || list.some((install) => install.state === "queued" || install.state === "downloading")) window.setTimeout(() => void tick(), 1000);
    else polling = false;
  };
  void tick();
}

/**
 * Asks Aster's library refresh for one console's new games, without its own notices (Core says one thing
 * when the game is ready). Waits for a refresh that's already running. The number of games added.
 */
export async function scanConsoleQuietly(console: string): Promise<number> {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      // Core 4.0.0 (his 29 Dec Xbox 360 note): the console's games whose file is gone leave the library here too (the
      // start-up prune's own rule: only under a folder that is there), so a game sent to the server stops saying Play.
      const result = await invoke<{ added: number; partial: boolean; removed?: number }>("refresh_emulation_library",
        { scanId: crypto.randomUUID(), platforms: [console], prune: true });
      rommLog(`scan ${console}: ${result.added} added${result.removed ? `, ${result.removed} left (file gone)` : ""}${result.partial ? " (partial)" : ""}`);
      await refreshLibrary();
      return result.added;
    } catch (error) {
      const text = errorText(error);
      if (!/already running/i.test(text)) { rommLog(`scan ${console}: failed: ${text}`); throw error; }
      await new Promise((resolve) => window.setTimeout(resolve, 3000));
    }
  }
  rommLog(`scan ${console}: another scan kept running`);
  return 0;
}

/** A download that ended: Aster's refresh lists the game, the tile gives way to it, and an open page moves to it (Play). */
async function settle(install: Install) {
  const job = jobs.get(install.id);
  const tile = useRommLibrary.getState().tiles.find((entry) => entry.id === PREFIX + install.id);
  const name = tile?.name ?? t("The game");
  const done = () => { job?.finish(); jobs.delete(install.id); };
  if (install.state === "error") {
    done();
    rommLog(`install ${install.id}: download failed`);
    return toast(install.error ?? t("Couldn't download {name} from RomM", { name }), "warn");
  }
  if (install.state !== "done") { done(); return; }
  if (install.file) useRommLibrary.setState((state) => ({ placed: { ...state.placed, [install.id]: install.file! } }));
  job?.update({ state: "processing", secondary: t("Adding to your library…") });
  rommLog(`install ${install.id}: asking Aster's refresh for ${install.console}`);
  await scanConsoleQuietly(install.console).catch(() => 0);
  const found = playable(useStore.getState().games, install.console, [name], install.file ?? undefined);
  done();
  if (found) {
    rommLog(`install ${install.id}: ready to play as ${found.id}`);
    await carryPickedRommArt(install.console, name, found.id); // 1.4.0: the cover picked for the tile comes along
    // Its page moves to the library's own game (Play).
    if (useStore.getState().detailsId === PREFIX + install.id) useStore.setState({ detailsId: found.id });
    await refreshRommLibrary();
    // 3.1.0: one line about its updates and DLC, when it has any (placed, or waiting and where).
    if (install.note) rommLog(`install ${install.id}: ${install.note}`);
    return toast(install.note ? `${t("{name} is ready to play", { name })}. ${install.note}` : t("{name} is ready to play", { name }), "good", "installs", found.id);
  }
  // The file is in place but Aster didn't list it: the tile stays (Install tries the scan again, no download).
  rommLog(`install ${install.id}: file in place, but the library didn't list it`);
  toast(t("{name} is downloaded, but Aster's scan didn't add it. Check Settings › Emulation", { name }), "warn");
}

/** A server tile's download, as Aster's tiles read an install (the bar at the foot of the cover). */
export function useRommInstall(id: string | null | undefined): InstallProgress | undefined {
  const rom = id && id.startsWith(PREFIX) ? Number(id.slice(PREFIX.length)) : NaN;
  const state = useRommLibrary((library) => Number.isFinite(rom) ? library.installs[rom]?.state : undefined);
  const percent = useRommLibrary((library) => {
    const install = Number.isFinite(rom) ? library.installs[rom] : undefined;
    return install?.total ? Math.floor(Math.min(100, install.received * 100 / install.total)) : 0;
  });
  const received = useRommLibrary((library) => Number.isFinite(rom) ? library.installs[rom]?.received ?? 0 : 0);
  const total = useRommLibrary((library) => Number.isFinite(rom) ? library.installs[rom]?.total ?? 0 : 0);
  return useMemo(() => state === "queued" || state === "downloading"
    ? { id: id!, state: state === "queued" ? "pending" : "downloading", percent, downloaded: received, total } : undefined,
  // Only the whole percent redraws a tile; the bytes ride along.
  [id, state, percent]); // eslint-disable-line react-hooks/exhaustive-deps
}

type PageAction = { id: string; label: string; icon: ReactNode; primary?: boolean; progress?: number; busy?: boolean; run: () => void };

function megabytes(bytes: number) {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

/**
 * A server game's page: Install with its size; while it downloads, the progress on the button and
 * Cancel beside it. Achievements follow as on any page. Null for every other game.
 */
export function rommPageActions(game: Game, install: InstallProgress | undefined, icons: { download: ReactNode },
  showAchievements: (() => void) | null, achievementsIcon: ReactNode): PageAction[] | null {
  if (!isRommServerGame(game)) return null;
  const extra: PageAction[] = showAchievements ? [{ id: "achievements", label: t("Achievements"), icon: achievementsIcon, run: showAchievements }] : [];
  if (install) {
    const label = install.state === "pending" ? t("Waiting to install…")
      : install.total ? `${t("Downloading {n}%", { n: install.percent })} · ${t("{done} of {total}", { done: megabytes(install.downloaded), total: megabytes(install.total) })}`
      : t("Downloading…");
    return [{ id: "play", label, primary: true, icon: icons.download, progress: install.total ? install.percent : undefined, run: () => {} },
      { id: "cancel", label: t("Cancel"), icon: null, run: () => cancelRommGame(game) }, ...extra];
  }
  return [{ id: "play", label: game.sizeBytes ? `${t("Install")} · ${megabytes(game.sizeBytes)}` : t("Install"), primary: true, icon: icons.download,
    run: () => void installRommGame(game) }, ...extra];
}
