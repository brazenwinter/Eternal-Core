// One search for everything (Core 1.4.0, board T14Search): what each group finds. Games (your library,
// emulated games, RomM's server, Game Pass), apps, the stores, your music, films and series (Stremio's
// Cinemeta catalog, as the Streaming tab searches it), Settings, and one answer from Jarvis. Everything local
// answers at once; the stores and Cinemeta answer once typing pauses.
import type { Track } from "../../asterApi";
import { loadMusicFolders } from "../../components/controlCenterMusicCatalog";
import { musicFolders } from "../../homeMedia";
import { t } from "../../i18n";
import { gamePassGames, isCatalog, isGame, searchStores, useStore } from "../../store";
import { CINEMETA, getCatalog, type Meta } from "../../stremio";
import type { Game } from "../../types";
import { matches } from "../../util";
import type { SourceEntry } from "../emulation/sources";
import { useRommLibrary } from "../romm/rommLibrary";
import { coreSearchMatch } from "../search";
import { storeSearchList } from "./storeOwned"; // 3.0.0 (B6)
import { typoMatches } from "./typoRules"; // 4.0.0: forgiving search
import { isTauri } from "../../api";
import { core } from "../coreApi";
import { channelLine, type YtVideo } from "../youtube/rules";
import type { SettingsCategory as AsterCategory } from "../../settingsRoute";
/** Settings › Controllers and Settings › MCP are Core's own categories (Settings.tsx lists them; the route type predates them). */
export type SettingsCategory = AsterCategory | "controllers" | "mcp";

export type GroupId = "games" | "apps" | "store" | "music" | "watch" | "youtube" | "settings" | "sources" | "jarvis";
export const GROUPS: { id: GroupId | "all"; label: string }[] = [
  { id: "all", label: "All" }, { id: "games", label: "Games" }, { id: "apps", label: "Apps" }, { id: "store", label: "Store" },
  { id: "music", label: "Music" }, { id: "watch", label: "Watch" },
  { id: "youtube", label: "YouTube" }, // Core 4.0.0 (drawing 43): YouTube's own search, in Core's profile
  { id: "settings", label: "Settings" },
  // Files on the places he added in Settings › Emulation › My sources; the chip shows only when he has some.
  { id: "sources", label: "Sources" }, { id: "jarvis", label: "Jarvis" },
];

export type Found =
  | { group: "games" | "apps" | "store"; key: string; game: Game; detail: string; owned?: boolean }
  | { group: "music"; key: string; track: Track; title: string; detail: string; art?: string | null }
  | { group: "watch"; key: string; meta: Meta; detail: string }
  | { group: "youtube"; key: string; video: YtVideo; detail: string }
  | { group: "settings"; key: string; label: string; detail: string; category: SettingsCategory; row?: string }
  | { group: "sources"; key: string; entry: SourceEntry; detail: string };

const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
const hasWords = (text: string, query: string) => { const haystack = fold(text); return fold(query).split(" ").every((word) => haystack.includes(word)); };

/** Where a game comes from, in the few words its tile shows. */
export function gameDetail(game: Game): string {
  if (game.id.startsWith("romm:")) return t("On RomM");
  if (game.emulationPlatform) return [game.emulationPlatform.toUpperCase(), t("emulated")].join(" · ");
  if (isCatalog(game)) return "Game Pass";
  const source = game.source === "steam" ? "Steam" : game.source === "xbox" ? "Xbox" : game.source === "epic" ? "Epic" : game.source === "gog" ? "GOG"
    : game.source === "ea" ? "EA" : game.source === "custom" ? t("PC") : String(game.source);
  return [source, game.installed ? t("Installed") : t("Not installed")].join(" · ");
}

/** Games and apps on this PC, emulated, on RomM and on Game Pass: answers at once. */
export function localGames(query: string): { games: Found[]; apps: Found[] } {
  const state = useStore.getState();
  const text = query.trim();
  if (!text) return { games: [], apps: [] };
  const own = state.games.filter((game) => !game.hidden && (matches(game, text) || coreSearchMatch(game, text)));
  const seen = new Set(own.map((game) => game.id));
  const pass = gamePassGames(state.games, state.catalog).filter((game) => isCatalog(game) && !seen.has(game.id) && matches(game, text));
  pass.forEach((game) => seen.add(game.id));
  const romm = useRommLibrary.getState().tiles.filter((game) => !seen.has(game.id) && matches(game, text));
  // Installed and recently played first.
  const rank = (game: Game) => (game.installed ? 2 : 0) + (game.lastPlayed ? 1 : 0);
  // Core 4.0.0: a name typed with a typo still finds the game, after every plain match (never instead of one).
  romm.forEach((game) => seen.add(game.id));
  const typos = typoMatches([...state.games.filter((game) => !game.hidden && isGame(game)), ...useRommLibrary.getState().tiles], text, seen, rank);
  const games = [...own.filter(isGame).sort((a, b) => rank(b) - rank(a)), ...romm, ...pass, ...typos]
    .map((game): Found => ({ group: "games", key: game.id, game, detail: gameDetail(game) }));
  const apps = own.filter((game) => !isGame(game)).map((game): Found => ({ group: "apps", key: game.id, game, detail: t("App") }));
  return { games, apps };
}

/** The stores (Steam, Xbox). Core 3.0.0 (B6): games he owns stay in, as the library's copy marked Owned (storeOwned.ts). */
export async function storeGames(query: string): Promise<Found[]> {
  const found = await searchStores(query.trim()).catch(() => [] as Game[]);
  return storeSearchList(query, useStore.getState().games, found).map((hit): Found => ({ group: "store",
    key: `store:${hit.game.id}`, game: hit.game, owned: hit.owned, detail: hit.owned ? hit.detail.replace("In your library", t("In your library")) : hit.detail }));
}

let tracks: { key: string; list: Promise<Track[]> } | null = null;
/** Your own music (the folders in Settings › Music), read once a session. */
export async function music(query: string): Promise<Found[]> {
  const folders = musicFolders(useStore.getState().settings?.aster).map((folder) => folder.path);
  if (!folders.length) return [];
  const key = JSON.stringify(folders);
  // 4.0.0 (code check N0525): a read that failed is asked again next time, instead of hiding music from search until restart.
  if (tracks?.key !== key) {
    const mine: { key: string; list: Promise<Track[]> } = { key, list: loadMusicFolders(folders).then(({ items }) => items.flatMap((item) => item.local ? [item.local] : []))
      .catch(() => { if (tracks === mine) tracks = null; return []; }) };
    tracks = mine;
  }
  const list = await tracks.list;
  return list.filter((track) => hasWords([track.title, track.artist, track.album].filter(Boolean).join(" "), query)).slice(0, 30)
    .map((track): Found => ({ group: "music", key: track.path, track, title: track.title || track.path.split(/[\\/]/).pop() || track.path,
      detail: [track.artist, track.album].filter(Boolean).join(" · "), art: track.cover }));
}

/** Core 4.0.0 (drawing 43): videos YouTube's own search page finds, read in Core's own signed-in profile (youtube_lists.rs). */
export async function youtube(query: string): Promise<Found[]> {
  if (!isTauri) return [];
  const list = await core<YtVideo[]>("youtube_search", { query: query.trim() }).catch(() => [] as YtVideo[]);
  return list.map((video): Found => ({ group: "youtube", key: `yt:${video.id}`, video, detail: channelLine(video) }));
}

/** Films and series by name, from Cinemeta (Stremio's own catalog, no account needed). */
export async function watch(query: string): Promise<Found[]> {
  const search = async (type: "movie" | "series") => getCatalog(CINEMETA, { id: "top", type, extra: [{ name: "search" }] }, query.trim()).catch(() => [] as Meta[]);
  const [movies, series] = await Promise.all([search("movie"), search("series")]);
  const year = (meta: Meta) => meta.releaseInfo || (meta.year ? String(meta.year) : "");
  return [...movies.slice(0, 12), ...series.slice(0, 12)].sort((a, b) => Number(hasWords(b.name, query)) - Number(hasWords(a.name, query)))
    .map((meta): Found => ({ group: "watch", key: `${meta.type}:${meta.id}`, meta,
      detail: [meta.type === "series" ? t("Series") : t("Movie"), year(meta)].filter(Boolean).join(" · ") }));
}

/** The settings people look for, by name and by the words they'd use. */
const SETTINGS: [label: string, category: SettingsCategory, row?: string, words?: string][] = [
  ["Accent colour", "appearance", undefined, "color theme crimson"], ["OLED black", "appearance", "core-oled", "dark background"],
  ["Starfield", "appearance", "core-starfield", "stars background"], ["Manage tabs", "appearance", "tabs", "orbit order hide"],
  ["Home info", "appearance", "core-home-info", "hero playtime achievements"], ["Show seconds", "appearance", "show-seconds", "clock time"],
  ["Screensaver", "appearance", "ambient", "idle"], ["Trailers on Home", "appearance", "trailers"],
  ["Refresh library", "library", "rescan", "scan games"], ["Hidden games", "library", "hidden-games"],
  ["Manage installed games", "library", "installed-games", "uninstall disk space"], ["Add a game manually", "library", "add"],
  ["Capture button", "controllers", "core-capture-button", "screenshot record clip share create"],
  ["Where captures go", "controllers", "core-capture-folder", "screenshots folder videos"],
  ["Game Bar's captures", "controllers", "core-capture-gamebar", "xbox game bar"],
  ["Controllers", "controllers", undefined, "gamepad pad dualsense xbox wii remote"], ["Control Center", "center", undefined, "widgets quick"],
  ["Emulation", "emulation", undefined, "emulators roms consoles"], ["RomM server", "emulation", "core-romm-url", "romm"],
  ["Music folders", "music", "music-folder", "songs library"],
  ["Equalizer", "music", "music-equalizer"], ["Stremio", "cinema", undefined, "streaming films series subtitles"],
  ["Live TV", "cinema", "core-livetv-playlist", "channels m3u guide"], ["Interface sounds", "audio", "sounds"],
  ["Background music", "audio", "interface-music"], ["Test speakers", "audio", "speakers", "surround"],
  ["Video", "video", undefined, "display resolution hdr refresh"], ["Start-up", "system", "startup-open", "gaming mode desktop mode shell startup sign-in"],
  ["Windows Game Bar settings", "controllers", "windows-game-bar"], ["Accounts", "accounts", undefined, "sign in steam xbox epic"],
  // 2.4.0: no gg.deals row either unless a key is already stored (his Q4), so neither is searchable
  ["Core updates", "system", "aster-update", "update version"], ["Windows Update", "system", "windows-update"],
  // Core 1.4.0 (Eternal): Settings › MCP
  ["MCP", "mcp", undefined, "mcp server ai assistants token endpoint loopback"],
  ["Enable MCP server", "mcp", "core-mcp-enabled", "mcp server ai"],
  ["Allow changes (MCP)", "mcp", "core-mcp-allow-writes", "mcp writes arming flag forge control"],
  // 3.3.0: Aster 1.2's new rows, and Core's own from this version.
  ["Keyboard layout", "appearance", "keyboard-layout", "azerty qwerty on-screen"], ["Accessibility", "appearance", "read-notices-aloud", "screen reader narrator nvda"],
  ["Internet", "system", undefined, "wi-fi wifi network"], ["Power and processor", "system", undefined, "power plan cpu"],
  ["Screen for Core and games", "video", "display-output", "display monitor tv"], ["Mouse and keyboard mode", "controllers", "core-shortcuts", "pointer cursor"],
  ["Pause the game under the Control Center", "center", "core-pause-under-panel", "stop suspend"], ["Controller drivers", "controllers", undefined, "hidhide vigembus xbox one 360 virtual"],
  ["Customization", "artwork", undefined, "artwork themes customize covers steamgriddb box art warp launch curtain soundbite"], ["Game themes", "artwork", "game-theme-home", "music themes"],
];

export function settings(query: string): Found[] {
  return SETTINGS.filter(([label, , , words]) => hasWords(`${label} ${words ?? ""}`, query)).slice(0, 12)
    .map(([label, category, row]): Found => ({ group: "settings", key: `${category}:${row ?? ""}:${label}`, label: t(label), category, row,
      detail: t("Settings") }));
}

/** Core 3.5.0 (drawing 54 T34Search): the Settings tab before typing, the rows named in `labels`, in that order. */
export function settingsByLabel(labels: readonly string[]): Found[] {
  return labels.flatMap((wanted) => SETTINGS.filter(([label]) => label === wanted).slice(0, 1))
    .map(([label, category, row]): Found => ({ group: "settings", key: `first:${category}:${row ?? ""}:${label}`, label: t(label), category, row,
      detail: t("Settings") }));
}
