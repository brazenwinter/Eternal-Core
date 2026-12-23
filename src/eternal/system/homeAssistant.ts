// Core 1.4.0, the Home Assistant bridge (board T13HomeAssistant). Core shares what's playing, music, streaming,
// awake or asleep and controllers as entities in Home Assistant, the moment they change; Home Assistant may ask Core
// to sleep with the house or start a game (through its `core_command` event), and its own automations dim the
// lights while a video plays (binary_sensor.core_video). Nothing runs until an address and a token are set, and each
// part can be turned off in Settings › Home Assistant. Security actions (locks, the garage, the alarm) never run
// from Core: the Rust side answers the actions in Command (sleep, launch, mute, volume, show_desktop,
// restore_core) (src-tauri/src/eternal/home_assistant.rs).
// Core 2.2.0: holding Y asks Jarvis at home through the same address and token (src/eternal/jarvis/home.ts).
import { create } from "zustand";
import { api, isTauri } from "../../api";
import { errorText, t } from "../../i18n";
import { notify } from "../../notifications";
import { gamesRunning, launchFromDetails, openGameDetails, isGame, useStore } from "../../store";
import { useMusic } from "../../music";
import { useServiceLinks } from "../../serviceLinks";
import { youtubeMusicPlayer } from "../../youtubeMusic";
import { core, useCoreSecrets } from "../coreApi";
import { useCoreHold } from "../shell/hold";
import { eternalSettings, useEternal } from "../settings";
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed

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

async function fire(kind: string, data: Record<string, string> = {}) {
  if (!haConfigured()) return;
  await core("ha_fire", { address: eternalSettings().haUrl, kind, data }).catch(quiet("ha", "Home Assistant didn't get Core's event"));
}

/** Before Core sleeps: Home Assistant hears it while the network is still up (at most a second and a half). */
export async function haGoingToSleep() {
  if (!haConfigured()) return;
  await Promise.race([Promise.all([publish("binary_sensor.core_awake", "off"), fire("sleeping")]), new Promise((done) => setTimeout(done, 1500))]);
}

// ——— What Core shares ———

let playing = "";
function sharePlaying() {
  const state = useStore.getState();
  const running = gamesRunning(state);
  const game = running.length ? state.games.find((entry) => entry.id === running[running.length - 1].id) : undefined;
  const name = game?.name ?? (running.length ? t("A game") : "");
  if (name !== playing) {
    if (name) void fire("game_started", { game: name }); else if (playing) void fire("game_ended", { game: playing });
    playing = name;
  }
  const started = running.length ? running[running.length - 1].startedAt : null;
  void publish("sensor.core_playing", name || "Nothing", game ? { store: game.source, started: started ? new Date(started).toISOString() : null } : {});
}

let video = false;
function shareVideo() {
  const state = useStore.getState();
  const now = useCoreHold.getState().video || (state.youtubeSiteOpen && !state.youtubeSiteBackground);
  if (now !== video) { video = now; void fire(now ? "video_started" : "video_ended"); }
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

type Command = { action: "sleep" | "launch" | "mute" | "volume" | "show_desktop" | "restore_core"; game?: string | null; level?: number | null };

const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

async function answer(command: Command) {
  const prefs = eternalSettings();
  const state = useStore.getState();
  if (command.action === "sleep") {
    if (!prefs.haAllow.sleep) return;
    if (gamesRunning(state).length) return void notify(t("The house went to sleep. I stayed up: a game is running."), "info", "system");
    await haGoingToSleep();
    const { sleepPc } = await import("../controlCenter/power");
    return void sleepPc().catch(quiet("ha", "the PC didn't go to sleep when Home Assistant asked"));
  }
  if (command.action === "launch" && command.game) {
    if (!prefs.haAllow.launch) return;
    const wanted = fold(command.game);
    const games = state.games.filter(isGame);
    const game = games.find((entry) => fold(entry.name) === wanted) ?? games.find((entry) => fold(entry.name).startsWith(wanted))
      ?? games.find((entry) => fold(entry.name).includes(wanted));
    if (!game) return void notify(t("Home Assistant asked for {game}, which isn't in your library.", { game: command.game }), "warn", "system");
    if (gamesRunning(state).length) return void notify(t("Home Assistant asked for {game}. Close the game that's running first.", { game: game.name }), "info", "system");
    openGameDetails(game);
    await launchFromDetails(game);
    return;
  }
  if (command.action === "mute") {
    if (!prefs.haAllow.micMute) return;
    const mic = await core<{ muted: boolean | null }>("mic_state").catch(() => null);
    if (mic?.muted == null) return void notify(t("Home Assistant asked to mute the microphone, but Core couldn't reach it."), "warn", "system");
    await core("mic_mute", { muted: !mic.muted }).catch((error) => notify(errorText(error), "warn", "system"));
    return;
  }
  if (command.action === "volume" && typeof command.level === "number") {
    if (!prefs.haAllow.volume) return;
    const level = Math.max(0, Math.min(100, Math.round(command.level)));
    // The PC's own output volume (the same call the Audio widget's volume slider makes).
    await api.setVolume(level).catch((error) => notify(errorText(error), "warn", "system"));
    return;
  }
  if (command.action === "show_desktop") {
    if (!prefs.haAllow.desktop) return;
    await core("desktop_show").catch((error) => notify(errorText(error), "warn", "system"));
    return;
  }
  if (command.action === "restore_core") {
    if (!prefs.haAllow.desktop) return;
    await core("desktop_restore").catch((error) => notify(errorText(error), "warn", "system"));
  }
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
  timers.push(window.setInterval(() => {
    const now = Date.now();
    if (now - tick > 3 * 60_000) { delete last["binary_sensor.core_awake"]; void publish("binary_sensor.core_awake", "on"); void fire("awake"); }
    tick = now;
  }, 60_000));
  if (prefs.haAllow.sleep || prefs.haAllow.launch || prefs.haAllow.micMute || prefs.haAllow.volume || prefs.haAllow.desktop) {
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
