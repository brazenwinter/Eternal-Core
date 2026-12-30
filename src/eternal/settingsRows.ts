// Core's changes to Aster's Settings rows, applied in one place (views/Settings.tsx calls coreSettingsRows
// on the rows of the open section). Adds OLED black, the starfield and Home info to Appearance, and hides Spotify everywhere (Vonn: YouTube Music is the music service).
import { errorText, t } from "../i18n";
import { toast, useStore } from "../store";
import { xboxAgainRows } from "./accounts/xboxAgain"; // Core 3.3.0
import { xboxMessageRows } from "./friends/xboxRows"; // Core 3.5.0
import { directRows } from "./devices/directStores"; // Core 3.3.0
import { storeHidden } from "./storeSwitchRules"; // Core 3.3.0
import { eternalSettings, setEternal, type EternalSettings } from "./settings";
import { rommSignedIn, useCoreSecrets } from "./coreApi";
import { downloadRommPlatform, useRomm } from "./romm";
import { shellLookRows, shellTabRows } from "./shell/settingsRows";

import { coreDeviceRows } from "./devices/controllers";
import { libraryTabsLabel } from "./libraryTabs";

import { withMotionRows } from "./motion/settingsRows";
import { gameEmulationRows, gameLibraryRows } from "./game/settingsRows";
import { movedGamingHome, movedGamingRows, streamingRows } from "./streaming/settingsRows";
import { coreMarksOn } from "./shell/marks";
import { foundEmulatorRows, shortcutRows } from "./emulation/emulators";
import { sourceRows } from "./emulation/sources";
import { backupRows, healthRows, homeAssistantRows } from "./system/rows"; // Core 1.4.0
import { captureRows } from "./media/settingsRows"; // Core 1.4.0
import { mcpRows } from "./mcp/rows"; // Core 1.4.0 (Eternal): Settings › MCP
import { ingameRows } from "./ingame/settingsRows"; // Core 3.0.0
import { providerRows } from "./livetv/providers"; // Core 2.0.0: Live TV providers
import { preferredSourceLabel } from "./streams/PreferredSources"; // Core 2.0.0: Stremio's preferred source
import { customizingGame, openGameCustomizationPage } from "./game/customize"; // Core 2.1.0: Customization for one game
import { hdrRows } from "./game/hdr"; // Core 2.1.0: Keep HDR on
import { quickResumeRows } from "./resume/settingsRows"; // Core 2.1.0: Quick Resume
import { micRows } from "./system/micRows"; // Core 2.5.0: the controller's mic
import { withScreenRows } from "./screens/state"; // Core 3.3.0 (T25Screen)
import { dockSettingsRows } from "./screens/dock/dockRows"; // Core 4.0.0 (M40Strip): the monitor's three settings
import { runThroughRows } from "./controls/runThroughRow"; // Core 3.0.0: M5
import { forgeLegacyRows } from "./forge/legacyImport"; // Core 3.0.0 (R3): bring Forge Legacy's mods over again
import { emuFixRows } from "./emulation/emuFixes"; // Core 3.0.0: the small emulation fixes
import { pairRows, ps2Rows, saveRows } from "./saves/rows";
import { useSaves } from "./saves/api";
import { VERSIONS_FLOW } from "./emulation/emulatorVersions";
import { FOUR_K_FLOW } from "./perf/fourKRules"; // Core 3.4.0
import { versionState } from "./emulation/consoleModel"; // Core 3.1.0: saves, pairing, versions, PS2 card
import { readinessRows } from "./emulation/readiness"; // Core 3.1.0: Consoles, ready or what each lacks
import { lightsRows } from "./lights/lightsRows"; // Core 3.2.0 (board M32Lights)
import { adultSettingsRows } from "./adult/settingsRows"; // Core 3.5.0 (drawing 61)
import { SIMKL_FLOW, useSimkl } from "./streams/simkl"; // Core 3.4.0
import { forzaRows } from "./achievements/forzaRows"; // Core 4.0.0 (play, M40Gauges)
import { musicRows } from "./music/settingsRows"; // Core 4.0.0 (tour 13, 14)

type CoreRow =
  | { kind: "toggle"; id: string; label: string; detail?: string; value: boolean; set: (value: boolean) => void }
  | { kind: "button"; id: string; label: string; detail?: string; value?: string; icon?: "youtubeMusic"; run: () => void;
      choices?: CoreChoices }
  | { kind: "group"; label: string };

type AnyRow = { kind: string; id?: string; label?: string };
/** A drop-down; with `selectedOptions` and `keepOpen`, several ticks in one list (Aster's PanelChoice pattern). */
type CoreChoices = { selected: string; options: { id: string; label: string; disabled?: boolean }[]; choose: (value: string) => void;
  selectedOptions?: string[]; display?: string; keepOpen?: boolean };

import { seriesRows } from "./newgames/Series";
import { SPOTIFY_HIDDEN } from "./services";
export { SPOTIFY_HIDDEN };
const SPOTIFY_ROW = /^(acc-spotify|spotify-)/;
/** Aster's controller rows in System, which Settings › Controllers covers since 1.3.0. */
const SYSTEM_DEVICE_ROWS = new Set(["devices-none", "devices-connect", "pad-haptics", "setup-pad"]);

const HOME_INFO: [keyof EternalSettings, string][] = [
  ["homeHltb", "Time to beat"],
  ["homeAchievements", "Achievements"],
  ["homePlaytime", "Time played"],
  ["homeLastPlayed", "Last played"],
  ["homeCriticScore", "Critic score"],
  ["homeUserScore", "User score"],
  ["homeGenres", "Genres"],
  ["homeStore", "Store icon and name"],
  ["homeContinue", "Continue watching row"], // Core 2.4.0
];

const DENSITIES = [["sparse", "Sparse"], ["medium", "Medium"], ["rich", "Rich"]] as const;

/** Core 1.3.0: Home info's eight switches as one drop-down of ticks (A ticks, B closes). */
export function homeInfoRow(): CoreRow {
  const prefs = eternalSettings();
  const on = HOME_INFO.filter(([key]) => prefs[key] === true);
  const display = !on.length ? t("Nothing") : on.length === HOME_INFO.length ? t("Everything")
    : on.length <= 2 ? on.map(([, label]) => t(label)).join(", ") : t("{first} and {n} more", { first: t(on[0][1]), n: on.length - 1 });
  return { kind: "button", id: "core-home-info", label: t("Home info"), detail: t("The figures under the game's name on Home"), run: () => {}, choices: {
    selected: on[0]?.[0] ?? "", selectedOptions: on.map(([key]) => key), display, keepOpen: true,
    options: HOME_INFO.map(([key, label]) => ({ id: key, label: t(label) })),
    choose: (value) => {
      const entry = HOME_INFO.find(([key]) => key === value);
      if (entry) void setEternal({ [entry[0]]: !(eternalSettings()[entry[0]] === true) });
    },
  } };
}

function appearanceRows(): CoreRow[] {
  const prefs = eternalSettings();
  return [
    { kind: "toggle", id: "core-oled", label: t("OLED black"), detail: t("A pure black background, best on OLED screens."), value: prefs.oled,
      set: (oled) => void setEternal({ oled }) },
    // Core 1.3.0: the starfield's switch and its density in one drop-down.
    { kind: "button", id: "core-starfield", label: t("Starfield"), detail: t("Slow stars where the background is black. They hold still while a game or video plays."),
      run: () => {}, choices: {
        selected: prefs.starfield ? prefs.starfieldDensity : "off",
        options: [{ id: "off", label: t("Off") }, ...DENSITIES.map(([id, label]) => ({ id, label: t(label) }))],
        choose: (value) => {
          if (value === "off") return void setEternal({ starfield: false });
          if (DENSITIES.some(([id]) => id === value)) void setEternal({ starfield: true, starfieldDensity: value as EternalSettings["starfieldDensity"] });
        },
      } },
    homeInfoRow(),
  ];
}

function rommRows(setFlow: (flow: string) => void): CoreRow[] {
  const secrets = useCoreSecrets.getState().set;
  const url = eternalSettings().rommUrl;
  const { platforms, error, progress } = useRomm.getState();
  const signedIn = !!url && rommSignedIn(secrets); // 3.1.0: or paired by code
  const playable = platforms.filter((platform) => platform.console);
  const rows: CoreRow[] = [
    { kind: "group", label: "RomM" },
    { kind: "button", id: "core-romm-url", label: t("Server address"), value: url || undefined, detail: url ? undefined : t("Your RomM server"), run: () => setFlow("core:romm-url") },
    { kind: "button", id: "core-romm-username", label: t("Username"), value: secrets.includes("romm-username") ? t("Saved") : undefined, run: () => setFlow("core:romm-username") },
    { kind: "button", id: "core-romm-password", label: t("Password"), value: secrets.includes("romm-password") ? t("Saved") : undefined, run: () => setFlow("core:romm-password") },
  ];
  rows.push(...pairRows(setFlow)); // Core 3.1.0 (item 15): pair by code, then forget the password
  if (signedIn && error) rows.push({ kind: "button", id: "core-romm-status", label: t("Connection"), value: error, run: () => {} });
  if (signedIn && playable.length) rows.push({
    kind: "button", id: "core-romm-download", label: t("Download a console's games"),
    detail: progress?.running ? t("{done} of {total}", { done: String(progress.done), total: String(progress.total) })
      : t("Into Core's RomM folder, added to your emulation folders"),
    run: () => {},
    choices: {
      selected: "",
      options: playable.map((platform) => ({ id: String(platform.id), label: `${platform.name} (${platform.romCount})` })),
      choose: (value) => { const platform = playable.find((entry) => String(entry.id) === value); if (platform) void downloadRommPlatform(platform); },
    },
  });
  return rows;
}

/** Core 1.2.0 Live TV; Core 2.0.0: up to six providers, each with its list and guide (livetv/providers.tsx). */
function liveTvRows(setFlow: (flow: string) => void): CoreRow[] {
  return providerRows(setFlow) as CoreRow[];
}

/** Core 2.0.0 (owner's notes, 20 Dec): Stremio's next episode and the add-on tried first (src/eternal/streams). */
function stremioNextRows(setFlow: (flow: string) => void): CoreRow[] {
  const prefs = eternalSettings();
  return [
    { kind: "toggle", id: "core-autoplay-next", label: t("Play next episode automatically"),
      detail: t("Near the end of an episode, the next one counts down and plays. B keeps watching."),
      value: prefs.autoPlayNext, set: (autoPlayNext) => void setEternal({ autoPlayNext }) },
    // Core 2.2.0 (the 2.1.0 tour, T21Stremio): Ways to watch plays its Best match by itself.
    { kind: "toggle", id: "core-autoplay-best", label: t("Play the best match by itself"),
      detail: t("When you pick something to watch, Play best match counts down four seconds and plays. Any button stops it."),
      value: prefs.autoPlayBest, set: (autoPlayBest) => void setEternal({ autoPlayBest }) },
    { kind: "button", id: "core-preferred-source", label: t("Preferred source"),
      detail: prefs.streamSourceOrder.length ? t("The add-on tried first, for Ways to watch and the next episode")
        : t("Every add-on alike, FlixStreams last. Pick the one tried first."),
      value: preferredSourceLabel(prefs.streamSourceOrder) || undefined, run: () => setFlow("core:stremio-sources") },
    // Core 3.4.0 (drawing 24, board M34Skip): While you skip, Preview pictures.
    { kind: "toggle", id: "core-skip-previews", label: t("Preview pictures"),
      detail: t("A strip while you hold left or right. Pictures near you load first, and only while the film waits."),
      value: prefs.skipPreviews, set: (skipPreviews) => void setEternal({ skipPreviews }) },
    // Core 3.4.0 (Simkl, his yes 27 Dec): off until connected by a code on his phone (streams/SimklSheet.tsx); hidden
    // until Core has its own Simkl client_id (the build's CORE_SIMKL_CLIENT_ID or Credential Manager).
    ...(useSimkl.getState().configured ? [{ kind: "button" as const, id: "core-simkl", label: t("Simkl"),
      detail: useSimkl.getState().connected ? t("What you watch here shows in Nuvio, and Nuvio's saved places show here. The newer one wins.")
        : t("Connect with a code on your phone, so Core and Nuvio share what you've watched and where you stopped."),
      value: useSimkl.getState().connected ? t("Connected") : t("Off"), run: () => setFlow(SIMKL_FLOW) }] : []),
  ];
}

/** Core 1.4.0: the categories Settings shows. Core has Streaming and no Gaming Mode (its rows moved, see
 *  streaming/settingsRows.ts); Aster mode keeps Aster's list. */
export function coreCategories<C extends readonly [string, ...unknown[]]>(categories: readonly C[], core: boolean): C[] {
  // 2.0.0 (the 1.4.0 tour): Artwork, Game themes and the launch screens are one category in Core, "Customization".
  return categories.filter(([id]) => core ? id !== "gaming" && id !== "gameThemes" && id !== "devices" : id !== "streaming") // 3.3.0: Aster's Devices is Core's Controllers
    .map((entry) => core && entry[0] === "artwork" ? [entry[0], "Customization", ...entry.slice(2)] as unknown as C : entry);
}

/** 2.0.0: a route to a category Core folds into another (Game themes into Customization). */
export function coreCategoryRoute<T extends string>(category: T, rowId?: string): T {
  if (!coreMarksOn()) return category;
  if (category === "gaming") return (movedGamingHome(rowId) ?? "system") as T; // 3.3.0: Gaming Mode's rows, where they went in 1.4.0
  return category === "gameThemes" ? "artwork" as T : category === "devices" ? "controllers" as T : category; // 3.3.0: Devices is Controllers
}

/** 2.0.0: Customization, in Core: Aster's Artwork rows, then Game themes, then the launch (Warp, the launch sound's
 *  volume lives with the themes, closing launchers) and box art for emulated games. Each row leaves its old home. */
function artworkAndThemes<R extends AnyRow>(artwork: R[], themes: R[], setFlow?: (flow: string) => void): R[] {
  const group = (label: string) => ({ kind: "group", label } as unknown as R);
  const warp = withMotionRows("appearance", [] as R[]).filter((row) => row.id === "core-warp");
  const launchers = withMotionRows("gaming", [] as R[]).filter((row) => row.id === "core-close-launchers");
  const boxArt = (gameEmulationRows(setFlow) as unknown as R[]).filter((row) => row.id?.startsWith("core-boxart")); // 2.5.0: setFlow for the key
  return [
    ...artwork,
    ...(themes.length ? [group(t("Game themes")), ...themes] : []),
    group(t("Launch")), ...warp, ...launchers, ...(quickResumeRows() as unknown as R[]),
    ...(boxArt.length ? [group(t("Box art for emulated games")), ...boxArt] : []),
  ];
}

/** 2.1.0: Settings › Customization opened from a game's Options starts with that game's own three pages. */
function gameCustomizationRows(): CoreRow[] {
  const game = customizingGame();
  if (!game) return [];
  return [
    { kind: "group", label: game.name },
    { kind: "button", id: "core-game-artwork", label: t("Artwork"), detail: t("Cover, background and logo"), run: () => openGameCustomizationPage("artwork") },
    { kind: "button", id: "core-game-theme", label: t("Game theme"), detail: t("Music on the game's page"), run: () => openGameCustomizationPage("theme") },
    { kind: "button", id: "core-game-curtain", label: t("Launch curtain"), detail: t("What shows while it starts"), run: () => openGameCustomizationPage("curtain") },
  ];
}

/** `all`: every section's own rows, so Core can move Gaming Mode's rows to where they belong (1.4.0). */
export function coreSettingsRows<R extends AnyRow>(category: string, rows: R[], setFlow: (flow: string) => void, all?: Record<string, R[]>): R[] {
  let out = SPOTIFY_HIDDEN
    ? rows.filter((row) => !(row.id && SPOTIFY_ROW.test(row.id)) && !(row.kind === "group" && row.label === "Spotify"))
    : rows;
  const insert = (afterId: string, add: CoreRow[], before = false) => {
    const at = out.findIndex((row) => row.id === afterId);
    if (at < 0) { out = [...out, ...(add as unknown as R[])]; return; }
    const index = before ? at : at + 1;
    out = [...out.slice(0, index), ...(add as unknown as R[]), ...out.slice(index)];
  };
  if (category === "appearance") insert("dim-uninstalled", appearanceRows());
  if (category === "appearance") { insert("tabs", shellTabRows()); insert("core-oled", shellLookRows(), true); } // shell (1.2.0)
  // Settings › Controllers and Steam's switch in Gaming Mode (src/eternal/devices).
  // The Steam Controller switch moved from General to Controllers in 1.2.0.
  if (category === "controllers" || category === "gaming") out = [...out, ...(coreDeviceRows(category, setFlow) as unknown as R[])];
  if (category === "controllers") out = [...out, ...(captureRows(setFlow) as unknown as R[])]; // Core 1.4.0: capture
  if (category === "controllers") out = [...out, ...(ingameRows() as unknown as R[])]; // Core 3.0.0: the last 30 seconds, under Capture
  // Core 1.3.0: System keeps only system settings. Its controller rows (the list, pairing, DualSense haptics,
  // the controller as a mouse) live in Controllers, which already lists and pairs controllers; the Radeon
  // driver comes here from Video.
  if (category === "system") {
    const devices = t("Devices");
    out = out.filter((row) => !(row.kind === "group" && row.label === devices)
      && !(row.id && (SYSTEM_DEVICE_ROWS.has(row.id) || row.id.startsWith("device-"))));
    const after = out.some((row) => row.id === "update") ? "update" : "reset-guides";
    insert(after, coreDeviceRows("system", setFlow) as unknown as CoreRow[]);
    // Core 1.4.0: Health first, and Backup, expanded, just above Aster's own backup rows.
    out = [...(healthRows(setFlow) as unknown as R[]), ...out];
    const asterBackup = out.findIndex((row) => row.id === "backup-create");
    const at = asterBackup > 0 && out[asterBackup - 1].kind === "group" ? asterBackup - 1 : asterBackup;
    if (at >= 0) out = [...out.slice(0, at), ...(backupRows(setFlow) as unknown as R[]), ...out.slice(at)];
    else out = [...out, ...(backupRows(setFlow) as unknown as R[])];
    out = [...out, ...(runThroughRows() as unknown as R[])]; // Core 3.0.0 (M5): the controller run-through
  }
  // Core 1.4.0: Gaming Mode split up. Start-up and the idle pointer go to System, the Home button to Controllers,
  // Steam to Library, the streaming services to Streaming's own home.
  if (coreMarksOn() && all) {
    if (category === "system") out = [...movedGamingRows("system", all.gaming), ...out];
    if (category === "controllers") out = [...out, ...movedGamingRows("controllers", all.gaming, all.devices, setFlow)];
    if (category === "library") out = [...out, ...(coreDeviceRows("gaming", setFlow) as unknown as R[])];
    if (category === "streaming") out = streamingRows(all.gaming, setFlow);
  }
  if (category === "homeAssistant") out = [...out, ...(homeAssistantRows(setFlow) as unknown as R[])];
  if (category === "homeAssistant") insert("core-ha-how", lightsRows(setFlow) as unknown as CoreRow[]); // Core 3.2.0: lights that follow the game, its own group
  if (category === "mcp") out = [...out, ...(mcpRows() as unknown as R[])]; // Core 1.4.0 (Eternal): Settings › MCP
  if (category === "homeAssistant") insert("core-ha-jarvis-tiles", seriesRows(setFlow) as unknown as CoreRow[]); // Core 3.4.0 (board M33Series): Series you play
  // Core 1.4.0: the Library's tabs in any order (libraryTabs.tsx).
  if (category === "library") out = [...out, ...([{ kind: "button", id: "core-library-tabs", label: t("Library tabs"),
    detail: t("Put Steam, Favorites, VR, Complete, Installed and Other Stores in any order"),
    value: libraryTabsLabel(eternalSettings() as never) || undefined, run: () => setFlow("core:library-tabs") }] satisfies CoreRow[] as unknown as R[])];

  if (category === "video" && coreMarksOn()) out = withScreenRows(out); // 3.3.0 (T25Screen): the screen first, one place to choose it
  if (category === "video" && coreMarksOn()) out = [...out, ...(dockSettingsRows() as unknown as R[])]; // 4.0.0 (M40Strip): News, Chat, First page
  out = withMotionRows(category, out, setFlow); // 1.4.0: screensaver, Warp, Canon Events, LG TV, sleep, launchers (motion/settingsRows.ts)
  if (category === "emulation") out = [...out, ...(gameEmulationRows(setFlow) as unknown as R[])]; // 1.4.0: box art, save before closing
  // 2.0.0: Customization gathers its rows from Game themes, General (Warp), Gaming Mode (launchers) and Emulation (box art).
  if (coreMarksOn()) {
    if (category === "artwork" && all) out = artworkAndThemes(out, all.gameThemes ?? [], setFlow);
    if (category === "artwork") out = [...(gameCustomizationRows() as unknown as R[]), ...out]; // 2.1.0: opened from a game's Options
    if (category === "appearance") out = out.filter((row) => row.id !== "core-warp");
    if (category === "emulation") {
      const boxGroup = t("Box art");
      out = out.filter((row) => !row.id?.startsWith("core-boxart") && !(row.kind === "group" && row.label === boxGroup));
    }
  }
  if (category === "library") out = [...out, ...(gameLibraryRows() as unknown as R[])]; // 1.4.0: skip launchers
  if (category === "library") out = [...out, ...(adultSettingsRows(setFlow) as unknown as R[])]; // 3.5.0 (drawing 61): adult games, under Skip launchers
  if (category === "library") out = [...out, ...(directRows((error) => toast(errorText(error), "warn"), !storeHidden(useStore.getState().settings?.sources, "ubisoft")) as unknown as R[])]; // 3.3.0: Aster's direct downloads, a switch per store
  if (category === "library") out = [...out, ...(forgeLegacyRows() as unknown as R[])]; // 3.0.0: Forge Legacy's mods again (forge/legacyImport.ts)
  if (category === "emulation") {
    // Core 1.4.0: every emulator found on this PC after the set-up ones, then the shortcuts, RomM and My sources.
    const lastProfile = [...out].reverse().find((row) => row.id?.startsWith("emulator-profile-"))?.id ?? "emulation-library-setup";
    insert(lastProfile, foundEmulatorRows(setFlow) as unknown as CoreRow[]);
    out = [...out, ...(shortcutRows(setFlow) as unknown as R[]), ...(rommRows(setFlow) as unknown as R[]), ...(sourceRows(setFlow) as unknown as R[])];
    // Core 2.0.0: texture packs moved to each game's Forge page (src/eternal/forge/). The 16:9 switch (in Emulation
    // graphics) and its Widescreen Patches download stay here.
    out = out.filter((row) => row.id !== "emulation-textures-manage" && row.id !== "emulation-textures-download");
  }
  // 3.3.0: signing in to RetroAchievements is a row of Accounts; it isn't shown a second time here.
  if (category === "emulation" && coreMarksOn()) out = out.filter((row) => row.id !== "retro-achievements");
  if (category === "emulation") out = [...out, ...(emuFixRows() as unknown as R[])]; // Core 3.0.0: startup screens, Wii Remote in Wii games
  if (category === "emulation") { // Core 3.1.0: Saves follow you, the PS2 card, each installed emulator's last version (saves/rows.tsx)
    out = [...out, ...(saveRows() as unknown as R[]), ...(ps2Rows() as unknown as R[])];
    // Board M31Updates: one Emulators page (emulation/emulatorVersions.tsx) in place of a row under each emulator.
    if ((useSaves.getState().versions ?? []).length) out = [...out, { kind: "group", label: t("Emulators") } as unknown as R,
      { kind: "button", id: "core-emu-versions", label: t("Emulator versions"), detail: t("What each one runs, and what it can go back to"),
        value: versionsValue(), run: () => setFlow(VERSIONS_FLOW) } as unknown as R];
  }
  if (category === "emulation") out = [...out, ...(readinessRows(setFlow) as unknown as R[])]; // Core 3.1.0 (item 4): each console ready, or what it lacks
  if (category === "cinema") insert("shoulder-seek", stremioNextRows(setFlow)); // Core 2.0.0: next episode, preferred source
  if (category === "cinema") out = [...out, ...(liveTvRows(setFlow) as unknown as R[])];
  if (category === "video" && coreMarksOn()) insert("hdr", hdrRows()); // 2.1.0: Keep HDR on; 3.3.0: right under HDR
  if (category === "video") out = [...out, ...([{ kind: "button", id: "core-four-k", label: t("4K 120"), detail: t("The games you play most: what Core fills in, and what stays yours"), run: () => setFlow(FOUR_K_FLOW) }] satisfies CoreRow[] as unknown as R[])]; // Core 3.4.0 (board M34FourKGames)
  if (category === "video") out = [...out, ...(forzaRows() satisfies CoreRow[] as unknown as R[])]; // Core 4.0.0 (play, M40Gauges): the Forza gauges' port
  if (category === "center" && coreMarksOn()) out = [...out, ...([{ kind: "group", label: t("Games") }, { kind: "toggle", id: "core-pause-under-panel",
    label: t("Pause the game under the Control Center"), detail: t("The game stops while the Control Center is open, and goes on when it closes. Never with an anti-cheat."),
    value: eternalSettings().pauseUnderPanel === true, set: (pauseUnderPanel) => void setEternal({ pauseUnderPanel }) }] satisfies CoreRow[] as unknown as R[])]; // 3.3.0
  if (category === "audio") insert("system-microphone-volume", micRows(setFlow)); // 2.5.0: the controller's mic; 3.2.0: Microphones
  if (category === "accounts" && coreMarksOn()) insert("acc-xbox", xboxAgainRows() as unknown as CoreRow[]); // 3.3.0: every game bought
  if (category === "accounts" && coreMarksOn()) insert(out.some((row) => row.id === "core-xbox-again") ? "core-xbox-again" : "acc-xbox", xboxMessageRows() as unknown as CoreRow[]); // 3.5.0 (tour 14, T34Xbox): Xbox messages, off at first
  if (category === "accounts") {
    const itad = useCoreSecrets.getState().set.includes("itad-key");
    const ggdeals = useCoreSecrets.getState().set.includes("ggdeals-key"); // Core 1.3.0: key-site prices
    // Core 2.3.0: IsThereAnyDeal's sign-ups are paused until 2027, so Core no longer asks for its key; CheapShark gives the
    // prices. A key already stored keeps working, and its row stays so it can be changed or removed.
    // Core 2.4.0 (2.3.0 tour, his Q4; his 21 Dec call, no contact with gg.deals): no gg.deals key is asked for either; Buy's
    // Compare key sites opens gg.deals' page. A key already stored keeps its row, so it can be changed or removed.
    if (itad || ggdeals) out = [...out, ...([{ kind: "group", label: t("Prices") }, ...(itad ? [{ kind: "button" as const, id: "core-itad", label: "IsThereAnyDeal",
      value: t("Connected"), run: () => setFlow("core:itad-key") }] : []),
    ...(ggdeals ? [{ kind: "button" as const, id: "core-ggdeals", label: "gg.deals", value: t("Connected"), run: () => setFlow("core:ggdeals-key") }] : []),
    ] satisfies CoreRow[] as unknown as R[])];
    const clubName = eternalSettings().clubName.trim();
    out = [...out, ...([{ kind: "group", label: t("Retro Games Club") }, { kind: "button", id: "core-club-name", label: t("Your club name"),
      detail: clubName ? undefined : t("As the club's leaderboard shows it, to mark your rank and crowns. No sign-in."),
      value: clubName || undefined, run: () => setFlow("core:club-name") }] satisfies CoreRow[] as unknown as R[])];
  }
  if (category === "music") out = [...out, ...(musicRows() satisfies CoreRow[] as unknown as R[])]; // Core 4.0.0 (tour 13, 14): carry on after a film or a game; fades
  return out;
}

/** Core 3.1.0 (board M31Updates): the Emulator versions row's word: what waits or was taken back, else all up to date. */
function versionsValue(): string {
  const versions = useSaves.getState().versions ?? [];
  const waiting = versions.filter((row) => versionState(row, false) === "waiting").length;
  const back = versions.filter((row) => versionState(row, false) === "back").length;
  return waiting ? t("{n} waiting", { n: waiting }) : back ? t("{n} went back", { n: back }) : t("Up to date");
}
