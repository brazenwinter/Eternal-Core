// Core's own preferences, kept under settings.aster.eternal (the backend stores `aster` as free JSON,
// so no Rust change is needed). Defaults are Vonn's choices from the 1.0.0 tour (19 Dec 2026).
import { patchAster } from "../aster";
import { useStore } from "../store";
import type { PictureSettings } from "./emulation/pictureModel"; // Core 3.1.0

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
  /** 3.2.0 (board M32Anywhere): media, volume and search joined; a key missing from an older save reads as on, as drawn.
   *  Eternal fork: micMute (the microphone, not the output) and desktop (show_desktop / restore_core). */
  haAllow?: Record<"movie" | "sleep" | "launch" | "micMute" | "desktop", boolean>
    & Partial<Record<"media" | "volume" | "search", boolean>>;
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
  // Core 2.4.0: choices that lived only in the main window's page storage, which a Steam sign-out used to wipe
  // (system/pageChoices.ts; the old page-storage value is copied in once).
  /** First-run Setup is finished (store.ts setupDone(), setup/setupMark.ts). */
  setupDone?: boolean;
  /** Core Control: which traced body each pad is drawn with, by controller key (his red Wii Remote or the LEGO one). */
  padArt?: Record<string, string>;
  /** Activities: when each store update was first seen (update id → ms), and the time up to which notices are seen. */
  activityUpdatesSeen?: Record<string, number>;
  activityNoticesSeen?: number;
  /** Search: the last few searches that led somewhere. */
  recentSearches?: string[];
  /** Core 2.4.0: the version (RomM file id) a RomM game's tile shows, by game (romm/versions.ts groupKey), where he chose one. */
  rommVersions?: Record<string, number>;
  /** Core 2.4.0: a show's or film's own choices from X's Options in Streaming (streams/showPrefs.ts), by its Stremio id:
   *  autoplay of the next episode (unset: Settings' own), and a preferred add-on by name (unset: Preferred source's order). */
  streamShows?: Record<string, { autoplay?: boolean; source?: string }>;

  // Core 2.4.0 (build/2.4-blank, "Pages you left blank").
  /** Home: the Continue watching row from Stremio under the shelf. */
  homeContinue?: boolean;
  /** Boot: a short sound in time with the keyhole's beam. Off by default. */
  bootSound?: boolean;
  /** Picture in picture's corner, kept apart for Home (Core in front) and over a game. Null: Core's choice. */
  pipCorners?: { home?: "top-left" | "top-right" | "bottom-left" | "bottom-right"; game?: "top-left" | "top-right" | "bottom-left" | "bottom-right" } | null;
  /** Core 3.3.0 (W2): the place he chose for picture in picture with Home + the left stick outside games, as shares of the
   *  free room across and down the screen (0 to 1). Null: its corner. A corner chosen with X clears it. */
  pipSpot?: { x: number; y: number } | null;
  /** Core 2.4.0: the Music tab's source (music/source.ts), moved out of the window's own storage, which a sign-out could
   *  clear (2.3.0 tour). null: not chosen yet (YouTube Music when it's signed in, else files). */
  musicSource?: "local" | "youtubeMusic" | null;
  /** Core 2.5.0: Settings › Audio › "Use the controller's mic when plugged in" (a USB DualSense's mic becomes the default
   *  recording device while it's in; system/mic.ts, src-tauri/src/eternal/mic.rs). */
  controllerMic?: boolean;
  /** Core 2.5.0: how many rounds of new shortcut defaults (controls/map.ts SHORTCUT_DEFAULT_ROUNDS) his saved table has had
   *  added, so one he takes off stays off. */
  shortcutDefaults?: number;
  /** Core 2.5.0, Core Control: the last few bindings chosen, newest first, for the picker's Recent group (with the game they
   *  were chosen for, when there was one). */
  controlRecent?: { value: string; game?: string | null }[];
  /** Core 3.0.0: which controller a shared id is, as he answered "Which controller is this?" (and 8BitDo pads found by name,
   *  by their ids), keyed as src-tauri/src/eternal/pads.rs `learned_key`. Rust reads it too. */
  padIdentities?: Record<string, string>;
  /** Core 3.0.0: his controller pictures (from the pack he picked) instead of the drawings. */
  padPictures?: boolean;
  /** Core 3.0.0: what each DualSense back button copies, as he set it on the controller (`pl`, `pr`, `k3`, `k4`). */
  padBackLabels?: Record<string, string>;
  /** Core 3.0.0: a Wii Remote in his hand gives a small buzz in Core's menus. */
  wiimoteBuzz?: boolean;
  /** Core 2.5.0: the Jarvis widget's Home page, at most six of the entities he labels "Core" in Home Assistant (ids), in his
   *  order. Empty: the first six he labelled (jarvis/hubRules.ts widgetTiles). */
  jarvisHomeTiles?: string[];
  /** Core 2.5.0 (voice item 8): he pressed Not now on the one-time "Let Jarvis hear you" card, so it doesn't show again
   *  (controls/VoicePanel.tsx). Settings › Audio › Core's own listening still offers the download. */
  voiceCardLater?: boolean;
  /** Core 3.0.0 (Tour25Apps, X › Move to section): apps he moved to another section by hand (app id → section). Unset: the
   *  section Core picks from the app's name (apps/appsRules.ts sectionOf). */
  appSections?: Record<string, string>;
  /** Core 3.0.0: keep the last 30 seconds ready while a PC game plays, for Home + left stick up (ingame/clip.rs). Off by
   *  default: it records all the time, so it has its own switch (Settings › Controllers › Capture). */
  clipLast30?: boolean;
  /** Core 3.0.0 (emulation item 6): the games whose hardcore achievements switch is on (game ids). Every other game plays
   *  without hardcore, so loading a state and rewinding work (src-tauri/src/eternal/emu_launch.rs). */
  hardcoreGames?: string[];
  /** Core 3.3.0 (board T25Cheats): the games with a cheat on that RetroAchievements' hardcore forbids (game ids). Their hardcore
   *  stays off until every cheat is off again (emu_launch.rs `hardcore_wanted`). */
  cheatGames?: string[];
  /** Core 3.3.0: the games whose "Turn on cheats for this game?" he answered with Turn on, asked once for each. */
  cheatsAsked?: string[];
  /** Core 3.3.0: Settings › Emulation › Game patches by themselves (PCSX2, RPCS3, Xenia, and xbased's for each game). Off: only when he asks. */
  emuPatches?: boolean;
  /** Core 3.3.0 (board T25Systems): a game both MAME and FinalBurn Neo have shows once; this is his pick from X (the game's
   *  name, arcadeTwins.ts twinKey → "arcade" or "fbneo"). Unset: the copy on this PC, else the one he played last. */
  arcadeWith?: Record<string, string>;
  /** Core 3.3.0 (3.2.0 tour E2, board Tour32Tabs): the consoles whose page shows only the games on this PC (X › Only on this
   *  PC, saved for each console). Off, the default: every game, the ones on this PC first. */
  consoleOnlyHere?: string[];
  /** Core 3.0.0 (emulation item 9): Settings › Emulation › Console startup screens: PS2's BIOS screen, and GameCube's when
   *  his own IPL.bin is in Dolphin's folder. Off: games start straight away. */
  consoleIntros?: boolean;
  /** Core 3.0.0 (emulation item 17): Settings › Emulation › Wii Remote in Wii games: a remote that's on through the DolphinBar
   *  plays as a real Wii Remote (with its Nunchuk). Off: a controller always plays as the Wii Remote. */
  wiiRealRemote?: boolean;
  /** Core 3.0.0 (M3Jarvis): games whose held Select goes to the game (their Core Control page says so); Jarvis is Home + Select
   *  there. Read by Rust (control/mod.rs) for the game in front. */
  selectForGame?: string[];
  /** Core 3.3.0 (T25MouseMode): the games whose Options say "Mouse mode when it opens" (game ids). Read by Rust (mouse_mode.rs). */
  mouseOnOpen?: string[];
  /** Core 3.3.0: "Pause the game under the Control Center" (Settings › Control Center). Off: the game plays on behind it. Read by
   *  Rust (aster_guards.rs). */
  pauseUnderPanel?: boolean;
  /** Core 3.5.0: Aster 1.3's Aster Vision, per game (a game's id to true). Off for every game; even switched on, only where
   *  the shared anti-cheat check says clear (anticheat.rs). Read by Rust (aster_guards.rs `aster_vision`). The row per game
   *  comes with drawing 50. */
  asterVision?: Record<string, boolean>;
  /** Core 3.5.0: Aster 1.3's automatic Windows sign-in and lock on leaving Gaming Mode (console_logon.rs). Off until he turns it
   *  on; Rust refuses to turn sign-in on without it (aster_guards.rs `windows_sign_in`). The row comes with drawing 52. */
  windowsSignIn?: boolean;
  /** Core 3.5.0 (drawing 50): games whose Aster Vision is held off for a minute while Core measures the frame rate without it,
   *  the first time it is switched on for them. Read by Rust (aster_guards.rs `aster_vision_chosen`). */
  asterVisionHeld?: string[];
  /** Core 3.5.0 (drawing 50): the one-minute comparison per game, once done ("pending" until then, "skipped" when Core
   *  couldn't read the frame rate). Its presence also means the question was asked for that game. */
  asterVisionChecked?: Record<string, "pending" | "skipped" | { before: number; after: number; at: number }>;
  /** Core 3.5.0 (drawing 51): Windows sign-in's two followers, each only with `windowsSignIn` on (console_logon.rs). */
  windowsSignInAfterSleep?: boolean;
  windowsLockOnLeave?: boolean;
  /** Core 3.1.0 (emulation item 1): Settings › Emulation › Saves follow you. Each game's own save goes between this PC and
   *  RomM before play and after quit (src-tauri/src/eternal/saves/). Off until he turns it on; turning it on makes the
   *  restore point of every emulator's saves first. Read by Rust. */
  saveSync?: boolean;
  /** Core 3.1.0 (emulation items 7, 19, 21): Emulation graphics' Core rows (Made for this TV, Console look, Black frames, Less
   *  delay), for all consoles, one profile and one game (emulation/pictureModel.ts; read at launch by eternal/picture.rs). */
  picture?: PictureSettings;
  /** Core 3.1.0 (M31Guitar): his guitar's whammy and tilt, for Guitar Hero II only (`gh2`) or every guitar game (`all`), and
   *  which of the two the page edits (`scope`). Read by Rust (eternal/guitar.rs) when Guitar Hero II starts. */
  guitar?: import("./control/guitar/guitarModel").GuitarSettings;
  /** Core 3.2.0 (M32Mics): his order of mics ("dji", "dualsense", "id:<Windows id>"); empty: the clip-on, then the DualSense,
   *  then the usual mic (src-tauri/src/eternal/mic_order.rs). */
  micOrder?: string[];
  /** Core 3.2.0 (M32Mics): "Always use this one": the Windows id of the mic he picked, which wins over the order. */
  micPick?: string | null;
  /** Core 3.2.0 (M32Party): turn friends down in a Discord call while he talks to Jarvis and while Jarvis answers (the
   *  Discord card's switch in Control Center). On by default. */
  partyTurnDown?: boolean;
  /** Core 3.2.0 (M32Party): each friend's own volume as he last set it in Core (Discord user id → 0 to 200), put back once
   *  per call when Discord's own copy differs (party/party.ts). */
  partyVolumes?: Record<string, number>;
  /** Core 3.2.0 (board M32Lights): Settings › Home Assistant › Lights that follow the game. A scene (or lights at one level) for
   *  games and one for films, only after sunset unless `afterSunset` is off, the room back as it was at the end, one line on
   *  the TV, and a game's own scene from its Options (game id → choice; null: no change for that game). lights/lightsRules.ts. */
  homeLights?: import("./lights/lightsRules").LightsSettings;
  /** Core 3.2.0 (3.1.0 tour P4, board Tour31Steam; his default "overlay fully off"): Settings › Library › Steam › Steam's
   *  overlay. Off: Core keeps Steam's in-game overlay off while Gaming Mode is on (steam_quiet.rs). On: Steam's own value. */
  steamOverlay?: boolean;
  /** Core 3.2.0 (P3, P4): his yes once to quiet restarts: Core may restart Steam in the background, only with nothing running,
   *  to give it Core's settings (set by his first press of "Restart Steam quietly"). */
  steamQuietRestart?: boolean;
  /** Core 3.2.0 (board M32Jarvis): Jarvis's Today cards he answered "Not this one" to (keys from jarvis/todayRules.ts), so he
   *  never brings them up again. Newest last, at most 300. */
  jarvisNotThis?: string[];
  /** Core 3.4.0 (his 3.3.0 tour 22): games he said he's near the end of (Options › Near the end; keys from todayRules'
   *  finishKey), so Jarvis may call them close to finishing without story achievements. */
  jarvisNearEnd?: string[];
  /** Core 3.4.0 (tour 37): how many friends may join through Parsec (guests are players 2 to 4), 1 to 3. Kept in Core. */
  parsecGuests?: number;
  /** Core 3.4.0 (build notes, the dated log): a switch per kind (games, achievements, music, musicHistory, jarvis); every
   *  kind is on until turned off. The log itself stays on this PC (dated_log.rs). */
  datedLog?: Partial<Record<"games" | "achievements" | "music" | "musicHistory" | "jarvis" | "shows" | "sports", boolean>>;
  /** Core 3.2.0 (V1, Ways to watch X › Use this service first): the debrid service ("Real-Debrid" …) whose ways lead the list
   *  and give the Best match; empty: every service the same. A name only. */
  streamServiceFirst?: string;
  /** Core 3.3.0 (board T25Install, "Core remembers the last drive you used"): the Steam library picked last on the install sheet. */
  installSteamLibrary?: string;
  /** Core 3.3.0 (board T25FriendsChat): Friends › Steam › Notifications › A friend starts a game. Off at first; the other
   *  four switches are Aster's own (steamFriendNotify). */
  steamFriendStarts?: boolean;
  /** Core 3.5.0 (tour 14, board T34Xbox): Settings › Accounts › Xbox messages in Core. Off until he turns it on: the way in
   *  isn't official (xbox_messages.rs). */
  xboxMessages?: boolean;
  /** Core 3.5.0 (board T34Xbox): an offline Xbox friend's row says the last game they played. On at first. */
  xboxLastPlayed?: boolean;
  /** Core 3.5.0 (tour 2, drawing 61): how adult games look in the library: Show, Cover the picture, or Hide. Starts on
   *  Show (his "Lock it in", 28 Dec 5:37 PM). His three rules hold in all three (src/eternal/adult/). */
  adultLook?: "show" | "cover" | "hide";
  /** His own mark per game (game id: adult or not), from the game's Options. Always wins over what Core found. */
  adultMarks?: Record<string, boolean>;
  /** Keep from friends: Steam, Discord and Xbox don't show an adult game to friends. On at first (his 6:07 PM words). */
  adultKeepFromFriends?: boolean;
  /** Games he left Discord open for (the game's Option "Leave Discord open"). */
  adultLeaveDiscordOpen?: string[];
  /** Steam app ids Core itself made private; switching off undoes only these, never one he made private himself. */
  adultSteamPrivateByCore?: number[];
  /** Core 3.3.0 (S1, Tour32TwoScreens): DS, 3DS and Wii U games on the TV and the monitor under it. Read by Rust (two_screen_games.rs). */
  twoScreens?: boolean;
  twoScreensDs?: boolean;
  twoScreens3ds?: boolean;
  twoScreensWiiU?: boolean;
  /** Swap screens: the lower screen on the TV (DS and 3DS; Wii U always keeps the GamePad below). */
  twoScreensSwap?: boolean;
  /** A game's own choice (game id: on or off), from its Options; wins over the switches above. */
  twoScreensGames?: Record<string, boolean>;
  /** His pick for the lower screen (a screen id); empty: the screen under the TV, found by Core (two_screens.rs). */
  lowerScreen?: string;
  /** Core 3.3.0 (S3, Tour32Dock): the dock on the monitor; its pinned page ("": follows the TV) and its look. */
  dock?: boolean;
  dockPin?: "" | "home" | "game" | "stremio" | "music";
  dockLook?: "core" | "plain" | "game" | "jarvis";
  /** Core 3.4.0 (tour 24, board M34Emulation): the consoles whose page lists A to Z (X › Order); the others: last played first. */
  consoleOrderAz?: string[];
  /** Core 3.4.0 ("Best emulator settings for each game, picked during Warp"): the games (Core's game ids) where he turned
   *  the pick off on the game's Emulation graphics page; those start with the console's settings only. */
  bestSettingsOff?: string[];
  /** Core 3.4.0 (M34Groups): the channel groups he turned off ("<provider>|<group in lower case>"); favourites always stay. */
  liveTvGroupsOff?: string[];
  /** Core 3.4.0 (M34Steady): Settings › Stremio › Live TV › While you watch, four switches, all on at first. */
  liveTvBestByItself?: boolean;
  liveTvReconnect?: boolean;
  liveTvMatchTv?: boolean;
  liveTvKeepReady?: boolean;
  /** Core 3.4.0 (M34Live): what Core learned from watching each channel (by its key, never its address), his picks for a game
   *  (game key → channel key) and the channels he said show the wrong game (game key → keys, with when it ends). */
  liveTvLearned?: Record<string, import("./livetv/bestMatch").Learned>;
  liveTvPicked?: Record<string, string>;
  liveTvWrong?: Record<string, { keys: string[]; until: number }>;
  /** Core 3.4.0 (M34Score, M34Tip, M34Wait): his teams ("nba:pistons"), the notice before their games (minutes, 0 off), one
   *  notice a night for the rest of the NBA, the notice over a game ("small" or "off"), the score at the top, the games whose
   *  score he hid, and how long the score waits for the picture (seconds; by channel too). */
  scoreTeams?: string[];
  scoreNoticeMinutes?: number;
  scoreRestOfNba?: boolean;
  scoreOverGame?: "small" | "off";
  scoreAtTop?: boolean;
  scoreHidden?: string[];
  scoreDelay?: number;
  scoreDelayByChannel?: Record<string, number>;
  /** Core 3.4.0 (drawing 24, board M34Skip): Settings › Stremio › While you skip, Preview pictures (streams/skipStrip.tsx). */
  skipPreviews?: boolean;
  /** Core 3.5.0 (tour 26, drawing 60): Settings › Stremio › Live TV. The Live TV tab in Stremio; Sports (scores, games and
   *  their notices); the sports ("sport:basketball") and leagues ("league:nba") he hid; the channels he hid (key → its name,
   *  never its address). */
  liveTvTab?: boolean;
  liveTvSports?: boolean;
  liveTvSportsOff?: string[];
  liveTvHidden?: Record<string, string>;
  /** Core 3.5.0 (his 3.4.0 tour item 28): Core offered to move consoles still on old emulator copies, once, by itself. */
  coreMoveOffered?: boolean;
  /** Core 4.0.0 (M40Page, M40Setup): the size of everything on the monitor (1 = the drawings' sizes); room's setup writes it. */
  dockScale?: number;
  /** Core 4.0.0 (M40Strip, X on the monitor): news in the strip, as a full card when nothing is open, or off. */
  dockNews?: "strip" | "card" | "off";
  /** Core 4.0.0 (M40Strip): chat in the strip: messages to him (direct and mentions), all chat, or none. */
  dockChat?: "direct" | "all" | "off";
  /** Core 4.0.0 (M40Strip): the page a game opens on: the last used in that game, achievements or guides. */
  dockFirstPage?: "last" | "achievements" | "guide";
  /** Core 4.0.0 (M40Strip): the monitor's page he used last in each game (game id: page id). */
  dockLastPage?: Record<string, string>;
  /** Core 4.0.0 (play, M40Gauges): the port Core listens on for Forza's Data Out (any but 5200 to 5300); 0 turns the gauges off. */
  forzaPort?: number;
  /** Core 4.0.0 (play): the port the first numbers ever arrived on, so the "Turn on Data Out" step shows only until then. */
  forzaSeenPort?: number;
  /** Core 4.0.0 (play, M40Missable): missable achievements already warned about ("<game id>:<name>"), newest last. */
  missableSeen?: string[];
  /** Core 4.0.0 (M40Guide): where he was in each game's guide on the monitor (game id → guide page, part, offset). */
  guidePlace?: Record<string, { page: string; part: number; offset: number; at: number }>;
  /** Core 4.0.0 (M40Guide): what he read last per game on the monitor's Guide page, which it opens on. */
  guideLastKind?: Record<string, "ra" | "manual">;
  /** Core 4.0.0 (room slice, board M40Setup; dockScale above is the one size, set from setup/setupRules.ts DOCK_SCALES):
   *  where the monitor stands, its refresh after the set-up (60 or 120, never above), the
   *  monitors already set up (by id), dark during films (M40Light), and dimming together with the TV in the evening. */
  monitorSide?: "below" | "left" | "right";
  monitorHz?: number;
  monitorSetupDone?: string[];
  monitorFilmDark?: boolean;
  monitorEvening?: boolean;
  /** Core 4.0.0 (room slice, board M40Night): night mode (films, live TV, YouTube) and when it turns itself off (Unix ms). */
  nightMode?: boolean;
  nightModeOffAt?: number;
  /** Core 4.0.0 (tour 13): after a film or a game, the song that stopped for it carries on where it was (music/musicHold.ts). */
  musicResume?: boolean;
  /** Core 4.0.0 (tour 14, drawing 72): a skip fades the sound over a third of a second; the name changes at once. */
  musicFades?: boolean;
  /** Core 4.0.0 (tour 19, drawing 72): picture in picture's corner and size kept per game (by game id), and the one used
   *  last (`last`), which a new game starts with (media/pipGames.ts). */
  pipPlaces?: Record<string, { corner: "top-left" | "top-right" | "bottom-left" | "bottom-right"; size: "small" | "medium" | "large" }> | null;
  /** Core 4.0.0 (tour 19): which is louder while picture in picture plays over a game, per game: 0 the film, 100 the
   *  game, 50 both as they are (media/pipGames.ts). */
  pipBalance?: Record<string, number> | null;
  /** Core 4.0.0 (drawing 71): Stremio's "How long have you got?" pick, remembered. */
  stremioTimeFilter?: "any" | "30" | "60" | "film";
  /** Core 4.0.0 (drawing 71): X on the new rows: titles he said "Not this one" to, and finished titles "More like" mustn't start from (Stremio ids "movie:tt…"). */
  stremioNotThis?: { titles: string[]; bases: string[] };
  /** Core 4.0.0 (drawing 45 M35Skip): YouTube page, X › Skip sponsors (on at first), Also skip intros, outros and reminders. */
  youtubeSkip?: boolean;
  youtubeAlsoSkip?: boolean;
  /** Core 4.0.0 (drawing 44, version 1): Apps leaves Orbit; this switch puts it back (Settings › General). */
  appsInOrbit?: boolean;
  /** Core 4.0.0 (drawing 43): the YouTube page's last tab, and videos he said aren't of interest (id → when, kept 30 days at most). */
  youtubeTab?: "home" | "subscriptions" | "later" | "all";
  youtubeHidden?: Record<string, number>;
  /** Core 4.0.0 (his 3.5.0 tour 8, "Messages not integrated"): he chose about Xbox messages (turned them on or off, or "Not
   *  now" on the Xbox page's first row), so the page stops offering "Turn on messages". */
  xboxMessagesAsked?: boolean;
  /** Core 4.0.0 (tour 5): saved emulators whose program is gone that he told Health to forget ("Forget it"), by profile id. */
  healthForgotten?: string[];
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
  haAllow: { movie: true, sleep: true, launch: true, media: true, volume: true, search: true, micMute: false, desktop: false },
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
  setupDone: false,
  padArt: {},
  activityUpdatesSeen: {},
  activityNoticesSeen: 0,
  recentSearches: [],
  rommVersions: {},
  streamShows: {},
  homeContinue: true,
  bootSound: false,
  pipCorners: null,
  pipSpot: null,
  musicSource: null,
  controllerMic: true,
  shortcutDefaults: 0,
  controlRecent: [],
  padIdentities: {},
  padPictures: true,
  padBackLabels: {},
  wiimoteBuzz: true,
  jarvisHomeTiles: [],
  voiceCardLater: false,
  appSections: {},
  clipLast30: false,
  hardcoreGames: [],
  cheatGames: [],
  cheatsAsked: [],
  emuPatches: false,
  arcadeWith: {},
  consoleOnlyHere: [],
  consoleIntros: true,
  wiiRealRemote: true,
  selectForGame: [],
  mouseOnOpen: [],
  pauseUnderPanel: false,
  asterVision: {},
  windowsSignIn: false,
  asterVisionHeld: [],
  asterVisionChecked: {},
  windowsSignInAfterSleep: false,
  windowsLockOnLeave: false,
  saveSync: false,
  picture: {},
  guitar: {},
  micOrder: [],
  micPick: null,
  partyTurnDown: true,
  partyVolumes: {},
  homeLights: {},
  steamOverlay: false,
  steamQuietRestart: false,
  jarvisNotThis: [],
  jarvisNearEnd: [],
  parsecGuests: 3,
  datedLog: {},
  streamServiceFirst: "",
  installSteamLibrary: "",
  steamFriendStarts: false,
  xboxMessages: false,
  xboxLastPlayed: true,
  adultLook: "show",
  adultMarks: {},
  adultKeepFromFriends: true,
  adultLeaveDiscordOpen: [],
  adultSteamPrivateByCore: [],
  twoScreens: true,
  twoScreensDs: true,
  twoScreens3ds: true,
  twoScreensWiiU: true,
  twoScreensSwap: false,
  twoScreensGames: {},
  lowerScreen: "",
  dock: true,
  dockPin: "",
  dockLook: "core",
  consoleOrderAz: [],
  bestSettingsOff: [],
  liveTvGroupsOff: [],
  liveTvBestByItself: true,
  liveTvReconnect: true,
  liveTvMatchTv: true,
  liveTvKeepReady: true,
  liveTvLearned: {},
  liveTvPicked: {},
  liveTvWrong: {},
  scoreTeams: ["nba:pistons", "nba:timberwolves", "nba:76ers", "nfl:lions"],
  scoreNoticeMinutes: 10,
  scoreRestOfNba: true,
  scoreOverGame: "small",
  scoreAtTop: true,
  scoreHidden: [],
  scoreDelay: 60,
  scoreDelayByChannel: {},
  skipPreviews: true,
  liveTvTab: true,
  liveTvSports: true,
  liveTvSportsOff: [],
  liveTvHidden: {},
  coreMoveOffered: false,
  dockScale: 1,
  dockNews: "strip",
  dockChat: "direct",
  dockFirstPage: "last",
  dockLastPage: {},
  forzaPort: 5685,
  forzaSeenPort: 0,
  missableSeen: [],
  guidePlace: {},
  guideLastKind: {},
  monitorSide: "below",
  monitorHz: 0,
  monitorSetupDone: [],
  monitorFilmDark: true,
  monitorEvening: true,
  nightMode: false,
  nightModeOffAt: 0,
  musicResume: true,
  musicFades: true,
  pipPlaces: null,
  pipBalance: null,
  stremioTimeFilter: "any",
  stremioNotThis: { titles: [], bases: [] },
  youtubeSkip: true,
  youtubeAlsoSkip: false,
  appsInOrbit: false,
  youtubeTab: "home",
  youtubeHidden: {},
  xboxMessagesAsked: false,
  healthForgotten: [],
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
