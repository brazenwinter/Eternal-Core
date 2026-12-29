// Core 3.2.0, lights that follow the game (board M32Lights, signed off 24 Dec 2026). Core already tells Home Assistant when a
// game or a film starts and ends (system/homeAssistant.ts fires game_started, game_ended, video_started, video_ended); this
// listens to those same events and asks Rust (src-tauri/src/eternal/home_lights.rs) to change the room and bring it back:
// a scene for games, one for films, only after sunset unless he turns that off, every change a full second long. Lights and
// scenes only, never locks, the garage or the alarm (Rust's allowlist refuses anything else). Nothing runs without Home
// Assistant, a scene picked and the switch on. Logged as [core:home], never the token.
import { create } from "zustand";
import { api, isTauri } from "../../api";
import { errorText, t } from "../../i18n";
import { notify } from "../../notifications";
import { gamesRunning, useStore } from "../../store";
import { core } from "../coreApi";
import { eternalSettings, setEternal } from "../settings";
import { haConfigured, onCoreEvent } from "../system/homeAssistant";
import { choiceFor, choiceName, clockDark, lightsPrefs, noticeLine, roomStep, validChoice, type LightChoice, type LightsSettings,
  type LightTargets, type Moment, type RoomLook } from "./lightsRules";

type Outcome = { done: string; name: string | null; changed: number; left: number; ms: number };

export const useLights = create<{
  targets: LightTargets | null;
  error: string | null;
  loading: boolean;
  /** What the room follows now (a game or a film), as far as this page knows. */
  following: Moment | null;
  /** The look the page's drawing of the room shows (it crossfades over a second, like the real room). */
  look: RoomLook;
  /** What the room did last, for the page's line under the drawing. */
  last: { moment: Moment | "try"; name: string; what: string; at: number } | null;
  trying: Moment | null;
}>(() => ({ targets: null, error: null, loading: false, following: null, look: "after", last: null, trying: null }));

const log = (line: string) => api.log("info", `[core:home] lights: ${line}`);
const address = () => eternalSettings().haUrl;

export function lightSettings() { return lightsPrefs(eternalSettings().homeLights); }

export function setLightSettings(change: Partial<LightsSettings>) {
  return setEternal({ homeLights: { ...eternalSettings().homeLights, ...change } });
}

/** What Home Assistant has: its scenes and lights, and whether it's dark there now. */
export async function refreshLights(): Promise<LightTargets | null> {
  if (!isTauri || !haConfigured()) { useLights.setState({ targets: null, error: null, loading: false }); return null; }
  useLights.setState({ loading: true });
  try {
    const targets = await core<LightTargets>("ha_lights_read", { address: address() });
    useLights.setState({ targets, error: null, loading: false });
    return targets;
  } catch (error) {
    useLights.setState({ error: errorText(error), loading: false });
    return null;
  }
}

// The line on the TV, three ways round so it's never the same twice running.
let turn = 0;
const BULB = "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#F5B84B" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6m-5 3h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3Z"/></svg>`);

function sayIt(moment: Moment, scene: string, game: string) {
  notify(scene, "info", "system", false, { icon: BULB, detail: t(noticeLine(moment, game, turn++)) });
}

let queue: Promise<unknown> = Promise.resolve();
/** One room change at a time, in the order the events came. */
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.then(job, job);
  queue = next.catch(() => {});
  return next;
}

async function startRoom(moment: Moment, choice: LightChoice, game: string) {
  const prefs = lightSettings();
  const outcome = await core<Outcome>("ha_lights_start", { address: address(), choice, kind: moment, onlyDark: prefs.afterSunset,
    clockDark: clockDark(new Date().getHours()) });
  if (outcome.done !== "changed") {
    if (outcome.done !== "busy") useLights.setState({ following: null });
    log(outcome.done === "daylight" ? `${moment} started in daylight: nothing changed` : `${moment} started: ${outcome.done}`);
    return;
  }
  const name = outcome.name ?? choiceName(choice, useLights.getState().targets);
  useLights.setState({ following: moment, look: moment, last: { moment, name, what: game, at: Date.now() } });
  if (prefs.sayIt) sayIt(moment, name, game);
}

async function endRoom(moment: Moment) {
  const prefs = lightSettings();
  const outcome = await core<Outcome>("ha_lights_end", { address: address(), restore: prefs.restore });
  // 3.4.0 (N0432): following was cleared as the end came in (onEvent); a newer start may hold it by now.
  if (!useLights.getState().following) useLights.setState({ look: "after" });
  if (outcome.done === "nothing") return;
  log(`${moment} ended: ${outcome.done} (${outcome.changed} back, ${outcome.left} left alone)`);
  // Nothing at all on the TV when the room comes back (the board's "One line as it starts").
}

/** A Home Assistant event Core fired: the room follows it, or not. */
function onEvent(kind: string, data: Record<string, string>) {
  const prefs = lightSettings();
  const step = roomStep(useLights.getState().following, kind);
  if (!step) return;
  const moment: Moment = kind.startsWith("game") ? "game" : "film";
  // 3.4.0 (N0432): let go at once, so the next start is followed even while (or if) Home Assistant is slow to put the room back.
  if (step === "end") { useLights.setState({ following: null }); void inTurn(() => endRoom(moment)).catch((error) => log(`the room didn't come back: ${errorText(error)}`)); return; }
  if (!prefs.on) return;
  const running = gamesRunning(useStore.getState());
  const gameId = moment === "game" ? running[running.length - 1]?.id ?? null : null;
  const choice = choiceFor(prefs, moment, gameId);
  if (!choice || !validChoice(choice)) { log(`${moment} started: no scene for it`); return; }
  // Taken now, so a quick stop still finds it.
  useLights.setState({ following: moment });
  void inTurn(() => startRoom(moment, choice, data.game ?? "")).catch((error) => {
    useLights.setState({ following: null });
    log(`${moment} started, but the scene didn't run: ${errorText(error)}`);
  });
}

/** Try it (X on the page): the change once, held four seconds, then the room back as it was. Never during a game or film. */
export async function tryLights(moment: Moment, choice: LightChoice | null) {
  if (!choice || !validChoice(choice) || useLights.getState().following || useLights.getState().trying) return;
  useLights.setState({ trying: moment, look: moment });
  try {
    await inTurn(async () => {
      const outcome = await core<Outcome>("ha_lights_start", { address: address(), choice, kind: "try", onlyDark: false, clockDark: true });
      if (outcome.done !== "changed") { log(`try: ${outcome.done}`); return; }
      useLights.setState({ last: { moment: "try", name: outcome.name ?? "", what: moment, at: Date.now() } });
      await new Promise((done) => window.setTimeout(done, 4_000));
      await core<Outcome>("ha_lights_end", { address: address(), restore: true });
    });
  } catch (error) {
    notify(t("The lights didn't change: {why}", { why: errorText(error) }), "warn", "system");
  } finally {
    useLights.setState({ trying: null, look: "after" });
  }
}

/** Started once: the room follows Core's game and film events while Home Assistant is set up. */
export function watchLights() {
  if (!isTauri) return;
  onCoreEvent(onEvent);
  // The scenes, for the names in the line on the TV and a game's own row in its Options (only once he's turned it on).
  window.setTimeout(() => { if (lightSettings().on && haConfigured()) void refreshLights(); }, 12_000);
  // After a restart of the page mid-game, Rust may still hold the room's "before": the end still finds it.
  void core<string | null>("ha_lights_following").then((kind) => {
    if (kind === "game" || kind === "film") useLights.setState({ following: kind, look: kind });
  }).catch(() => {});
}
