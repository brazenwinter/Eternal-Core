// Core 1.4.0 stream mode (Settings › Streaming), from Core Legacy, rebuilt: while Vibepollo streams this PC, Core leaves
// the TV alone, keeps sound off it, holds notices (they wait in Activities) and, once the stream ends, can put the PC
// to sleep. Each is a switch; with Vibepollo absent nothing here ever starts.
import { api, isTauri } from "../../api";
import { t } from "../../i18n";
import { gamesRunning, toast, useStore } from "../../store";
import { isSuspended } from "../resume/api";
import { core } from "../coreApi";
import { eternalSettings } from "../settings";
import type { HostState } from "./vibepollo";
import { setNoticeHold, takeHeldNotices } from "./noticeHold";

const MUTED_KEY = "core.streamMode.muted";
const SLEEP_AFTER_MS = 120_000;
/** Outputs that are the TV (its own name, or the graphics card's HDMI sound), never the stream's own device. */
const TV_OUTPUT = /\b(lg|tv|oled|bravia|samsung|sony|hdmi|display audio|nvidia high definition|amd high definition)\b/i;
const STREAM_OUTPUT = /steam streaming|virtual|sunshine|apollo|vibepollo|vibeshine|moonlight/i;

let streaming = false;
let sleepTimer = 0;
let sleepWatch = 0;

/** A stream is on right now (read every few seconds). */
export function streamingNow() { return streaming; }

/** For the LG TV work: while a stream is on and "Leave the TV alone" is set, Core sends the TV nothing. */
export function streamLeavesTvAlone() { return streaming && eternalSettings().streamLeaveTv; }

/** The same, asked of the host right now: for the moment Core starts or the PC wakes, before the five-second
 *  reading below has caught a stream that woke the PC. */
export async function streamLeavesTvAloneNow(): Promise<boolean> {
  if (!eternalSettings().streamLeaveTv || !isTauri) return false;
  if (streaming) return true;
  return core<HostState>("vibepollo_state").then((host) => !!host.streaming, () => false);
}


function rememberMuted(ids: string[]) {
  try { if (ids.length) localStorage.setItem(MUTED_KEY, JSON.stringify(ids)); else localStorage.removeItem(MUTED_KEY); } catch { /* not kept */ }
}
function mutedBefore(): string[] {
  try { const ids = JSON.parse(localStorage.getItem(MUTED_KEY) ?? "[]"); return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : []; }
  catch { return []; }
}

async function soundOffTv() {
  const endpoints = await api.audioEndpoints().catch(() => undefined);
  const ids = (endpoints?.outputs ?? []).filter((output) => TV_OUTPUT.test(output.name) && !STREAM_OUTPUT.test(output.name)).map((output) => output.id);
  if (!ids.length) return;
  const changed = await core<string[]>("stream_mute_outputs", { ids, mute: true }).catch(() => []);
  rememberMuted([...new Set([...mutedBefore(), ...changed])]);
}

async function soundBack() {
  const ids = mutedBefore();
  if (!ids.length) return;
  // 3.4.0 (N0535): only the outputs Rust reports back (unmuted, or already were) are forgotten; one that's missing (the TV off)
  // or refused stays remembered and is tried again at the next start or the next stream's end.
  const done = await core<string[]>("stream_mute_outputs", { ids, mute: false }).catch(() => [] as string[]);
  rememberMuted(ids.filter((id) => !done.includes(id)));
}

function cancelSleep() {
  window.clearTimeout(sleepTimer);
  window.clearInterval(sleepWatch);
  window.removeEventListener("keydown", cancelSleep, true);
  window.removeEventListener("pointerdown", cancelSleep, true);
  sleepTimer = 0;
  sleepWatch = 0;
}

/** Two minutes after a stream ends, unless someone picks up a controller, the keyboard or the mouse here. */
function sleepSoon() {
  cancelSleep();
  toast(t("Stream ended. The PC sleeps in two minutes unless you pick up a controller."), "info");
  window.addEventListener("keydown", cancelSleep, true);
  window.addEventListener("pointerdown", cancelSleep, true);
  sleepWatch = window.setInterval(() => {
    if (Array.from(navigator.getGamepads?.() ?? []).some((pad) => pad?.buttons.some((button) => button.pressed) || pad?.axes.some((axis) => Math.abs(axis) > 0.5))) cancelSleep();
  }, 400);
  sleepTimer = window.setTimeout(() => {
    cancelSleep();
    if (streaming) return;
    // 3.4.0 (N0536): Core's page doesn't hear a controller while a game is in front, so a game still running (not suspended)
    // means someone may be playing on: no sleep.
    const playing = gamesRunning(useStore.getState()).filter((game) => !isSuspended(game.id));
    if (playing.length) { api.log("info", `[core] stream mode: no sleep, ${playing.length} game(s) still running`); return; }
    void core("power_sleep").catch(() => toast(t("Couldn't put the PC to sleep."), "warn"));
  }, SLEEP_AFTER_MS);
}

async function changed(now: boolean) {
  streaming = now;
  document.documentElement.classList.toggle("core-streaming", now);
  const prefs = eternalSettings();
  if (now) {
    cancelSleep();
    takeHeldNotices();
    setNoticeHold(() => streaming && eternalSettings().streamHoldNotices);
    api.log("info", "[core] stream mode: a stream started");
    if (prefs.streamMuteTv) await soundOffTv();
    return;
  }
  api.log("info", "[core] stream mode: the stream ended");
  setNoticeHold(undefined);
  await soundBack();
  const held = takeHeldNotices();
  if (held) toast(t(held === 1 ? "A notice waited while you streamed. It's in Activities." : "{n} notices waited while you streamed. They're in Activities.", { n: held }), "info");
  if (prefs.streamSleepAfter) sleepSoon();
}

/** Started once (src/eternal/index.ts). Reads every five seconds whether a stream is on. */
export function watchStreamMode() {
  if (!isTauri) return;
  // Sound Core turned off for a stream that ended while Core wasn't running comes back now.
  window.setTimeout(() => { if (!streaming) void soundBack(); }, 4000);
  let reading = false;
  window.setInterval(() => {
    if (reading || !useStore.getState().settings) return;
    const prefs = eternalSettings();
    if (!prefs.streamLeaveTv && !prefs.streamMuteTv && !prefs.streamHoldNotices && !prefs.streamSleepAfter && !streaming) return;
    reading = true;
    void core<HostState>("vibepollo_state").then((host) => { if (host.streaming !== streaming) return changed(host.streaming); })
      .catch(() => {}).finally(() => { reading = false; });
  }, 5000);
}
