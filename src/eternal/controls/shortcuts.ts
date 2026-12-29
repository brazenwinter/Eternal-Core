// Core 2.3.0: shortcuts (controls.md §3, board T22ControlMap). Core 3.0.0 (his map, signed off 22 Dec 2026 9:29 PM ET:
// "approved"; his words "Home button will be for shortcuts, select will be Jarvis button"; boards ScPage, ScHome, ScStick,
// ScLeft): Home is the shortcut key and Select is Jarvis's.
//
// The page never sees Home. Rust reads it for every pad, in Core and over games (src-tauri/src/eternal/home_keys.rs and
// shortcuts.rs), and tells this module what to run: "core-shortcut" (a Home + button shortcut from his table), "core-home"
// (Home went down, the strip, a paused chord), "core-home-stick" (Home + a stick over a game: the dial and the game's own
// shortcuts, run through the ingame worker's actions.ts), "core-jarvis-talk" (Select held over a game, or Home + Select).
// Select on Core's own screens is read here from input.ts: a tap opens Jarvis's page, holding it 0.6 s talks to Jarvis
// until it's let go. Select with another button does nothing on Core's screens (in a game it's the game's), except the
// stand-ins every pad has (View + ↑ is R3, View + ← / → are L1 / R1) and the small pads' − tap as L3.
import { create } from "zustand";
import { isTauri } from "../../api";
import { t } from "../../i18n";
import { dispatch, setCoreChord, setCoreViewAlone, type ChordInput, type CoreChordPhase } from "../../input";
import { gamesRunning, toast, useStore } from "../../store";
import { core } from "../coreApi";
import { kindOf } from "../control/menuMap";
import { eternalSettings, setEternal } from "../settings";
import { BUTTON_WORDS, comboProblem, comboWords, createRepeatGuard, defaultShortcuts, homeTable, HOME_ROUND, NO_STICK_CLICK, selectTalks, SHORTCUT_ACTIONS,
  SHORTCUT_REPEAT_MS, stickFor, stickShortcut, type ShortcutId } from "./map";
import { cancelSelectTalk, selectTalking, startSelectTalk } from "./selectTalk";

// ---- The shell's own actions ---------------------------------------------------------------------------------------------

export type ShellAction = "orbit" | "home" | "activities" | "activitiesPage" | "jarvis" | "jarvisPage" | "search" | "settings";
const shell: Partial<Record<ShellAction, () => void>> = {};
/** CoreControls registers what each shell action does (it holds App's navigation). */
export function registerShell(actions: Partial<Record<ShellAction, () => void>>) { Object.assign(shell, actions); }
export function runShell(action: ShellAction): boolean {
  const run = shell[action];
  if (!run) return false;
  run();
  return true;
}

// ---- Pads ---------------------------------------------------------------------------------------------------------------

type PadRef = { native?: { vendorId?: number | null; productId?: number | null; name?: string | null }; id?: string };
export function padKind(pad: PadRef): string {
  if (pad.native) return kindOf(pad.native.vendorId, pad.native.productId, pad.native.name);
  const id = pad.id ?? "";
  const vendor = /vendor:?\s*([0-9a-f]{4})/i.exec(id)?.[1];
  const product = /product:?\s*([0-9a-f]{4})/i.exec(id)?.[1];
  return kindOf(vendor ? parseInt(vendor, 16) : null, product ? parseInt(product, 16) : null, id);
}
/** A pad with no stick to click: a tap of View is its L3 (Orbit). Holding it is Jarvis, as on every pad (3.0.0). */
export const noStickClick = (pad: PadRef) => (NO_STICK_CLICK as readonly string[]).includes(padKind(pad));

/** Core 3.1.0: the kind of the pad in his hand, as far as Core knows (the last pad Select or Home was pressed on; Rust names the
 *  pad for Home). The shortcut list, the Home strip and the voice panel name its buttons (padButtons.ts). */
export const useHandPad = create<{ kind: string | null }>(() => ({ kind: null }));
export function noteHandPad(kind: string | null | undefined) {
  if (kind && useHandPad.getState().kind !== kind) useHandPad.setState({ kind });
}

// ---- The table ----------------------------------------------------------------------------------------------------------

export type ShortcutTable = Record<string, { action: ShortcutId; inGames: boolean }>;
const KNOWN = new Set<string>(SHORTCUT_ACTIONS.map((action) => action.id));

/** His shortcuts: what he set in Settings › Controllers › Shortcuts, or Core's defaults. A View combination (a table from
 *  before 3.0.0 that hasn't been moved to Home yet) is never used. */
export function shortcutTable(): ShortcutTable {
  const saved = eternalSettings().shortcuts;
  if (!saved || (eternalSettings().shortcutDefaults ?? 0) < HOME_ROUND) return defaultShortcuts();
  const out: ShortcutTable = {};
  for (const [combo, entry] of Object.entries(saved)) {
    // Core 3.1.0: Home + L3 (and Home + Start held) is the shortcut list's, so a row he saved there earlier is left out.
    if (KNOWN.has(entry.action) && !combo.split("@")[0].split("+").includes("view") && comboProblem(combo) !== "list") out[combo] = { action: entry.action as ShortcutId, inGames: !!entry.inGames };
  }
  return out;
}
export function saveShortcutTable(table: ShortcutTable | null) { return setEternal({ shortcuts: table, shortcutDefaults: HOME_ROUND }); }

// ---- Running a shortcut -------------------------------------------------------------------------------------------------

const log = (line: string, area = "shortcuts") => { void import("../../api").then(({ api }) => api.log("info", `[core:${area}] ${line}`)).catch(() => {}); };

/** Core 2.5.0 (his 2.4.0 tour: View + R2 skipped three songs): one run per shortcut per quarter second, from either reader. */
const repeatGuard = createRepeatGuard();


/** Runs one of Core's shortcut actions. `where`: "game" when Rust read it over a game. */
export async function runShortcut(id: ShortcutId, where: "core" | "game" = "core") {
  const at = performance.now();
  if (!repeatGuard(id, at)) { log(`${id} (${where}) again within ${SHORTCUT_REPEAT_MS} ms: not run twice`); return; }
  useShortcutCheck.getState().heard(id, where);
  log(`${id} (${where}) at ${Math.round(at)} ms`);
  try {
    switch (id) {
      case "pip": { const { corePipChord } = await import("../media/inputHooks"); corePipChord(); return; }
      case "jarvis": {
        // A Home shortcut he set for Jarvis: Rust tells the press, not the let-go, so Jarvis listens for a few seconds.
        const { startTalking } = await import("./VoicePanel");
        const since = performance.now();
        startTalking(() => performance.now() - since < GAME_TALK_MS);
        return;
      }
      case "lastGame": await switchToLastGame(); return;
      case "screenshot": case "record": {
        if (!isTauri) return;
        await core("capture_now", { kind: id === "record" ? "clip" : "shot", delayMs: 0 });
        return;
      }
      case "mute": if (isTauri) await core("shortcut_mute"); return;
      case "micMute": {
        // Core 2.5.0 (his "Add all three", 22 Dec): mutes the default recording device, which Discord and Xbox both use. The
        // command is the system slice's (src-tauri/src/eternal/mic.rs); if this build lacks it, say so in the log, nothing else.
        if (!isTauri) return;
        try {
          // Core 3.0.0 (ScInGame): a Core note under the clock says what the press did and how to undo it.
          const status = await core<{ muted: boolean }>("core_mic_mute_toggle");
          const combo = Object.entries(shortcutTable()).find(([, entry]) => entry.action === "micMute")?.[0];
          const again = combo ? comboWords(combo, BUTTON_WORDS) : "";
          toast(status?.muted ? (again ? t("Your mic is off · {press} turns it on", { press: again }) : t("Your mic is off")) : t("Your mic is on"), status?.muted ? "warn" : "info");
        }
        catch (error) {
          log(`micMute: Core's mic command didn't answer (${error instanceof Error ? error.message : String(error)}); nothing changed`);
          toast(t("Your mic didn't answer. Nothing changed."), "warn");
        }
        return;
      }
      // Play or pause (2.5.0 default View + R1, his yes to the 2.4.0 review's Question 4): the music engine's own action, which
      // plays or pauses YouTube Music, a file or a podcast; when nothing is loaded it falls through to the source toggle.
      case "previousTrack": case "nextTrack": case "playPause": {
        if (id === "playPause") { const { musicPlayPause } = await import("../music/player"); if (musicPlayPause()) return; }
        // 2.5.0: an episode in picture in picture takes Next (the next episode) before the music does.
        if (id === "nextTrack") { const { pipTakesNextTrack } = await import("../media/pipPlayer"); if (pipTakesNextTrack()) return; }
        // 3.4.0 (N1212): whatever the shared player has (YouTube Music too) takes Next and Previous, like the player bar's
        // buttons; a paused podcast or file left behind no longer wins over the song playing. The guess below is for nothing loaded.
        if (id !== "playPause") {
          const [{ player }, { playerHasSomething }] = await Promise.all([import("../music/player"), import("../music/playerEngine")]);
          if (playerHasSomething()) { if (id === "nextTrack") player.next(); else player.previous(); return; }
        }
        const [{ playerControl }, { useMusic }, { usePodcastPlayer }] = await Promise.all([import("../music/source"), import("../../music"),
          import("../music/podcastPlayer")]);
        const podcast = usePodcastPlayer.getState(), music = useMusic.getState();
        // Whatever plays now; else what's paused (a podcast, then files); else YouTube Music, which answers if it has a song.
        const source = podcast.playing ? "podcast" : music.playing ? "local" : podcast.episode ? "podcast" : music.index >= 0 ? "local" : "youtubeMusic";
        await playerControl({ source, shuffle: false, repeat: "off" }, id === "playPause" ? "toggle" : id === "nextTrack" ? "next" : "previous");
        return;
      }
      case "sleep": { const { sleepPc } = await import("../controlCenter/power"); await sleepPc(); return; }
      case "settings": runShell("settings"); return;
      case "fpsOverlay": { const { togglePerformancePin } = await import("../controlCenter/performance"); togglePerformancePin(); return; }
      case "quickSettings": case "controlCenter": dispatch("home"); return;
      case "activities": runShell("activities"); return;
      case "orbit": runShell("orbit"); return;
      case "home": runShell("home"); return;
    }
  } catch (error) {
    log(`${id} failed: ${error instanceof Error ? error.message : String(error)}`);
    toast(t("That shortcut didn't work this time."), "warn");
  }
}

/** Quick Resume's last game: suspends the one in front (when it can) and resumes the newest suspended other one.
 *  Core 3.0.0 (the plan's fix): the game in front is the newest one really playing (gamesRunning), never Aster's running
 *  list's last entry, which still holds a suspended game (so Home + X picked the game it should have resumed). */
async function switchToLastGame() {
  const { suspendedGames, resumeGame, suspendGame, canSuspend } = await import("../resume/api");
  const running = [...gamesRunning(useStore.getState())].sort((a, b) => b.startedAt - a.startedAt)[0]?.id;
  // The newest suspension that isn't the game in front (the list is newest first already; sorted here so it never depends on that).
  const other = [...suspendedGames()].sort((a, b) => b.suspendedAt - a.suspendedAt).find((game) => game.id !== running);
  if (!other) { toast(t("No other game is waiting in Quick Resume."), "info"); return; }
  if (running && canSuspend(running).ok) await suspendGame(running).catch(() => undefined);
  await resumeGame(other.id);
}

// ---- Select's chords on Core's screens (input.ts) ---------------------------------------------------------------------

/** The Shortcuts page's Check tab: the last presses Core heard, and who else did (his PC is the proof, the plan says). */
export type Heard = { at: number; what: string; where: "core" | "game"; also?: string };
export const useShortcutCheck = create<{ listening: boolean; heard: (what: string, where: "core" | "game") => void; log: Heard[];
  steamChordsOn: boolean; paused: boolean }>((set, get) => ({
  listening: false, log: [], steamChordsOn: false, paused: false,
  heard: (what, where) => {
    if (!get().listening) return;
    const also = get().steamChordsOn ? "Steam heard it too. Its switch is on." : undefined;
    set({ log: [{ at: Date.now(), what, where, also }, ...get().log].slice(0, 6) });
  },
}));

/** Over a game Core can't tell when a Home shortcut is let go: Jarvis listens this long. */
const GAME_TALK_MS = 6000;

/** One button joined or left a held View (Select). Exported for tests and the Wii Remote's reader. Core 3.0.0: Select's
 *  chords are no shortcuts any more; only the stand-ins every pad has, and a button joining a Select held for Jarvis lets
 *  Jarvis go. A back button alone (withView false) is read by Rust now, in Core too. */
export function chordEvent(phase: CoreChordPhase, button: ChordInput | undefined, held: readonly ChordInput[], withView: boolean) {
  if (!withView) return;
  if (phase === "press" && button) selectJoined(button);
  if (phase !== "press" || held.length !== 1) return;
  // Stand-ins every pad has (map.ts STAND_IN_CHORDS): View + ↑ is R3 (Activities; held, its page), View + ← / → L1 / R1.
  if (button === "up") { holdOrTap(() => runShell("activities"), () => runShell("activitiesPage")); return; }
  if (button === "left" || button === "right") dispatch(button === "left" ? "lb" : "rb");
}

/** A stand-in's hold: its second meaning at the map's 0.6 s, else its tap once let go. */
let standIn: { timer: number; tap: () => void; fired: boolean } | undefined;
function holdOrTap(tap: () => void, held: () => void) {
  if (standIn) window.clearTimeout(standIn.timer);
  const entry = { tap, fired: false, timer: 0 };
  entry.timer = window.setTimeout(() => { entry.fired = true; held(); }, 600);
  standIn = entry;
  const release = () => {
    window.removeEventListener("core:select-chord-end", release);
    if (standIn !== entry) return;
    window.clearTimeout(entry.timer);
    if (!entry.fired) entry.tap();
    standIn = undefined;
  };
  window.addEventListener("core:select-chord-end", release);
}

/** A button joined the View held for Jarvis. */
function selectJoined(button: ChordInput) {
  if (!selectTalking()) return;
  cancelSelectTalk();
  log(`Select joined by ${String(button)}: talk cancelled`, "jarvis");
}

// ---- Rust's Home events ------------------------------------------------------------------------------------------------

/** Home's press cue (input timing, G-motion.md: press to first movement 50 ms or less): the top bar's mark answers as Home
 *  goes down, before the Control Center opens on the let-go. Also the small strip of what the buttons do after 0.6 s. */
export const useHomeStrip = create<{ shown: boolean }>(() => ({ shown: false }));
function homeEvent(payload: { phase: string; show?: boolean }) {
  if (payload.phase === "down") { pressCue("home"); return; }
  if (payload.phase === "strip") { useHomeStrip.setState({ shown: !!payload.show }); return; }
  if (payload.phase === "paused") {
    useShortcutCheck.getState().heard("paused by Steam", "core");
    toast(t("Home shortcuts wait while Steam's own Home buttons are on. Settings › Controllers › Shortcuts can switch them off."), "warn");
  }
}

export { pressCue } from "./pressCue";
import { pressCue } from "./pressCue";

type StickEvent =
  | { kind: "show"; stick: "left" | "right" }
  | { kind: "move"; stick: "left" | "right"; x: number; y: number }
  | { kind: "fire"; stick: "left" | "right"; direction: "up" | "down" | "left" | "right"; phase: "press" | "hold" | "release" }
  | { kind: "hide" };

/** The game in front, as far as the page knows: the newest game really playing, and whether it's an emulated one. */
function frontGame(frontExe: string | null): { id?: string; title?: string; emulated: boolean } {
  const state = useStore.getState();
  const running = [...gamesRunning(state)].sort((a, b) => b.startedAt - a.startedAt)[0];
  const game = running ? state.games.find((entry) => entry.id === running.id) : undefined;
  const emulated = !!game && (!!game.emulationPlatform || (game.source === "custom" && game.sourceId.startsWith("emu-")))
    || /^(retroarch|duckstation|pcsx2|ppsspp|dolphin|cemu|ryujinx|yuzu|eden|citron|rpcs3|xemu|xbased|xenia|azahar|melonds|mgba|mesen|snes9x|flycast|vita3k|shadps4|mame|bsnes|redream|citra|lime3ds|mednafen)/i.test(frontExe ?? "");
  return { id: game?.id, title: game?.name, emulated };
}

/** Home + a stick over a game (Rust's StickReader): the dial, and the game's shortcut through the ingame worker's entry point.
 *  The wrong stick runs nothing: the dial shows dimmed and names the other (the ingame worker draws it from the game passed). */
async function stickEvent(event: StickEvent, frontExe: string | null) {
  const actions = await import("../ingame/actions");
  const game = frontGame(frontExe);
  switch (event.kind) {
    case "show": actions.showDial(event.stick, { id: game.id, title: game.title, emulated: game.emulated }); return;
    case "move": actions.moveDial(event.x, event.y); return;
    case "hide": actions.hideDial(); return;
    case "fire": {
      const shortcut = stickShortcut(event.stick, event.direction);
      if (!shortcut) return;
      if (stickFor(game.emulated) !== event.stick) {
        if (event.phase === "press") log(`Home + ${event.stick} stick ${event.direction}: the wrong stick for this game (it wants the ${stickFor(game.emulated)} one), nothing run`);
        return;
      }
      useShortcutCheck.getState().heard(shortcut.label, "game");
      log(`Home + ${event.stick} stick ${event.direction} (${event.phase}) -> ${shortcut.id}`);
      const result = await actions.runIngameAction(shortcut.id, event.phase).catch((error: unknown) =>
        ({ ok: false, title: error instanceof Error ? error.message : String(error) }));
      if (!result.ok && event.phase !== "release") log(`${shortcut.id}: ${result.title}`);
    }
  }
}

/** Jarvis from Rust: Select held over a game, or Home + Select anywhere. Listens until Rust says stop. */
let rustTalk = false;
async function talkEvent(payload: { phase: "start" | "stop" | "cancel"; from?: string }) {
  if (payload.phase === "start") {
    if (rustTalk) return;
    rustTalk = true;
    log(`talk (${payload.from ?? "Rust"})`, "jarvis");
    const { startTalking } = await import("./VoicePanel");
    startTalking(() => rustTalk);
    return;
  }
  const cancelled = payload.phase === "cancel";
  rustTalk = false;
  if (cancelled) { const panel = await import("./VoicePanel"); panel.cancelTalking(); }
}

// ---- His table moved to Home once (3.0.0) --------------------------------------------------------------------------------

/** Core 3.0.0 (his "Everything then moves to Home"): a table saved before 3.0.0 is on View. Once, after settings have loaded,
 *  it becomes Core's Home defaults; a back button alone he set stays his (map.ts homeTable). The log says what moved. */
function moveToHome() {
  const tryOnce = () => {
    if (!useStore.getState().settings) return false;
    const { shortcuts: saved, shortcutDefaults: done } = eternalSettings();
    if ((done ?? 0) >= HOME_ROUND) return true;
    if (!saved) { void setEternal({ shortcutDefaults: HOME_ROUND }); return true; } // Core's defaults are Home's already
    const { table, notes } = homeTable(saved);
    void setEternal({ shortcuts: table, shortcutDefaults: HOME_ROUND });
    log(`shortcuts moved to Home: ${notes.length ? notes.join("; ") : "Core's defaults"}`);
    return true;
  };
  if (tryOnce()) return;
  const stop = useStore.subscribe(() => { if (tryOnce()) stop(); });
}

// ---- Wiring -------------------------------------------------------------------------------------------------------------

/** Core 3.2.0: something on screen that answers a Home shortcut instead of his table, for as long as it shows (the capture
 *  notice: "Home, then X to your phone", src/eternal/phone/state.ts). True: taken, the table's action doesn't run. */
export type ShortcutTaker = (action: string, table: ShortcutTable, where: "core" | "game") => boolean;
const takers: ShortcutTaker[] = [];
export function takeShortcutWhileShown(taker: ShortcutTaker) { if (!takers.includes(taker)) takers.push(taker); }

let wired = false;
/** Called once (CoreControls): input.ts's Select hooks, and Rust's Home events. */
export function watchShortcuts() {
  if (wired) return;
  wired = true;
  setCoreChord((_pad, phase, button, held, withView) => {
    chordEvent(phase, button, held, withView);
    if (phase === "end") window.dispatchEvent(new Event("core:select-chord-end"));
  });
  setCoreViewAlone((pad, phase, button) => {
    noteHandPad(padKind(pad));
    // Core 3.0.0: Select held alone 0.6 s talks to Jarvis on Core's own screens, on every pad (input.ts reads pads only while
    // Core is in front). A tap opens Jarvis's page; on a pad with no stick to click it is Orbit (L3) instead.
    if (phase === "talk") {
      if (!selectTalks(padKind(pad), "core")) return false;
      startSelectTalk();
      return true;
    }
    if (phase === "joined") { if (button) selectJoined(button); return true; }
    if (phase === "hold") return false; // 3.0.0: no hold − for Home: holding is Jarvis (the talk above)
    return noStickClick(pad); // "tap": L3 on a pad with no stick to click
  });
  moveToHome();
  if (!isTauri) return;
  void import("@tauri-apps/api/event").then(({ listen }) => {
    void listen<{ action: string; where?: "core" | "game"; pad?: string | null }>("core-shortcut", ({ payload }) => {
      noteHandPad(payload.pad);
      // Core 3.1.0 (A4): Home + L3 (Home + Start held on pads with no stick to click) opens every shortcut in one sheet.
      if (payload.action === "shortcutList") {
        useShortcutCheck.getState().heard("Every shortcut", payload.where === "core" ? "core" : "game");
        void import("./ShortcutList").then(({ toggleShortcutList }) => toggleShortcutList(payload.pad, payload.where === "core" ? "core" : "game"));
        return;
      }
      if (!KNOWN.has(payload.action)) return;
      // Core 3.2.0: a notice may take a Home shortcut for the moment it shows (the capture notice's "Home, then X to your phone").
      if (takers.some((take) => take(payload.action, shortcutTable(), payload.where === "core" ? "core" : "game"))) return;
      void runShortcut(payload.action as ShortcutId, payload.where === "core" ? "core" : "game");
    });
    void listen<{ phase: string; show?: boolean; pad?: string | null }>("core-home", ({ payload }) => { noteHandPad(payload.pad); homeEvent(payload); });
    void listen<{ event: StickEvent; front: string | null }>("core-home-stick", ({ payload }) => {
      void stickEvent(payload.event, payload.front).catch((error) => log(`stick: ${String(error)}`));
    });
    void listen<{ phase: "start" | "stop" | "cancel"; from?: string }>("core-jarvis-talk", ({ payload }) => { void talkEvent(payload); });
    void listen<{ steamChordsOff?: boolean | null; paused?: boolean }>("core-home-keys", ({ payload }) => {
      useShortcutCheck.setState({ steamChordsOn: payload.steamChordsOff === false, paused: !!payload.paused });
    });
  });
  // Rust reads every Home chord: it gets the whole table, each with its "In games" (picture in picture over a game stays pip.rs's own).
  let sent = "";
  const send = () => {
    const table = shortcutTable();
    const list = Object.entries(table).map(([combo, entry]) => ({ combo, action: entry.action, inGames: entry.inGames }));
    const key = JSON.stringify(list);
    if (key === sent) return;
    sent = key;
    void core("shortcuts_in_games", { list }).catch((error) => log(`shortcuts not sent to the Home reader: ${String(error)}`));
  };
  send();
  useStore.subscribe(send);
}
