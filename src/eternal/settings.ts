// Core's own preferences, kept under settings.aster.eternal (the backend stores `aster` as free JSON,
// so no Rust change is needed). Defaults are Vonn's choices from the 1.0.0 tour (19 Dec 2026).
import { patchAster } from "../aster";
import { useStore } from "../store";

export interface EternalSettings {
  /** Home hero: what shows under the title. */
  homePlaytime?: boolean;
  homeLastPlayed?: boolean;
  homeUserScore?: boolean;
  homeCriticScore?: boolean;
  homeGenres?: boolean;
  homeStore?: boolean;
  homeAchievements?: boolean;
  homeHltb?: boolean;
  /** Pure black canvas (with the starfield once it lands). Off = Aster's near-black dark theme. */
  oled?: boolean;
  /** Slow starfield behind the art, where black shows (Vonn's override of Aster's flat canvas). */
  starfield?: boolean;
  starfieldDensity?: "sparse" | "medium" | "rich";
  /** Start Steam in the background when a Steam Controller connects (it only works through Steam Input). */
  steamControllerStartsSteam?: boolean;
  /** RomM server address, as Vonn enters it (the username and password live in Windows' Credential Manager). */
  rommUrl?: string;
  /** Aster's own marks and look (its «a», the eye, its Activities pill) instead of Core's. Off by default. */
  asterMode?: boolean;
  /** Orbit: the focused tab opens into a pill with its name. Off = icons only. */
  showTabNames?: boolean;

  /** Vonn's name in the Retro Games Club, as the club's pages show it (no sign-in): marks his row, rank and crowns. */
  clubName?: string;

  /** Settings › Controllers (1.2.0): which buttons the prompts show; "auto" matches the controller in hand. */
  buttonPrompts?: "auto" | "xbox" | "playstation" | "nintendo";
  /** Confirm with the right face button (Nintendo's A) on pads Core reads as Nintendo pads. */
  nintendoSwap?: boolean;
  /** The DualSense light bar: the accent (Core crimson), a fixed colour, or off. */
  lightBar?: "accent" | "cyan" | "purple" | "white" | "off";
  lightBrightness?: "low" | "medium" | "high";
  /** Core reads a Wii Remote on a DolphinBar in mode 4 for moving around (let go while Dolphin runs). */
  wiimote?: boolean;
  /** Keep Steam away from the Wii Remote: the DolphinBar's ids in Steam's controller blacklist. */
  steamIgnoresWiimote?: boolean;
  /** The ids Core itself added to Steam's controller blacklist (the only ones it ever takes out). */
  steamBlacklistAdded?: string[];
  /** Core 1.3.0: per controller ("vendor:product", or "steam-input"), what each physical button does while
   *  moving around Core: button index (standard mapping) → Core action, or "none". Games aren't affected. */
  buttonMaps?: Record<string, Record<string, string>>;
  /** Games that Core scales with Lossless Scaling when their window is in front (game ids). */
  losslessGames?: string[];

  /** Emulation tab: list the RomM server's games that aren't on this PC (Sort and filter › Show). */
  rommServerGames?: boolean;
  /** Live TV: favourite channels (their keys), shown first in the guide. */
  liveTvFavourites?: string[];
  /** Live TV › Sports: pinned teams ("nba:celtics") and leagues ("nba"), whose games come first. */
  liveTvPinnedTeams?: string[];
  liveTvPinnedLeagues?: string[];

  // Core 1.4.0 (motion): boot, sleep, the screensaver, Warp, Canon Events and the LG TV (src/eternal/motion).
  /** The sleep animation before Core sleeps the PC (Settings › System). */
  sleepAnimation?: boolean;
  /** And before it shuts the PC down. */
  sleepAnimationShutdown?: boolean;
  /** Core's screensaver (the orb bounce) instead of Aster's trailers. */
  saverStyle?: "core" | "aster";
  saverClock?: "off" | "1" | "5";
  saverFinale?: boolean;
  saverNowPlaying?: boolean;
  /** Minutes before the screensaver dims (0 = never). */
  saverDim?: number;
  /** Minutes of screensaver before the TV turns off (0 = never; needs the LG TV). */
  saverTvOff?: number;
  /** Warp: Core's launch and close screens. Closing skips the game's "are you sure" prompts. */
  warp?: boolean;
  /** Close the EA app, Ubisoft Connect, Rockstar and Battle.net after the game they started ends. */
  closeLaunchers?: boolean;
  canonEvents?: boolean;
  canonTiers?: ("canon" | "core" | "events")[];
  canonQuietInGames?: boolean;
  /** The LG TV (Settings › Video). No secrets here: its pairing key lives in Credential Manager. */
  lgtv?: { address: string; name: string; mac?: string; input?: string; certificate?: string } | null;
  lgtvWake?: boolean;
  lgtvSleep?: boolean;
  /** Core 1.4.0 stream mode (Settings › Streaming), while Vibepollo streams this PC: Core leaves the TV alone (no power,
   *  input or picture changes), keeps sound off the TV, holds notices for Activities, and sleeps the PC after. */
  streamLeaveTv?: boolean;
  streamMuteTv?: boolean;
  streamHoldNotices?: boolean;
  streamSleepAfter?: boolean;
  /** Core 1.4.0: the order of a tab set's tabs (ids), as moved with Move this tab. */
  tabOrders?: Partial<Record<"emulation", string[]>>;
  /** Core 1.4.0: one shortcut scheme for every emulator (Select with a button; no quit combo). */
  emulatorHotkeys?: boolean;
  /** Core 1.4.0: the Wii Remote's IR camera moves a pointer in Core (needs a sensor bar or DolphinBar). */
  wiimotePointer?: boolean;
  /** Core 1.4.0, My sources: a game got from a source goes up to RomM too (the download card's switch starts here). */
  sourcesToRomm?: boolean;
  // Core 1.4.0, system (src/eternal/system).
  /** Health: problems also go to Activities (once a day each, never during a game or a stream). */
  healthNotices?: boolean;
  /** Health: the picture and the sound output as they should be (learned the first time, or kept with Y). */
  healthDisplay?: { name: string; width: number; height: number; hz: number; hdr: boolean | null } | null;
  healthSound?: { id: string; name: string } | null;
  /** Health: controllers Core has seen, by name, and when last (ms). */
  healthControllers?: Record<string, number>;
  /** Backup: a folder on the home server (empty = this PC), how many restore points to keep, and what goes in them. */
  backupFolder?: string;
  backupKeep?: number;
  backupSettings?: boolean;
  backupSaves?: boolean;
  backupArtwork?: boolean;
  /** The night of the last update-night save backup (YYYY-MM-DD). */
  backupLastNight?: string;
  /** Home Assistant: its address (the token lives in Credential Manager), what Core shares, what it may ask. */
  haUrl?: string;
  haShare?: Record<"playing" | "music" | "streaming" | "awake" | "controllers", boolean>;
  haAllow?: Record<"movie" | "sleep" | "launch" | "micMute" | "volume" | "desktop", boolean>;
  /** Core 2.0.0: entities the player controls from the Control Center's Entities widget (domain.object_id). */
  haEntities?: { entity: string; label: string }[];
  /** Core 1.4.0, capture: the capture button on (press: screenshot, hold: clip), and where captures go ("" =
   *  Videos › Captures, beside Game Bar's). */
  captureButton?: boolean;
  captureFolder?: string;
  /** Game Bar's own captures were offered to be turned off once (so the offer doesn't come back). */
  captureGameBarAsked?: boolean;
  /** Core 1.4.0 (Eternal), Settings › MCP: the MCP server for AI assistants on this PC. Off = not listening. */
  mcpEnabled?: boolean;
  /** Core 2.0.0, Settings › MCP › Allow changes: lets the agent call the MCP tools that change things
   *  (Forge writes, Core Control writes, Steam install, firewall screen). Off by default; the backend
   *  reads it on every call, so the switch takes effect at once. */
  mcpAllowWrites?: boolean;
  /** Core 2.1.0, Settings › MCP › Network access: the listener is open to the network (0.0.0.0) rather
   *  than loopback only (127.0.0.1). Off by default; the key is required either way. */
  mcpNetwork?: boolean;
  /** Core 2.0.0, Core Control: each game's choice ("core" Core Control, "steam" Steam Input, "direct" Game sees your
   *  controller); a game not listed uses Core Control unless Core falls back by itself (src-tauri/src/eternal/control). */
  controlGames?: Record<string, "core" | "steam" | "direct">;
  /** Players P1 to P4 in this order (controller keys as Core Control reports them); others follow as they connect. */
  controlPlayers?: string[];
  /** Settings › Controllers › Show my controllers to every program: Core hides nothing while this is on. */
  controlShowAll?: boolean;
  /** Core 2.0.0: a new notice drops out of the header from the clock, as part of Activities (off: Aster's corner banners). */
  noticesFromClock?: boolean;
  /** Core 2.0.0: a copy of Settings › Notifications (Aster keeps it in the page's own storage, aster.notificationPreferences),
   *  so it travels with Core's settings into restore points and comes back after a reset (activities/backup.ts). */
  noticePreferences?: string;
  /** Core 2.0.0: Live TV's providers' plain names, by slot (index 0 is provider 1); "" is an unused slot. Their
   *  addresses are Core secrets (livetv-playlist[-N], livetv-guide[-N]), never kept here. */
  liveTvProviders?: string[];
  /** Core 2.0.0: Stremio's add-ons by name, the first tried first (Ways to watch, Best match, Play next episode). Empty:
   *  every add-on equal and FlixStreams last (it came in for Live TV). Names only: add-on addresses can hold keys. */
  streamSourceOrder?: string[];
  /** Core 2.0.0: near the end of an episode, a Next episode card counts down and the next one plays. */
  autoPlayNext?: boolean;
  /** Core 2.1.0 (Vonn's 2.0.0 tour, "as many pages should be in HDR as possible"): Windows HDR goes on once when Core
   *  starts and stays on; nothing in Core turns it off again but a game set to HDR Off (src/eternal/game/hdr.ts). */
  keepHdrOn?: boolean;
  /** Core 2.1.0: Core Control's profile for each controller moves you around Core's menus too (src/eternal/control/uiRemap.ts). */
  controlMenus?: boolean;
  /** Core 2.1.0: Quick Resume (suspending games, and the game in front when Core sleeps the PC). Rust reads it too. */
  quickResume?: boolean;
  /** Core 2.1.0: games never suspended (ids); Rust reads it before every suspend (src-tauri/src/eternal/resume.rs). */
  neverSuspend?: string[];
  /** Core 2.2.0: Ways to watch counts four seconds down on its Best match, then plays it (streams/autoplay.ts). */
  autoPlayBest?: boolean;
  /** Core 2.2.0: which Home Assistant assistant answers when Y is held ("found": the one named Jarvis; "default": none
   *  is, so the house's preferred one; "chosen": picked in Settings › Home Assistant), and the assistants Home Assistant
   *  listed last, for that row's choices. Ids and names only. */
  haJarvis?: { id: string; name: string; how: "found" | "default" | "chosen"; choices: { id: string; name: string }[] } | null;
  /** Core 2.3.0: apps pinned in Apps' Pinned section (ids), in the order they were pinned. */
  appPins?: string[];
  /** Core 2.3.0: Settings › Controllers › Shortcuts. Combination (map.ts's comboKey, "view+x", "view+down@confirm", "r4") →
   *  what it does (a ShortcutId) and whether it works over games. null: Core's seven defaults (src/eternal/controls/shortcuts.ts). */
  shortcuts?: Record<string, { action: string; inGames: boolean }> | null;
  /** Core 2.3.0: Jarvis says his answers out loud in home's own voice (Home Assistant's text-to-speech, jarvis/voice.ts). */
  jarvisVoice?: boolean;
  /** Core 2.3.0: music fades out while Warp launches a game (motion/warpMusic.tsx); Y keeps it for one launch. */
  warpFadeMusic?: boolean;
  /** Core 2.3.0: the Discord widget's pins in his order (controlCenter/discordPins.tsx): a friend or group chat (the
   *  conversation's id), a server, a text or voice channel (with its server); each with the account it was pinned on.
   *  Ids and names only. */
  discordPins?: { kind: "friend" | "group" | "server" | "text" | "voice"; id: string; guild?: string; name: string; server?: string; avatar?: string; account?: string }[];
}

export const ETERNAL_DEFAULTS: Required<EternalSettings> = {
  homePlaytime: false,
  homeLastPlayed: false,
  homeUserScore: false,
  homeCriticScore: false,
  homeGenres: false,
  homeStore: false,
  homeAchievements: true,
  homeHltb: true,
  oled: true,
  starfield: true,
  starfieldDensity: "sparse",
  steamControllerStartsSteam: true,
  rommUrl: "",
  asterMode: false,
  showTabNames: true,

  clubName: "",

  buttonPrompts: "auto",
  nintendoSwap: false,
  lightBar: "accent",
  lightBrightness: "high",
  wiimote: true,
  steamIgnoresWiimote: false,
  steamBlacklistAdded: [],
  losslessGames: [],
  buttonMaps: {},

  rommServerGames: true,
  liveTvFavourites: [],
  liveTvPinnedTeams: [],
  liveTvPinnedLeagues: [],

  sleepAnimation: true,
  sleepAnimationShutdown: false,
  saverStyle: "core",
  saverClock: "1",
  saverFinale: true,
  saverNowPlaying: true,
  saverDim: 10,
  saverTvOff: 30,
  warp: true,
  closeLaunchers: true,
  canonEvents: true,
  canonTiers: ["canon", "core", "events"],
  canonQuietInGames: true,
  lgtv: null,
  lgtvWake: true,
  lgtvSleep: true,
  streamLeaveTv: true,
  streamMuteTv: true,
  streamHoldNotices: true,
  streamSleepAfter: false,
  tabOrders: {},
  emulatorHotkeys: true,
  wiimotePointer: true,
  sourcesToRomm: false,
  healthNotices: true,
  healthDisplay: null,
  healthSound: null,
  healthControllers: {},
  backupFolder: "",
  backupKeep: 10,
  backupSettings: true,
  backupSaves: true,
  backupArtwork: true,
  backupLastNight: "",
  haUrl: "",
  haShare: { playing: true, music: true, streaming: true, awake: true, controllers: true },
  haAllow: { movie: true, sleep: true, launch: true, micMute: false, volume: false, desktop: false },
  haEntities: [],
  captureButton: true,
  captureFolder: "",
  captureGameBarAsked: false,
  mcpEnabled: true,
  mcpAllowWrites: false,
  mcpNetwork: false,
  controlGames: {},
  controlPlayers: [],
  controlShowAll: false,
  noticesFromClock: true,
  noticePreferences: "",
  liveTvProviders: [],
  streamSourceOrder: [],
  autoPlayNext: true,
  keepHdrOn: true,
  controlMenus: true,
  quickResume: true,
  neverSuspend: [],
  autoPlayBest: true,
  haJarvis: null,
  appPins: [],
  shortcuts: null,
  jarvisVoice: true,
  warpFadeMusic: true,
  discordPins: [],
};

export function eternalSettings(): Required<EternalSettings> {
  return { ...ETERNAL_DEFAULTS, ...(useStore.getState().settings?.aster?.eternal ?? {}) };
}

export function useEternal<K extends keyof EternalSettings>(key: K): Required<EternalSettings>[K] {
  return useStore((s) => s.settings?.aster?.eternal?.[key] ?? ETERNAL_DEFAULTS[key]) as Required<EternalSettings>[K];
}

export function setEternal(change: Partial<EternalSettings>) {
  if (!useStore.getState().settings) return Promise.resolve(); // Core 2.0.0: never save before settings load
  const current = useStore.getState().settings?.aster?.eternal ?? {};
  return patchAster({ eternal: { ...current, ...change } });
}
