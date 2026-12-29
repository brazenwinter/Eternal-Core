// Eternal's frontend layer, loaded once by a single import in src/main.tsx.
// Everything Eternal adds to the UI lives under src/eternal so upstream merges stay clean.
// See docs/eternal/LAYOUT.md for where new features go.
import "./theme.css";
import "./look/motion.css"; // Core 3.0.0: the motion tokens (look/motion.ts for code)
import "./ui/glass.css";
import { useStore } from "../store";
import { ETERNAL_DEFAULTS } from "./settings";
import { watchSteamController } from "./steamController";
import { watchPadPreferences } from "./devices/preferences";
import { watchRemap } from "./devices/remap";
import { watchWiimote } from "./devices/wiimote";
import { watchSteamTools } from "./devices/steam";
import { mountDevicesOverlay } from "./devices/Overlay";
import { watchLossless } from "./lossless/lossless";

// OLED black and the starfield: classes on <html>, kept in step with Settings › Appearance.
function applyOled() {
  const prefs = useStore.getState().settings?.aster?.eternal;
  document.documentElement.classList.toggle("core-oled", prefs?.oled ?? ETERNAL_DEFAULTS.oled);
  document.documentElement.classList.toggle("core-stars", prefs?.starfield ?? ETERNAL_DEFAULTS.starfield);
}
applyOled();
useStore.subscribe(applyOled);

watchSteamController();

// Shell: Core marks (or Aster's, in Aster mode), Orbit, the window icon. See src/eternal/shell/.
import "./shell/shell.css";
import { watchShell } from "./shell";
watchShell();

// Core 1.4.0: the Store tab's bag with Steam's mark (src/eternal/storefront/icon.tsx).
import { watchStoreIcon } from "./storefront/icon";
watchStoreIcon();

// Core 1.2.0, devices: controller preferences, the Wii Remote, Steam's switches, Lossless Scaling.
watchPadPreferences();
watchRemap(); // 1.3.0: button remapping for moving around Core
watchWiimote();
watchSteamTools();
watchLossless();
mountDevicesOverlay();

// Core 1.4.0 (motion): the LG TV, Warp's close and launchers, Canon Events (src/eternal/motion).
import { watchMotion } from "./motion";
watchMotion();
// Core 1.4.0: the performance overlay over games follows Select's pin, its level and look (perf/state.ts).
import { watchPerfOverlay } from "./perf/state";
if (!new URLSearchParams(location.search).get("overlay")) watchPerfOverlay();
// Core 1.4.0, the game page: HDR per game, and the box art region the library scan reads (src/eternal/game).
import { watchGameHdr } from "./game/hdr";
import { syncBoxArtRegion } from "./game/settingsRows";
watchGameHdr();
let boxArtRegionSent = false;
useStore.subscribe((state) => { if (!boxArtRegionSent && state.settings) { boxArtRegionSent = true; syncBoxArtRegion(); } });
// Core 1.4.0, Music: Apps › YouTube signs in from the phone, in the profile YouTube Music shares.
import { watchYouTubeTvSignIn } from "./music/youtubeTv";
watchYouTubeTvSignIn();
// Core 1.4.0: stream mode (Settings › Streaming): the TV, its sound, notices and sleep while Vibepollo streams.
import { watchStreamMode } from "./streaming/streamMode";
watchStreamMode();
// Core 1.4.0, Emulation: My sources' downloads carry on, and the emulator shortcuts are set again after a start.
import { watchSources } from "./emulation/sources";
import { watchEmulatorShortcuts } from "./emulation/emulators";
import "./emulation/emulation.css";
watchSources();
watchEmulatorShortcuts();
// Core 1.4.0, system: Health, the expanded Backup (with update night and the rollback guard's "started"), and the
// Home Assistant bridge. Each runs only as far as it's set up. See src/eternal/system/.
import { watchHealth } from "./system/health";
import { watchBackups } from "./system/backup";
import { watchHomeAssistant } from "./system/homeAssistant";
watchBackups();
watchHealth();
watchHomeAssistant();
// Core 1.4.0, media: the capture button, the Media page, picture in picture (src/eternal/media/).
import { watchMedia } from "./media";
watchMedia();
// Core 2.0.0, Forge: downloads into Activities, the 6-hourly update check, sessions for last known good (forge/).
import { watchForge } from "./forge/background";
watchForge();
// Core 2.0.0 (Mark II): Core Control's page route and its "Show my controllers to every program" switch.
import { watchCoreControl } from "./control";
watchCoreControl();
// Core 2.0.0, shell: Home twice flips between the game and Core, and Settings › Notifications travels with Core's
// settings into restore points (src/eternal/controls, src/eternal/activities).
import { watchHomeDoublePress } from "./controls/home";
import { watchNoticePreferences } from "./activities/backup";
watchHomeDoublePress();
watchNoticePreferences();
// Core 2.1.0, Emulation: every game's page put together ahead of time, installed or not (emulation/prescrape.ts).
import { watchPrescrape } from "./emulation/prescrape";
watchPrescrape();
// Core 2.1.0: the white box after a restart: a few looks at the bottom left of the page and the windows over it, logged.
import { watchWhiteBox } from "./shell/whiteBox";
watchWhiteBox();
// Core 2.1.0: Quick Resume follows Rust's suspended games and their notices (resume/api.ts; main window only).
import { watchResume } from "./resume/api";
watchResume();
// Core 2.2.0: a Steam Controller in Steam's Desktop layout (keys and mouse) counts as the controller (devices/steamKeys.ts).
import { watchSteamKeys } from "./devices/steamKeys";
watchSteamKeys();
// Core 2.3.0: Steam's own type for each Steam app (Tool, Application, …), so tools stay out of Quick Resume (steamTypes.ts).
import { watchSteamTypes } from "./steamTypes";
watchSteamTypes((listener) => useStore.subscribe((state, previous) => { if (state.games !== previous.games) listener(state.games); }),
  useStore.getState().games, () => useStore.setState((state) => ({ games: [...state.games] })));

// Core 2.2.0 (UI Tier 1): the session recap card after a game exits, and Jarvis's quiet word on launch and on
// an achievement (session/index.ts, jarvis/ambient.ts). Both listen to existing events; no upstream file changes.
import { watchSessionRecap } from "./session";
import { watchJarvisAmbient } from "./jarvis/ambient";
watchSessionRecap();
watchJarvisAmbient();
// Core 3.0.0 (M2): the page frame. Pages end at the bottom of the screen and carry no grey boxes; its stylesheet is kept
// after every page's own (look/frame.ts, look/frame.css).
import { mountFrame } from "./look/frame";
mountFrame();
// Core 3.0.0 (M4): one [motion] line per page opening on his PC (look/motionTrace.ts; sheets, Orbit, tabs and the Control
// Center trace their own moves).
import { watchMotionTrace } from "./look/motionTrace";
watchMotionTrace();
// Core 3.0.0: the stick shortcuts in games: the last 30 seconds' switch reaches Rust, the dial's page state (ingame/actions.ts).
import { watchIngame } from "./ingame/actions";
watchIngame();
// Core 3.1.0 (emulation item 1): after an emulated game stops its save goes up to RomM, when Saves follow you is on (saves/api.ts).
import { watchSaves } from "./saves/api";
watchSaves();
// Core 3.2.0 (M32Party, M32Reply): Discord mutes him while he talks to Jarvis and gives it all back after; each friend's kept
// volume; the conversation that last wrote to him, for "Reply …" (party/party.ts, party/reply.ts).
import { watchParty } from "./party/party";
import { watchReplies } from "./party/reply";
watchParty();
watchReplies();
// Core 3.2.0 (board M32Lights): the room follows a game or a film through Home Assistant, lights and scenes only (lights/).
import { watchLights } from "./lights/lights";
watchLights();
// Core 3.3.0 (boards T25Friends…): the Friends tab's name and icon, where Discord's openings land, "A friend starts a game".
import { watchFriends } from "./friends";
watchFriends();
// Core 3.3.0 (M1): YouTube Music's page and Home warmed a little after start, when no game runs (music/warm.ts).
import { warmMusicAtIdle } from "./music/warm";
warmMusicAtIdle();
// Core 3.3.0 (S1-S3, R3): the second screen, when there is one: which screen is the lower one, and its pieces coming back
// to the TV by themselves when it goes (screens/second.ts, screens/secondWatch.ts).
import { watchSecondScreen } from "./screens/secondWatch";
watchSecondScreen();
// Core 3.4.0 (M34Groups, M34Score, M34Tip): Live TV's list and guide read behind the scenes, his teams' scores and game notices.
import { watchLiveTvReady } from "./livetv/background";
import { watchScores } from "./livetv/scores";
watchLiveTvReady();
watchScores();
// Core 3.4.0 (M34Sharper): the YouTube trial's cost, one log line a minute beside the game that is running (perf/ytPicture.ts).
import { watchYtPicture } from "./perf/ytPicture";
watchYtPicture();
// Core 3.4.0 (build notes): Core's dated log, on this PC only (datedLog/watch.ts, eternal/dated_log.rs).
import { watchDatedLog } from "./datedLog/watch";
watchDatedLog();
// Core 3.5.0 (tour 2, drawing 61): adult games. The shared check follows the library, RomM's list and his marks; Steam's
// privacy and Discord/Xbox follow it while Keep from friends is on (adult/adult.ts, adult/friends.ts).
import { startAdult } from "./adult/adult";
startAdult();
