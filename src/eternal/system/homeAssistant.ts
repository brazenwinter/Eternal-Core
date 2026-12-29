// Core 1.4.0, the Home Assistant bridge (board T13HomeAssistant). Core shares what's playing, music, streaming,
// awake or asleep and controllers as entities in Home Assistant, the moment they change; Home Assistant may ask Core
// to sleep with the house or start a game (through its `core_command` event), and its own automations dim the
// lights while a video plays (binary_sensor.core_video). Nothing runs until an address and a token are set, and each
// part can be turned off in Settings › Home Assistant. Security actions (locks, the garage, the alarm) never run
// from Core: the Rust side answers the actions in Command (sleep, launch, mute, volume, show_desktop,
// restore_core) (src-tauri/src/eternal/home_assistant.rs).
// Core 2.2.0: holding Y asks Jarvis at home through the same address and token (src/eternal/jarvis/home.ts).
// Core 3.2.0 (board M32Anywhere): home may ask for more (open and resume games, play/pause/skip, volume, search), each
// behind its switch in Settings › Home Assistant › What home may ask; the asks are answered in ../anywhere/anywhere.ts.
import { isAdult } from "../adult/adult"; // Core 3.5.0
import { create } from "zustand";
import { api, isTauri } from "../../api";
import { errorText, t } from "../../i18n";
import { gamesRunning, useStore } from "../../store";
import { useMusic } from "../../music";
import { useServiceLinks } from "../../serviceLinks";
import { youtubeMusicPlayer } from "../../youtubeMusic";
import { core, useCoreSecrets } from "../coreApi";
import { useCoreHold } from "../shell/hold";
import { eternalSettings, useEternal } from "../settings";
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed
import { notify } from "../../notifications"; // Eternal fork: mic_mute / show_desktop asks report failures like the fork's old answer() did

type Entity = "sensor.core_playing" | "sensor.core_music" | "binary_sensor.core_streaming" | "binary_sensor.core_awake" | "sensor.core_controller" | "binary_sensor.core_video";
type Sent = { state: string; attributes: Record<string, string | number | boolean | null>; at: number };

export const useHomeAssistant = create<{
  sent: Partial<Record<Entity, Sent>>;
  status: { listening: boolean; error: string | null } | null;
  test: { ms: number; name: string | null; version: string | null } | null;
  testError: string | null;
}>(() => ({ sent: {}, status: null, test: null, testError: null }));

export const HA_ENTITIES: [Entity, string][] = [
  ["sensor.core_playing", "playing"], ["sensor.core_music", "music"], ["binary_sensor.core_streaming", "streaming"],
  ["binary_sensor.core_awake", "awake"], ["sensor.core_controller", "controllers"], ["binary_sensor.core_video", "movie"],
];

/** Configured: an address and a token. */
export function haConfigured() {
  return !!eternalSettings().haUrl.trim() && useCoreSecrets.getState().set.includes("ha-token");
}
export function useHaConfigured() {
  const url = useEternal("haUrl");
  const token = useCoreSecrets((s) => s.set.includes("ha-token"));
  return !!url.trim() && token;
}

function shared(entity: Entity) {
  const prefs = eternalSettings();
  const key = HA_ENTITIES.find(([id]) => id === entity)![1];
  return key === "movie" ? prefs.haAllow.movie : prefs.haShare[key as keyof typeof prefs.haShare];
}

const last: Partial<Record<Entity, string>> = {};
let failures = 0;
async function publish(entity: Entity, state: string, attributes: Sent["attributes"] = {}) {
  if (!haConfigured() || !shared(entity)) return;
  const key = JSON.stringify([state, attributes]);
  if (last[entity] === key) return;
  last[entity] = key;
  try {
    await core("ha_publish", { address: eternalSettings().haUrl, entity, state, attributes });
    failures = 0;
    useHomeAssistant.setState((s) => ({ sent: { ...s.sent, [entity]: { state, attributes, at: Date.now() } } }));
  } catch (error) {
    delete last[entity];
    if (++failures === 3) console.warn("[core] home assistant", errorText(error));
  }
}

/** Core 3.2.0: Core's own events (a game or a film starting or ending), for whatever follows them in Core too (the lights,
 *  lights/lights.ts). Called before Home Assistant is told; a listener never stops the event. */
const coreEventListeners = new Set<(kind: string, data: Record<string, string>) => void>();
export function onCoreEvent(listener: (kind: string, data: Record<string, string>) => void): () => void {
  coreEventListeners.add(listener);
  return () => { coreEventListeners.delete(listener); };
}

function tellCore(kind: string, data: Record<string, string>) {
  for (const listener of coreEventListeners) { try { listener(kind, data); } catch (error) { console.warn("[core] core event listener", error); } }
}

/** `homeHears` false: only Core's own listeners hear it (3.2.0 join: What home may ask's Movie mode switch keeps a film from
 *  home, but the lights' own switch still decides whether the room follows the film). */
async function fire(kind: string, data: Record<string, string> = {}, homeHears = true) {
  if (!haConfigured()) return;
  tellCore(kind, data);
  if (!homeHears) return;
  await core("ha_fire", { address: eternalSettings().haUrl, kind, data }).catch(quiet("ha", "Home Assistant didn't get Core's event"));
}

/** Before Core sleeps: Home Assistant hears it while the network is still up (at most a second and a half). */
/** 3.4.0 (N1396): set as Core says it's going to sleep, so the minute's re-send doesn't say "awake" again before the PC sleeps. */
let goingToSleepAt = 0;
export async function haGoingToSleep() {
  if (!haConfigured()) return;
  goingToSleepAt = Date.now();
  await Promise.race([Promise.all([publish("binary_sensor.core_awake", "off"), fire("sleeping")]), new Promise((done) => setTimeout(done, 1500))]);
}

// ——— What Core shares ———

let playing = "";
let playingName = "";
let playingAdult = false;
function sharePlaying() {
  const state = useStore.getState();
  const running = gamesRunning(state);
  const game = running.length ? state.games.find((entry) => entry.id === running[running.length - 1].id) : undefined;
  // Core 3.5.0 (adult games, drawing 61): never reported as being played. Home gets "Nothing" and no game_started or
  // game_ended; Core's own listeners still hear it, so the room's lights react, without a name.
  const adult = !!game && isAdult(game);
  const name = adult ? t("A game") : game?.name ?? (running.length ? t("A game") : "");
  const key = adult ? `adult:${game!.id}` : name;
  if (key !== playing) {
    if (name && adult && playing && !playingAdult) void fire("game_ended", { game: playingName }); // home hears the last game end
    if (name) void fire("game_started", { game: name }, !adult); else if (playing) void fire("game_ended", { game: playingName }, !playingAdult);
    playing = key;
    playingName = name;
    playingAdult = adult;
  }
  const started = running.length ? running[running.length - 1].startedAt : null;
  void publish("sensor.core_playing", adult ? "Nothing" : name || "Nothing", game && !adult ? { store: game.source, started: started ? new Date(started).toISOString() : null } : {});
}

let video = false;
function shareVideo() {
  const state = useStore.getState();
  const now = useCoreHold.getState().video || (state.youtubeSiteOpen && !state.youtubeSiteBackground);
  // 3.2.0: movie mode is one of What home may ask's switches, so the events follow it as the entity does.
  if (now !== video) { video = now; void fire(now ? "video_started" : "video_ended", {}, eternalSettings().haAllow.movie !== false); }
  void publish("binary_sensor.core_video", now ? "on" : "off");
}

async function shareMusic() {
  const local = useMusic.getState();
  const track = local.queue[local.index];
  if (track && local.playing) return publish("sensor.core_music", `${track.title} · ${track.artist}`.slice(0, 250), { title: track.title, artist: track.artist, source: "Your music", playing: true });
  if (useServiceLinks.getState().youtubeMusic) {
    const player = await youtubeMusicPlayer().catch(() => null);
    if (player?.title && player.playing) return publish("sensor.core_music", `${player.title} · ${player.artist}`.slice(0, 250), { title: player.title, artist: player.artist, source: "YouTube Music", playing: true });
  }
  return publish("sensor.core_music", "Paused", { playing: false });
}

async function shareStreaming() {
  const on = await core<boolean | null>("ha_streaming").catch(() => null);
  if (on === null) return;
  return publish("binary_sensor.core_streaming", on ? "on" : "off", { host: "Sunshine" });
}

async function shareControllers() {
  const list = await api.connectedControllers().catch(() => null);
  if (!list) return;
  const names = list.map((controller) => controller.name).filter(Boolean);
  return publish("sensor.core_controller", names.length ? names.join(", ").slice(0, 250) : "None", { count: names.length });
}

// ——— What Home Assistant may ask ———
// Core 3.2.0: the asks are answered in ../anywhere/anywhere.ts (its switches, its notice, its reply to home).
// Eternal fork: two asks that 3.2.0's anywhere layer doesn't cover stay here: `mic_mute` (Core's microphone, a toggle
// through mic_state/mic_mute) and `show_desktop`/`restore_core`. 3.2.0 gave `mute` to the PC's output, so the fork's old
// mic mute moved to its own action name rather than being dropped.
type Command = import("../anywhere/anywhereRules").HomeCommand & { action: string };

/** Eternal fork: home may also toggle Core's microphone and step Core aside. Answered here, not in anywhere.ts. */
async function answerFork(command: Command): Promise<boolean> {
  const prefs = eternalSettings();
  const kind = command.action;
  if (kind !== "mic_mute" && kind !== "show_desktop" && kind !== "restore_core") return false;
  // 3.2.0: an ask that carries an id gets an answer back, as the anywhere asks do; without one it stays silent.
  const say = (result: string, text: string) => {
    const address = eternalSettings().haUrl.trim();
    if (!address || !command.id) return Promise.resolve();
    const data: Record<string, string> = { kind, result, text: text.slice(0, 280), id: command.id };
    return core("ha_fire", { address, kind: "reply", data }).catch(() => undefined);
  };
  if (kind === "mic_mute") {
    if (!prefs.haAllow.micMute) return say("off", "That one's switched off in Core's settings, sir.").then(() => true);
    const mic = await core<{ muted: boolean | null }>("mic_state").catch(() => null);
    if (mic?.muted == null) {
      void notify(t("Home Assistant asked to mute the microphone, but Core couldn't reach it."), "warn", "system");
      return say("failed", "Core couldn't reach the microphone, sir.").then(() => true);
    }
    await core("mic_mute", { muted: !mic.muted }).catch((error) => notify(errorText(error), "warn", "system"));
    return say(mic.muted ? "unmuted" : "muted", mic.muted ? "Microphone back on, sir." : "Microphone muted, sir.").then(() => true);
  }
  if (!prefs.haAllow.desktop) return say("off", "That one's switched off in Core's settings, sir.").then(() => true);
  if (kind === "show_desktop") {
    await core("desktop_show").catch((error) => notify(errorText(error), "warn", "system"));
    return say("shown", "Showing the desktop, sir.").then(() => true);
  }
  await core("desktop_restore").catch((error) => notify(errorText(error), "warn", "system"));
  return say("restored", "Core is back in front, sir.").then(() => true);
}

async function answer(command: Command) {
  if (await answerFork(command)) return;
  const { answerHome } = await import("../anywhere/anywhere");
  await answerHome(command);
}

/** Any of the asks on (the listener runs only then). 3.2.0's page decides the six; the fork's two are checked here too. */
function anyAskOn(allow: Record<string, boolean | undefined>) {
  if (allow.micMute || allow.desktop) return true;
  return anyUpstreamAskOn(allow);
}

function anyUpstreamAskOn(allow: Record<string, boolean | undefined>) {
  return ["sleep", "launch", "media", "volume", "search"].some((key) => allow[key] !== false);
}

// ——— Running the bridge ———

let timers: number[] = [];
let unsubscribers: (() => void)[] = [];
let commandsOff: (() => void) | null = null;
let runningFor = "";

function stop() {
  timers.forEach((timer) => window.clearInterval(timer));
  unsubscribers.forEach((off) => off());
  timers = []; unsubscribers = [];
  commandsOff?.(); commandsOff = null;
  for (const key of Object.keys(last)) delete last[key as Entity];
  if (runningFor) void core("ha_stop").catch(() => {});
  runningFor = "";
}

async function start() {
  const prefs = eternalSettings();
  const key = JSON.stringify([prefs.haUrl, prefs.haShare, prefs.haAllow]);
  // 3.4.0 (N0562, N1395): no token (or no address) stops the bridge, even when the address and switches are unchanged.
  if (!haConfigured()) { stop(); return; }
  if (key === runningFor) return;
  stop();
  if (!haConfigured()) return;
  runningFor = key;
  window.setTimeout(() => void import("../jarvis/home").then(({ discoverJarvis }) => discoverJarvis()), 8_000); // 2.2.0: Jarvis at home
  void publish("binary_sensor.core_awake", "on");
  void fire("awake");
  sharePlaying(); shareVideo();
  void shareMusic(); void shareStreaming(); void shareControllers();
  unsubscribers.push(useStore.subscribe((s, p) => {
    if (s.running !== p.running || s.games !== p.games) sharePlaying();
    if (s.youtubeSiteOpen !== p.youtubeSiteOpen || s.youtubeSiteBackground !== p.youtubeSiteBackground) shareVideo();
  }));
  unsubscribers.push(useCoreHold.subscribe((s, p) => { if (s.video !== p.video) shareVideo(); }));
  unsubscribers.push(useMusic.subscribe((s, p) => { if (s.playing !== p.playing || s.index !== p.index || s.queue !== p.queue) void shareMusic(); }));
  timers.push(window.setInterval(() => void shareMusic(), 15_000));
  timers.push(window.setInterval(() => void shareStreaming(), 20_000));
  timers.push(window.setInterval(() => void shareControllers(), 30_000));
  // Awake again after the PC slept (a gap in the clock).
  let tick = Date.now();
  const awakeAgain = () => { goingToSleepAt = 0; delete last["binary_sensor.core_awake"]; void publish("binary_sensor.core_awake", "on"); void fire("awake"); };
  timers.push(window.setInterval(() => {
    const now = Date.now();
    if (now - tick > 3 * 60_000) awakeAgain();
    // 3.4.0 (N0564, N1396): awake, playing and video are sent again each minute; a send that failed (network not up yet,
    // Home Assistant restarting) is retried, and one that went through costs nothing (publish skips what's unchanged).
    // Not in the two minutes after "going to sleep", so a sleep about to happen isn't answered with "awake".
    else if (!goingToSleepAt || now - goingToSleepAt > 2 * 60_000) { goingToSleepAt = 0; void publish("binary_sensor.core_awake", "on"); }
    sharePlaying(); shareVideo();
    tick = now;
  }, 60_000));
  // 3.4.0 (N1396): a short sleep leaves no gap in the clock, so Windows' resume says it too (as the TV code hears it).
  void import("@tauri-apps/api/event").then(({ listen }) => listen("core-pc-resumed", () => awakeAgain()))
    .then((off) => { if (runningFor === key) unsubscribers.push(off); else off(); }).catch(() => {});
  if (anyAskOn(prefs.haAllow)) {
    const { listen } = await import("@tauri-apps/api/event");
    const off = await listen<Command>("core-ha-command", ({ payload }) => void answer(payload));
    if (runningFor !== key) { off(); return; }
    commandsOff = off;
    await core("ha_listen", { address: prefs.haUrl }).catch((error) => console.warn("[core] home assistant", errorText(error)));
  }
}

export async function refreshHaStatus() {
  if (!isTauri) return;
  if (haConfigured()) void import("../jarvis/home").then(({ discoverJarvis }) => discoverJarvis()); // 2.2.0: who answers on hold Y
  const status = await core<{ listening: boolean; error: string | null }>("ha_status").catch(() => null);
  useHomeAssistant.setState({ status });
}

export async function testHomeAssistant() {
  useHomeAssistant.setState({ testError: null });
  try {
    useHomeAssistant.setState({ test: await core("ha_test", { address: eternalSettings().haUrl }), testError: null });
  } catch (error) {
    useHomeAssistant.setState({ test: null, testError: errorText(error) });
  }
  await refreshHaStatus();
}

/** 3.4.0 (N0562, N1395): a token saved or replaced restarts the bridge, so the listener runs with the token as it is now
 *  (the secrets list only says a token is there, not which). A removed one stops it (start's haConfigured check). */
export function restartHomeAssistant() {
  if (!isTauri) return;
  stop();
  void start();
}

/** Started once: follows Settings (address, token, switches) and runs the bridge only while it's set up. */
export function watchHomeAssistant() {
  if (!isTauri) return;
  const kick = () => { window.setTimeout(() => void start(), 0); };
  useStore.subscribe((s, p) => { if (s.settings?.aster?.eternal !== p.settings?.aster?.eternal) kick(); });
  useCoreSecrets.subscribe((s, p) => { if (s.set !== p.set) kick(); });
  // The token's presence is known once Core asks Windows which of its secrets are set.
  window.setTimeout(() => void import("../coreApi").then(({ refreshCoreSecrets }) => refreshCoreSecrets()).then(kick), 4_000);
  window.addEventListener("beforeunload", () => { if (haConfigured()) void publish("binary_sensor.core_awake", "off"); });
}
