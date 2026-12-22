// Picture in picture, Core's side (1.4.0, board T13Pip). View + Menu while a video plays in one of Core's
// players (Streaming's mpv, or any video on a Core page: Media, trailers, guide videos Core plays itself)
// moves it into a small window that stays above the game in a corner and never takes the controller
// (src-tauri/src/eternal/pip.rs, the page in PipWindow.tsx). Holding B on the Control Center's Player card closes it.
// A song that was playing pauses while the video plays and carries on once it closes.
//
// The Control Center's Player card talks to it through two window events (its own src/eternal/media/pip.ts):
//   "core:pip-state"   PipState   sent here on every change
//   "core:pip-command" { cmd }    toggle | play-pause | seek+10 | forward-10 | seek-10 | back-10 | corner | size | close | report
//                                 | volume (with level) | big | full | next
//
// 2.0.0 (the 1.4.0 tour, T15Pip / T15WarpPip): the window takes the picture's shape once its page has found it
// ("core-pip-shape"); it glides onto the Player card's slot while the Control Center is open and into the middle of
// Warp while a game launches (warpPip.tsx), then back to its corner; the game's sound is lowered while it plays and
// theme music stays quiet (Rust's pip_duck, queueHold.ts).
//
// 2.1.0 (the 2.0.0 tour, T20Pip):
// - It docks onto the Player card during games too. Over a game the Control Center is its own window (a popup of the
//   main page, controlCenterWindow.ts), so the slot is looked for there as well and placed from that window's own client
//   area (Rust's pip_dock), with timers on that window, since the main page is throttled behind the game.
// - View + Menu again grows it to about 85% of the screen with its controls (the big view); again, or B, shrinks it
//   back. Over a game the controller drives it (Rust's pip.rs reads the pad and Core Control holds the game's input);
//   over Core, this page's own input does (PipBigInput.tsx).
// - A clean title ("The Simpsons · S1 E1", never the file name) and a detail line ("Stremio · 1080p").
// - A Stremio series carries on into the next episode inside picture in picture (streams/pipNext.ts): a small Next card
//   in the video counts down near the end, Streaming's player finds and starts the next episode behind the game, muted,
//   and picture in picture takes it over at its first picture.
//
// 2.2.0 (the 2.1.0 tour):
// - The moves onto the Player card and into Warp's middle work again (Rust found no main window once Discord's page sat
//   in it: window_lookup.rs); a move that fails names itself in Core's log.
// - A series carries on in picture in picture after you leave Streaming: picture in picture keeps its own copy of the
//   series and plays the next episode itself (pipSeries.ts), and never closes at the end while one is on its way.
// - Subtitles and the audio track switch from the Player (the "subtitles" and "audio" commands; the state carries what
//   is set now as `subtitles` and `audio`). Streaming's own choice and its add-on subtitles go along into the window.
// - Sleep: the video glides to the middle under the keyhole, fades and pauses as the screen goes black, and waits paused
//   in its corner after waking (pipSleep / pipWake, from motion/sleep.tsx; board T21Sleep).
import { api, isTauri } from "../../api";
import { mediaSession } from "../../asterApi";
import { pauseLocalMusicForPreview } from "../../music";
import { t } from "../../i18n";
import { gamesRunning, toast, useStore } from "../../store";
import { controlCenterChild } from "../../controlCenterWindow";
import { pipDockSlot } from "../controlCenter/pipDock"; // build/2.1-cc's registry: the Player card's slot in any window
import { core } from "../coreApi";
import { setVideoAudible } from "../music/queueHold";
import { reducedMotion } from "../motion/common";
import { pipUpNext, waitForNextInPip } from "../streams/pipNext";
import { setPipChordHandler } from "./inputHooks";
import { eternalSettings } from "../settings";
import { PipSeriesCopy, PIP_START_GRACE_MS, type PipEpisodeSource } from "./pipSeries";
import type { PipCorner, PipSize, PipState } from "./pip";
import { BIG_IDLE_MS, BIG_ROW, bigMayFade, bigRowEnabled, pressActsWhileFaded, settleBigFocus, stepBigFocus, type BigButton, type BigRowState } from "./pipBigRow";
import { CONFIRM_MS } from "../controls/map";
import "./media.css"; // 2.0.0: the Player card's slot (.core-pip-dock) lives in the main window

export type { PipCorner, PipSize } from "./pip";
/** 2.2.0: subtitles that go along with the video (add-on subtitles Streaming had added), and the tracks chosen there. */
export type PipSubtitle = { url: string; lang?: string; title?: string };
export type PipWish = { sub?: { lang?: string; title?: string } | null; audio?: { lang?: string; title?: string } };
export type PipSource =
  | { kind: "html"; url: string; at: number; title: string; subtitles?: PipSubtitle[]; wish?: PipWish }
  | { kind: "mpv"; url: string; at: number; title: string; subtitles?: PipSubtitle[]; wish?: PipWish };
type Report = { position: number; duration: number; playing: boolean; ended?: boolean; volume?: number;
  /** 2.2.0: the address the window plays now, and the values of its subtitle and audio buttons. */
  url?: string; tracks?: { subtitles?: string | null; audio?: string }; wish?: PipWish;
  /** 2.3.0: how many audio tracks it has (the big view's Audio button needs two). */
  audioCount?: number };
/** A place on the screen in physical pixels, as Rust's pip_glide takes it. */
export type PipRect = { x: number; y: number; width: number; height: number };
/** A box on a page, in its CSS pixels. */
export type PipBox = { left: number; top: number; width: number; height: number };

const CORNERS: PipCorner[] = ["bottom-right", "bottom-left", "top-left", "top-right"];
const SIZES: PipSize[] = ["small", "medium", "large"];
const KEY = "core.pip";

/** Where the video came from; "own": an episode picture in picture found and started itself (2.2.0). */
type Origin = { kind: "html"; element: HTMLVideoElement } | { kind: "mpv" } | { kind: "own" };
type Active = {
  source: PipSource; origin: Origin; report: Report; resumeMusic?: () => void; aspect?: number;
  /** 2.1.0: shown on the Player card and in the big view. */
  detail?: string;
  /** 2.1.0: it came from Streaming's player while a series played (the next episode can follow it). */
  series: boolean;
  /** 2.2.0: its own copy of that series, so the next episode needs no Streaming player. */
  own?: PipSeriesCopy;
};
let active: Active | null = null;
let place: { corner: PipCorner; size: PipSize } = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { corner: CORNERS.includes(saved.corner) ? saved.corner : "bottom-right", size: SIZES.includes(saved.size) ? saved.size : "medium" };
  } catch { return { corner: "bottom-right", size: "medium" }; }
})();
let busy = false;
/** 2.1.0: the big view is up. */
let big = false;

function publish() {
  const detail: PipState = active
    ? { active: true, title: active.source.title, position: active.report.position, duration: active.report.duration, playing: active.report.playing,
        corner: place.corner, size: place.size, aspect: active.aspect, volume: active.report.volume ?? 100, detail: active.detail, big,
        // build/2.1-cc's Player card reads the detail line as `source`, and offers Next while a series has one.
        source: active.detail, ...upNextState(),
        // 2.2.0: what the Player's Subtitles and Audio buttons show (undefined: nothing to switch, null: subtitles off).
        subtitles: active.report.tracks?.subtitles, audio: active.report.tracks?.audio }
    : { active: false };
  window.dispatchEvent(new CustomEvent("core:pip-state", { detail }));
}

// ---- A clean title (2.1.0) ------------------------------------------------------------------------------------------

const QUALITY = /\b(2160p|4k|1080p|720p|576p|480p)\b/i;
/** Words that start the technical tail of a release name ("MULTi.1080p.DSNP.WEB-DL…"). */
const TAIL = /\b(2160p|1080p|720p|576p|480p|4k|uhd|hdr\d*|multi|web[- ]?(dl|rip)?|bluray|blu[- ]?ray|brrip|bdrip|dvdrip|hdtv|x26[45]|h\.?26[45]|hevc|avc|aac\d*|ddp?\d*|atmos|remux|proper|repack|dsnp|amzn|nf|hmax|atvp|dsny|10bit)\b.*$/i;

/** "The.Simpsons.S01E01.MULTi.1080p.DSNP.WEB-DL.mkv" → "The Simpsons · S1 E1"; `show` is the series' own name, if known. */
export function cleanVideoTitle(raw: string, show?: string): string {
  let text = raw.trim();
  try { if (/^[a-z]+:\/\//i.test(text)) text = decodeURIComponent(new URL(text).pathname.split("/").pop() ?? text); } catch { /* keep it */ }
  text = text.replace(/\.(mkv|mp4|m4v|avi|webm|mov|ts|m2ts)$/i, "");
  const dotted = /[._]/.test(text) && !/\s/.test(text);
  if (dotted) text = text.replace(/[._]+/g, " ");
  const episode = /\bS(\d{1,2})[ ._-]?E(\d{1,3})\b/i.exec(text);
  const code = episode ? `S${Number(episode[1])} E${Number(episode[2])}` : "";
  let name = episode ? text.slice(0, episode.index).trim() : text.replace(TAIL, "").trim();
  name = name.replace(/[\s\-–·]+$/u, "").replace(/\s{2,}/g, " ");
  if (show?.trim()) name = show.trim();
  if (!name) name = t("Video");
  return code ? `${name} · ${code}` : name;
}

function detailFor(source: PipSource, fromStreaming: boolean): string | undefined {
  const found = QUALITY.exec(source.url)?.[1] ?? QUALITY.exec(source.title)?.[1];
  const quality = found ? (/^4k$/i.test(found) ? "4K" : found.toLowerCase()) : "";
  const parts = [fromStreaming ? "Stremio" : "", quality].filter(Boolean);
  return parts.length ? parts.join(" · ") : undefined;
}

/** The video playing on a Core page, if any (the biggest one that is actually playing, with its sound). */
function playingVideo(): HTMLVideoElement | null {
  // Muted ones are backdrops (Home's trailers), not something being watched.
  const videos = [...document.querySelectorAll("video")].filter((video) => !video.paused && !video.ended && !video.muted && video.readyState >= 2
    && video.currentSrc && !video.currentSrc.startsWith("blob:") && video.getBoundingClientRect().width > 160);
  return videos.sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0] ?? null;
}

async function playingMpv(): Promise<PipSource | null> {
  try {
    const mpv = await import("../../cinemaMpv");
    const [path, pause, position, title] = await Promise.all([mpv.getText("path"), mpv.getText("pause"), mpv.getText("time-pos"), mpv.getText("media-title")]);
    if (!path || pause === "yes") return null;
    return { kind: "mpv", url: path, at: Number(position) || 0, title: title || path, ...await mpvTracks() };
  } catch { return null; }
}

type MpvTrackNode = { type?: string; lang?: string; title?: string; selected?: boolean; external?: boolean; "external-filename"?: string };
const httpsOnly = (url: string | undefined) => { try { return !!url && new URL(url).protocol === "https:"; } catch { return false; } };

/** 2.2.0: the add-on subtitles Streaming's player added, and the subtitle and audio track chosen there. */
async function mpvTracks(): Promise<{ subtitles?: PipSubtitle[]; wish?: PipWish }> {
  try {
    const libmpv = await import("tauri-plugin-libmpv-api");
    const list = await libmpv.getProperty<unknown>("track-list", "node");
    if (!Array.isArray(list)) return {};
    const tracks = list as MpvTrackNode[];
    const subtitles = tracks.filter((track) => track.type === "sub" && track.external && httpsOnly(track["external-filename"]))
      .map((track) => ({ url: track["external-filename"]!, lang: track.lang, title: track.title }));
    const sub = tracks.find((track) => track.type === "sub" && track.selected);
    const audio = tracks.find((track) => track.type === "audio" && track.selected);
    const hasSubs = tracks.some((track) => track.type === "sub");
    return { subtitles, wish: { sub: sub ? { lang: sub.lang, title: sub.title } : hasSubs ? null : undefined,
      audio: audio ? { lang: audio.lang, title: audio.title } : undefined } };
  } catch { return {}; }
}

/** 2.2.0: a web video's own subtitle tracks (<track> elements) and the one showing. */
function htmlTracks(element: HTMLVideoElement): { subtitles?: PipSubtitle[]; wish?: PipWish } {
  const subtitles = [...element.querySelectorAll("track")].filter((track) => httpsOnly(track.src) && /^(subtitles|captions)$/.test(track.kind || "subtitles"))
    .map((track) => ({ url: track.src, lang: track.srclang || undefined, title: track.label || undefined }));
  const showing = [...element.textTracks].find((track) => track.mode === "showing");
  return { subtitles, wish: { sub: showing ? { lang: showing.language || undefined, title: showing.label || undefined } : subtitles.length ? null : undefined } };
}

async function pauseMusic(): Promise<(() => void) | undefined> {
  const local = pauseLocalMusicForPreview();
  if (local) return () => void local(400);
  try {
    const session = await mediaSession(undefined, false, "youtubeMusic");
    if (session?.playing) {
      await mediaSession("pause", false, "youtubeMusic");
      return () => void mediaSession("play", false, "youtubeMusic").catch(() => {});
    }
  } catch { /* nothing to pause */ }
  return undefined;
}

async function emitToPip(event: string, payload: unknown) {
  const { emitTo } = await import("@tauri-apps/api/event");
  await emitTo("core-pip", event, payload);
}

/** The user's accent (Core's crimson by default, teal for him), for the big view's Play and seek bar. */
const accent = () => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#E0314A";

/** View + Menu: into the corner; again, the big view; again, back to the corner (2.1.0). */
export async function togglePip() {
  if (!isTauri || busy) return;
  if (active) return setBig(!big);
  busy = true;
  try {
    const element = playingVideo();
    const raw: PipSource | null = element
      ? { kind: "html", url: element.currentSrc, at: element.currentTime, title: element.dataset.corePipTitle || document.title || t("Video"), ...htmlTracks(element) }
      : await playingMpv();
    if (!raw) { toast(t("Nothing's playing to tuck into a corner.")); return; }
    // A series playing in Streaming (its mpv, or its web player's own video) can carry on into the next episode.
    const next = pipUpNext();
    const series = !!next && (raw.kind === "mpv" || !!element?.classList.contains("aster-native-video"));
    const source: PipSource = { ...raw, title: element?.dataset.corePipTitle || cleanVideoTitle(raw.title, series ? next?.show : undefined) };
    const origin: Origin = element ? { kind: "html", element } : { kind: "mpv" };
    if (element) element.pause();
    else await import("../../cinemaMpv").then((mpv) => mpv.setProperty("pause", true)).catch(() => {});
    // 2.2.0: its own copy of the series, so the next episode needs no Streaming player.
    let own: PipSeriesCopy | undefined;
    try { const copy = series ? next?.series?.() : undefined; own = copy ? new PipSeriesCopy(copy) : undefined; } catch { own = undefined; }
    active = { source, origin, report: { position: source.at, duration: 0, playing: true }, series, own, detail: detailFor(raw, raw.kind === "mpv" || series) };
    resetNext();
    active.resumeMusic = await pauseMusic();
    stages = {};
    big = false;
    await core("pip_place", place);
    setVideoAudible(true);
    duck();
    publish();
    // The game the player was in goes back in front; the video stays above it.
    const running = gamesRunning(useStore.getState())[0];
    if (running) void api.switchToGame(running.id).catch(() => {});
  } catch (error) {
    active = null;
    toast(t("Picture in picture didn't open."), "warn");
    console.warn("[core] pip", error);
  } finally { busy = false; }
}

/** 2.1.0 (T20Pip): grow to about 85% of the screen with its controls, or shrink back where it belongs. */
export async function setBig(on: boolean) {
  if (!active || big === on) return;
  big = on;
  const ms = reducedMotion() ? 0 : 280;
  void emitToPip("core-pip-command", { cmd: "big", on, accent: accent(), corner: place.corner }).catch(() => {});
  // 2.3.0: the row's focus starts on Pause; the controls fade after 10 s.
  bigHolding = false; bWoke = false;
  if (on) { bigFocus = "play"; sendFocus(); wakeBig(); } else { window.clearTimeout(idleTimer); bigFaded = false; }
  try {
    if (on) await core("pip_big", { on: true, aspect: active.aspect, ms });
    else { await core("pip_big", { on: false }); await settle(ms); }
  } catch (error) {
    big = false;
    console.warn("[core] pip big", error);
    void emitToPip("core-pip-command", { cmd: "big", on: false }).catch(() => {});
  }
  publish();
}
export const pipBig = () => big;

/** The last word from the window before it goes: where the video got to. */
async function finalReport(): Promise<Report | null> {
  if (!active) return null;
  const { listen } = await import("@tauri-apps/api/event");
  return new Promise<Report | null>((resolve) => {
    let done = false;
    let stop: (() => void) | undefined;
    const finish = (report: Report | null) => { if (done) return; done = true; stop?.(); resolve(report); };
    void listen<Report>("core-pip-final", ({ payload }) => finish(payload), { target: "main" }).then((unlisten) => { stop = unlisten; if (done) unlisten(); });
    void emitToPip("core-pip-command", { cmd: "stop" }).catch(() => finish(null));
    window.setTimeout(() => finish(null), 900);
  });
}

function ended() {
  active = null;
  stages = {};
  big = false;
  pictureWait?.done(false);
  resetNext();
  waitForNextInPip(null);
  setVideoAudible(false);
}

/** Back to full screen at the same second; Core comes in front. */
export async function backToFullScreen() {
  if (!active || busy) return;
  // 2.2.0: an episode picture in picture started itself has no full-screen player behind it: it takes the big view.
  if (active.origin.kind === "own") { api.log("info", "Core pip: this episode plays only here; the big view instead of full screen"); return void setBig(true); }
  busy = true;
  const was = active;
  try {
    const report = (await finalReport()) ?? was.report;
    ended();
    await core("pip_close", { front: true });
    if (was.origin.kind === "html") {
      const element = was.origin.element;
      if (element.isConnected) { element.currentTime = report.position; if (!report.ended) void element.play().catch(() => {}); }
    } else {
      const mpv = await import("../../cinemaMpv");
      await mpv.command("seek", [report.position, "absolute"]).catch(() => {});
      if (!report.ended) await mpv.setProperty("pause", false).catch(() => {});
    }
  } finally { busy = false; publish(); }
}

/** Hold B on the Player card (or in the big view): the video stops where it got to and the music carries on. */
export async function closePip() {
  if (!active || busy) return;
  busy = true;
  const was = active;
  try {
    const report = (await finalReport()) ?? was.report;
    if (was.origin.kind === "own") was.own?.record(report.position, report.duration); // 2.2.0: for Continue watching
    ended();
    await core("pip_close", { front: false });
    if (was.origin.kind === "html" && was.origin.element.isConnected) was.origin.element.currentTime = report.position;
    else if (was.origin.kind === "mpv") await import("../../cinemaMpv").then((mpv) => mpv.command("seek", [report.position, "absolute"])).catch(() => {});
    was.resumeMusic?.();
  } finally { busy = false; publish(); }
}

async function move(change: Partial<typeof place>) {
  place = { ...place, ...change };
  try { localStorage.setItem(KEY, JSON.stringify(place)); } catch { /* kept for this session */ }
  if (!big) await settle(GLIDE_MS);
  publish();
}

// ---- Where the window is: its corner, the Player card's slot, Warp's middle, or the big view ---------------------------

const GLIDE_MS = 300;
type Label = "main" | "control-center";
type Stage = { label: Label; box: PipBox; view: { width: number; height: number } };
/** The places that take it from its corner for a while; Warp wins over the Player card, the big view over both, and
 *  2.2.0's sleep (the middle under the keyhole) over all of them. */
let stages: { warp?: Stage; dock?: Stage; sleep?: Stage } = {};

/** Moves the window to where it belongs now, over `ms` (none with Reduce Motion). */
async function settle(ms: number) {
  if (!active) return;
  const glide = reducedMotion() ? 0 : ms;
  if (big) { await core("pip_big", { on: true, aspect: active.aspect, ms: glide }).catch(() => {}); return; }
  const target = stages.sleep ?? stages.warp ?? stages.dock;
  // 2.2.0: Rust hears with each move whether Warp's middle holds the video (a launch is on: it never gives up the top).
  const warp = !!stages.warp && !stages.sleep;
  if (target) {
    const { label, box, view } = target;
    await core("pip_dock", { label, rect: { x: box.left, y: box.top, width: box.width, height: box.height }, view, ms: glide, warp })
      .catch((error) => dockFailed(`${warp ? "Warp's middle" : "the Player card"} (${label}): ${String(error)}`));
  } else await core("pip_place", { ...place, aspect: active.aspect, glide, warp }).catch(() => {});
}

/** 2.2.0: a move that failed names itself in Core's log (2.1.0 only told the devtools). */
let dockFailedSaid = "";
function dockFailed(what: string) {
  if (dockFailedSaid === what) return;
  dockFailedSaid = what;
  api.log("warn", `Core pip: couldn't move onto ${what}`);
}

const near = (a: PipBox, b: PipBox) => Math.abs(a.left - b.left) < 2 && Math.abs(a.top - b.top) < 2 && Math.abs(a.width - b.width) < 2
  && Math.abs(a.height - b.height) < 2;

/** Warp's middle (warpPip.tsx) or the Player card's slot, as a box on a page (the main window unless `label` says), or
 *  null to give it back. */
export function setPipStage(kind: "warp" | "dock" | "sleep", box: PipBox | null, ms = GLIDE_MS, label: Label = "main",
  view = { width: window.innerWidth, height: window.innerHeight }) {
  const before = stages[kind];
  if (!box) { if (!before) return; delete stages[kind]; }
  else {
    if (before && before.label === label && near(before.box, box)) return;
    stages[kind] = { label, box, view };
  }
  void settle(ms);
}

// ---- Sleep (2.2.0, board T21Sleep) -------------------------------------------------------------------------------------

/** The middle under the keyhole for a picture of `aspect`, in page pixels, as on the board: a third of the screen's
 *  width, centred a little above the middle. */
export function sleepPipBox(aspect: number, width = window.innerWidth, height = window.innerHeight): PipBox {
  const w = Math.min(width * .333, height * .444 * aspect);
  const h = w / aspect;
  return { left: (width - w) / 2, top: height * .465 - h / 2, width: w, height: h };
}

let sleeping = false;
const sleepTimers: number[] = [];

/** Core is about to sleep the PC (motion/sleep.tsx). With the animation: at 0.4 s the video glides to the middle under
 *  the keyhole, from 3.3 s it fades to black and its sound away, then it pauses. Without it (Reduce Motion, a game in
 *  front, switched off): it pauses where it is. Returns whether a video was in picture in picture. */
export function pipSleep(animate: boolean): boolean {
  if (!active) return false;
  sleeping = true;
  sleepTimers.splice(0).forEach((timer) => window.clearTimeout(timer));
  api.log("info", `Core pip: sleep (${animate ? "to the middle, then dark" : "paused where it is"})`);
  if (big) void setBig(false);
  if (!animate) { void emitToPip("core-pip-command", { cmd: "sleep", ms: 0 }).catch(() => {}); return true; }
  sleepTimers.push(window.setTimeout(() => { if (sleeping && active) setPipStage("sleep", sleepPipBox(pipAspect()), 600); }, 400));
  sleepTimers.push(window.setTimeout(() => { if (sleeping) void emitToPip("core-pip-command", { cmd: "sleep", ms: 1600 }).catch(() => {}); }, 3300));
  return true;
}

/** "1:05", "1:02:10". */
function clockAt(seconds: number) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

/** After waking (or a sleep that didn't happen): the video waits, paused, back in its corner; a notice says where. */
export function pipWake() {
  if (!sleeping) return;
  sleeping = false;
  sleepTimers.splice(0).forEach((timer) => window.clearTimeout(timer));
  if (!active) return;
  setPipStage("sleep", null, 0);
  void emitToPip("core-pip-command", { cmd: "wake" }).catch(() => {});
  toast(t("Your video waits in its corner, paused at {time}.", { time: clockAt(active.report.position) }), "info");
}

/** The picture's shape, once its page has found it (16:9 until then). */
export const pipAspect = () => active?.aspect ?? 16 / 9;
export const pipActive = () => !!active;

/** A box on Core's page as a place on the screen (Core's window fills the screen it's on). Kept for other callers;
 *  picture in picture itself now places from the page (pip_dock), which counts the window's zoom and DPI. */
export function screenRect(box: PipBox, view: Window = window): PipRect {
  const scale = view.devicePixelRatio || 1;
  return { x: Math.round((view.screenX + box.left) * scale), y: Math.round((view.screenY + box.top) * scale),
    width: Math.round(box.width * scale), height: Math.round(box.height * scale) };
}

/** The Player card's slot: the one the card registered (build/2.1-cc's pipDock.ts, in whichever window draws it), else
 *  one found in the Control Center's own window over a game, or on Core's page. */
function findDock(): { slot: HTMLElement; label: Label; win: Window } | null {
  const registered = pipDockSlot();
  const view = registered?.ownerDocument.defaultView;
  if (registered && view) return { slot: registered, label: view === window ? "main" : "control-center", win: view };
  const child = controlCenterChild();
  if (child) {
    try {
      const slot = child.document.querySelector<HTMLElement>("[data-core-pip-dock]");
      if (slot) return { slot, label: "control-center", win: child };
    } catch { /* the window is going */ }
  }
  if (document.hidden) return null;
  const slot = document.querySelector<HTMLElement>("[data-core-pip-dock]");
  return slot ? { slot, label: "main", win: window } : null;
}

let dockSaid = "";
function dockLog(what: string) {
  if (dockSaid === what) return;
  dockSaid = what;
  api.log("info", `Core pip: ${what}`);
}

/** While the Control Center shows the Player card's slot, the video sits on it; it waits for the card to settle. */
function watchDock() {
  let last: { label: Label; box: PipBox } | null = null;
  const tick = () => {
    if (!active) { last = null; return; }
    const found = findDock();
    const rect = found?.slot.getBoundingClientRect();
    if (!found || !rect || rect.width < 40 || rect.height < 24) {
      if (last) dockLog("left the Player card");
      last = null;
      setPipStage("dock", null);
      return;
    }
    const box = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    const still = !!last && last.label === found.label && near(last.box, box);
    if (!last) dockLog(`on the Player card (${found.label === "main" ? "Core" : "over a game"})`);
    last = { label: found.label, box };
    if (still) setPipStage("dock", box, GLIDE_MS, found.label, { width: found.win.innerWidth, height: found.win.innerHeight });
  };
  window.setInterval(tick, 120);
  // The main page is throttled behind a game: while the Control Center's own window is open, its clock drives the look.
  let childTimer: { win: Window; id: number } | null = null;
  const follow = () => {
    const child = controlCenterChild();
    if (childTimer && childTimer.win !== child) {
      try { if (!childTimer.win.closed) childTimer.win.clearInterval(childTimer.id); } catch { /* gone */ }
      childTimer = null;
    }
    if (child && !childTimer) {
      try { childTimer = { win: child, id: child.setInterval(tick, 120) }; } catch { childTimer = null; }
    }
    tick();
  };
  useStore.subscribe((state, previous) => {
    if (state.overlay === previous.overlay) return;
    // The Control Center opened: the big view makes way for it.
    if (state.overlay === "menu" && big) void setBig(false);
    follow();
    window.setTimeout(follow, 400);
    window.setTimeout(follow, 1200);
  });
}

// ---- The next episode, inside picture in picture (2.1.0) ----------------------------------------------------------------

/** The card's countdown, and how near the end it comes up (as Streaming's own card). */
const COUNTDOWN_S = 10;
const LEAD_S = 30;
/** How long the next episode may take to start before picture in picture gives up on it. */
const NEXT_WAIT_MS = 120_000;
type NextCard = { phase: "idle" | "count" | "starting"; left: number; at: number; dismissed: boolean; timer?: number };
let nextCard: NextCard = { phase: "idle", left: COUNTDOWN_S, at: 0, dismissed: false };

/** What comes next: picture in picture's own copy of the series (2.2.0), or Streaming's word while its player is up. */
type Up = { show: string; title: string; code: string; auto: boolean; prepare: () => void };
function currentUp(): Up | undefined {
  if (!active?.series) return undefined;
  const own = active.own;
  if (own) {
    const mine = own.upNext();
    return mine ? { show: own.show, ...mine, auto: eternalSettings().autoPlayNext, prepare: () => own.prepare() } : undefined;
  }
  const up = pipUpNext();
  return up ? { show: up.show, title: up.title, code: up.code, auto: up.auto, prepare: up.prepare } : undefined;
}

/** For the Player card: whether a next episode can follow, and what it is. */
function upNextState(): { hasNext: boolean; upNext?: { title: string; detail?: string }[] } {
  const up = currentUp();
  return up ? { hasNext: true, upNext: [{ title: up.title, detail: up.code || undefined }] } : { hasNext: false };
}

function resetNext() {
  if (nextCard.timer) window.clearTimeout(nextCard.timer);
  nextCard = { phase: "idle", left: COUNTDOWN_S, at: 0, dismissed: false };
}

function showNext(failed = false) {
  const up = currentUp();
  const shown = failed || nextCard.phase !== "idle" && !!up;
  // 2.3.0: in the big view the card brings the controls back and puts the focus on Next, so A plays it.
  if (big && shown && nextCard.phase === "count" && bigFocus !== "next") { bigFocus = settleBigFocus("next", rowState()); wakeBig(); }
  void emitToPip("core-pip-command", { cmd: "next", show: shown, title: up?.title ?? "", code: up?.code ?? "",
    left: Math.max(0, Math.ceil(nextCard.left)), starting: nextCard.phase === "starting", failed, accent: accent() }).catch(() => {});
}

/** Each report from the window: near the end of a series' episode the Next card comes up and counts down. Returns
 *  whether the next episode is on its way (the window then stays open at the end). */
function followNext(report: Report) {
  if (!active?.series) return false;
  const up = currentUp();
  if (!up?.auto || nextCard.dismissed) return false;
  if (nextCard.phase === "starting") return true;
  const nearEnd = report.duration > LEAD_S * 4 && report.position >= report.duration - LEAD_S;
  const now = performance.now();
  if (nextCard.phase === "idle") {
    if (!nearEnd && !report.ended) return false;
    nextCard = { ...nextCard, phase: "count", left: COUNTDOWN_S, at: now };
    up.prepare();
    showNext();
    return true;
  }
  // Seeking back out of the last stretch puts the card away.
  if (!nearEnd && !report.ended) { resetNext(); showNext(); return false; }
  if (report.playing || report.ended) nextCard.left -= (now - nextCard.at) / 1000;
  nextCard.at = now;
  if (nextCard.left <= 0) void playNextInPip();
  else showNext();
  return true;
}

/** A in the big view while the card shows, or the countdown's end: the next episode, here. */
async function playNextInPip() {
  const was = active;
  if (!was || nextCard.phase === "starting" || !currentUp()) return;
  nextCard.phase = "starting";
  showNext();
  api.log("info", "Core pip: the next episode, in picture in picture");
  if (was.own) return playOwnNext(was, was.own);
  playThroughStreaming(was);
}

/** 2.2.0: picture in picture finds and starts the next episode itself, source after source (pipSeries.ts). */
async function playOwnNext(was: Active, own: PipSeriesCopy) {
  // The episode that's ending counts as watched (Continue watching moves on).
  own.record(was.report.position, was.report.duration);
  const sources = await own.sources().catch((): PipEpisodeSource[] => []);
  if (active !== was) return;
  const up = own.upNext();
  for (const [index, source] of sources.entries()) {
    api.log("info", `Core pip: next episode, source ${index + 1} of ${sources.length} (${source.stream.provider ?? "add-on"})`);
    const name = up ? (up.code ? `${own.show || up.title} · ${up.code.replace(" · ", " ")}` : up.title) : t("Next episode");
    const next: PipSource = { kind: "mpv", url: source.url, at: 0, title: name,
      subtitles: source.subtitles.filter((sub) => !!sub.url).map((sub) => ({ url: sub.url, lang: sub.lang })),
      wish: was.report.wish ?? was.source.wish };
    was.source = next;
    was.origin = { kind: "own" };
    was.report = { position: 0, duration: 0, playing: true, volume: was.report.volume, wish: next.wish };
    was.detail = detailFor(next, true);
    void emitToPip("core-pip-command", { cmd: "swap", source: next }).catch(() => {});
    publish();
    const started = await waitForPicture(source.url, PIP_START_GRACE_MS);
    if (active !== was) return;
    if (started) {
      own.advance(source);
      resetNext();
      showNext();
      publish();
      return;
    }
    api.log("warn", `Core pip: no picture in time from source ${index + 1}`);
  }
  // Nothing it could open itself: a torrent-only show still goes through Streaming while its player is on this show.
  const streaming = pipUpNext();
  if (streaming && up && streaming.title === up.title && streaming.code === up.code) {
    api.log("info", `Core pip: ${sources.length ? "none of its own sources started" : "only torrents for the next episode"}; Streaming's player starts it`);
    return playThroughStreaming(was);
  }
  ownGaveUp(sources.length ? "none of its sources started" : "nothing picture in picture can open");
}

/** 2.2.0: the window plays `url` and shows a picture within `ms`. */
let pictureWait: { url: string; done: (ok: boolean) => void } | null = null;
function waitForPicture(url: string, ms: number) {
  pictureWait?.done(false);
  return new Promise<boolean>((resolve) => {
    const timer = window.setTimeout(() => finish(false), ms);
    const finish = (ok: boolean) => { window.clearTimeout(timer); if (pictureWait?.url === url) pictureWait = null; resolve(ok); };
    pictureWait = { url, done: finish };
  });
}

function ownGaveUp(why: string) {
  api.log("warn", `Core pip: the next episode didn't start (${why})`);
  resetNext();
  nextCard.dismissed = true;
  // The card says so for a while; the window stays, so the video doesn't simply vanish.
  showNext(true);
  window.setTimeout(() => { if (nextCard.dismissed) void emitToPip("core-pip-command", { cmd: "next", show: false }).catch(() => {}); }, 8000);
}

/** 2.1.0's way: Streaming's player starts the next episode behind the game, muted, and picture in picture takes it over. */
async function playThroughStreaming(was: Active) {
  const up = pipUpNext();
  if (!up) { ownGaveUp("Streaming's player has closed"); return; }
  // Streaming's player catches up to where the episode got to (so it counts as watched), then starts the next one, muted.
  const mpv = await import("../../cinemaMpv").catch(() => null);
  if (was.origin.kind === "html" && was.origin.element.isConnected) was.origin.element.currentTime = was.report.position;
  else if (was.origin.kind === "mpv") await mpv?.command("seek", [was.report.position, "absolute"]).catch(() => {});
  await mpv?.setProperty("mute", true).catch(() => {});
  const unmute = () => void mpv?.setProperty("mute", false).catch(() => {});
  nextCard.timer = window.setTimeout(() => { waitForNextInPip(null); gaveUp(unmute); }, NEXT_WAIT_MS);
  const stopTimer = () => { if (nextCard.timer) window.clearTimeout(nextCard.timer); };
  waitForNextInPip({
    started: (url) => { stopTimer(); was.own?.moveOn(); void takeOver(url, up.show, up.code, up.title, unmute); },
    failed: () => { stopTimer(); gaveUp(unmute); },
  });
  window.setTimeout(() => up.play(), 350);
}

function gaveUp(unmute: () => void) {
  unmute();
  // 2.2.0: the card says so and the window stays (2.1.0 closed it at the end, and the video simply vanished).
  ownGaveUp("Streaming's player gave up");
}

/** Streaming's player shows the next episode's first picture: picture in picture takes it from there. */
async function takeOver(url: string, show: string, code: string, title: string, unmute: () => void) {
  if (!active) { unmute(); return; }
  const videos = [...document.querySelectorAll("video")];
  const element = videos.find((video) => video.currentSrc === url || video.src === url)
    ?? videos.find((video) => video.classList.contains("aster-native-video") && !video.paused) ?? null;
  let at = 0;
  let tracks: { subtitles?: PipSubtitle[]; wish?: PipWish } = {};
  if (element) { at = element.currentTime; element.pause(); tracks = htmlTracks(element); }
  else {
    const mpv = await import("../../cinemaMpv").catch(() => null);
    at = Number(await mpv?.getText("time-pos").catch(() => null)) || 0;
    await mpv?.setProperty("pause", true).catch(() => {});
    tracks = await mpvTracks();
  }
  unmute();
  const name = code ? `${show || title} · ${code.replace(" · ", " ")}` : title;
  const source: PipSource = element ? { kind: "html", url, at, title: name, ...tracks } : { kind: "mpv", url, at, title: name, ...tracks };
  active.source = source;
  active.origin = element ? { kind: "html", element } : { kind: "mpv" };
  active.report = { position: at, duration: 0, playing: true, volume: active.report.volume };
  active.detail = detailFor(source, true);
  resetNext();
  showNext();
  void emitToPip("core-pip-command", { cmd: "swap", source }).catch(() => {});
  publish();
}

// ---- The game's sound, and theme music (2.0.0) ----------------------------------------------------------------------

/** The running games' folders: their sound is lowered while the video plays. */
function duck() {
  if (!active) return;
  const state = useStore.getState();
  const dirs = gamesRunning(state).map((entry) => state.games.find((game) => game.id === entry.id)?.installDir)
    .filter((dir): dir is string => !!dir);
  void core("pip_duck", { on: true, dirs }).catch(() => {});
}

function volume(level: number) {
  if (!active) return;
  const next = Math.max(0, Math.min(100, Math.round(level)));
  active.report = { ...active.report, volume: next };
  publish();
  void emitToPip("core-pip-command", { cmd: "volume", level: next }).catch(() => {});
}

function command(cmd: string, level?: number) {
  switch (cmd) {
    case "volume": if (typeof level === "number") volume(level); return;
    case "report": return publish();
    case "toggle": case "play-pause": return void emitToPip("core-pip-command", { cmd: "play-pause" }).catch(() => {});
    case "seek+10": case "forward-10": return void emitToPip("core-pip-command", { cmd: "seek", by: 10 }).catch(() => {});
    case "seek-10": case "back-10": return void emitToPip("core-pip-command", { cmd: "seek", by: -10 }).catch(() => {});
    case "corner": return void move({ corner: CORNERS[(CORNERS.indexOf(place.corner) + 1) % CORNERS.length] });
    case "size": return void move({ size: SIZES[(SIZES.indexOf(place.size) + 1) % SIZES.length] });
    case "close": return void closePip();
    case "full": return void backToFullScreen();
    case "big": return void setBig(!big);
    // build/2.1-cc's Player extended view: Next plays the next episode of the series now.
    case "next": if (active?.series && currentUp()) void playNextInPip(); return;
    // 2.2.0: the Player's Subtitles and Audio buttons move each to the next track.
    case "subtitles": return void emitToPip("core-pip-command", { cmd: "sub-next" }).catch(() => {});
    case "audio": return void emitToPip("core-pip-command", { cmd: "audio-next" }).catch(() => {});
  }
}

// ---- The big view's row (2.3.0, T22PiP) -----------------------------------------------------------------------------

let bigFocus: BigButton = "play";
let bigFaded = false;
let bigHolding = false;
/** A press of B that only brought the faded controls back: its letting go doesn't shrink the video. */
let bWoke = false;
let idleTimer = 0;
let sentRow = "";

function rowState(): BigRowState {
  return { subtitles: active?.report.tracks?.subtitles, audio: active?.report.tracks?.audio, audioTracks: active?.report.audioCount,
    hasNext: !!active?.series && !!currentUp(), canFull: active?.origin.kind !== "own" };
}

/** Tells the window which button has the focus and which can be pressed (drawn greyed out otherwise). */
function sendFocus() {
  const state = rowState();
  bigFocus = settleBigFocus(bigFocus, state);
  const enabled = BIG_ROW.filter((button) => bigRowEnabled(button, state));
  sentRow = `${bigFocus}|${enabled.join(",")}`;
  void emitToPip("core-pip-command", { cmd: "focus", button: bigFocus, enabled }).catch(() => {});
}

/** The controls are back, and fade again after 10 s without a press (never while paused, counting down or holding B). */
function wakeBig() {
  window.clearTimeout(idleTimer);
  if (bigFaded) { bigFaded = false; void emitToPip("core-pip-command", { cmd: "idle", on: false }).catch(() => {}); }
  if (!big) return;
  idleTimer = window.setTimeout(function fade() {
    if (!big || !active) return;
    if (!bigMayFade({ playing: active.report.playing, nextShowing: nextCard.phase !== "idle", holding: bigHolding })) {
      idleTimer = window.setTimeout(fade, 1000);
      return;
    }
    bigFaded = true;
    void emitToPip("core-pip-command", { cmd: "idle", on: true }).catch(() => {});
  }, BIG_IDLE_MS);
}

/** Each report in the big view: the row follows the tracks and the next episode; pausing brings the controls back. */
function bigReport() {
  if (!big || !active) return;
  const state = rowState();
  const enabled = BIG_ROW.filter((button) => bigRowEnabled(button, state));
  if (`${settleBigFocus(bigFocus, state)}|${enabled.join(",")}` !== sentRow) sendFocus();
  if (bigFaded && !active.report.playing) wakeBig();
}

const flash = (name: string) => void emitToPip("core-pip-command", { cmd: "flash", button: name }).catch(() => {});

/** A on the focused button. */
function pressBig(button: BigButton) {
  flash(button);
  switch (button) {
    case "back": return command("back-10");
    case "play": return command("play-pause");
    case "forward": return command("forward-10");
    case "subtitles": return command("subtitles");
    case "audio": return command("audio");
    case "next": if (active?.series && currentUp()) void playNextInPip(); return;
    case "corner":
      void move({ corner: CORNERS[(CORNERS.indexOf(place.corner) + 1) % CORNERS.length] });
      return void emitToPip("core-pip-command", { cmd: "corner", corner: place.corner }).catch(() => {});
    case "full": return void backToFullScreen();
    case "close": return void closePip();
  }
}

function ring(on: boolean) {
  bigHolding = on;
  void emitToPip("core-pip-command", { cmd: "ring", on, ms: CONFIRM_MS }).catch(() => {});
}

/** 2.1.0: one button in the big view (PipBigInput.tsx hears it when Core is in front, Rust's pip.rs over a game).
 *  2.3.0 (T22PiP): left and right move the focus along the row and A presses it; LB/RB (and LT/RT) skip 10 s; up and down
 *  set the volume; B shrinks it to its corner and holding B for a second, with a ring, closes it. After 10 s the
 *  controls fade; the first press only brings them back. */
export function pipBigButton(button: string) {
  if (!active || !big) return;
  if (bigFaded && !pressActsWhileFaded(button)) { wakeBig(); return; }
  if (button === "b-down" && bigFaded) bWoke = true;
  wakeBig();
  switch (button) {
    case "a": return pressBig(bigFocus);
    case "left": case "right": {
      const next = stepBigFocus(bigFocus, button === "left" ? -1 : 1, rowState());
      if (next !== bigFocus) { bigFocus = next; sendFocus(); }
      return;
    }
    case "lb": case "lt": flash("back"); return command("back-10");
    case "rb": case "rt": flash("forward"); return command("forward-10");
    case "up": flash("volume"); return volume((active.report.volume ?? 100) + 10);
    case "down": flash("volume"); return volume((active.report.volume ?? 100) - 10);
    case "x": return pressBig("corner"); // meaning: options (the full-screen video exception keeps 2.1.0's corner)
    case "b-down": return ring(true); // meaning: closeThis (the ring fills while B is held)
    case "b-cancel": return ring(false);
    case "b":
      ring(false);
      if (bWoke) { bWoke = false; return; }
      return void setBig(false);
    case "hold-b": ring(false); bWoke = false; return void closePip(); // meaning: closeThis
  }
}

/** Main window only. */
export function watchPip() {
  setPipChordHandler(() => void togglePip());
  window.addEventListener("core:pip-command", (event) => {
    const detail = (event as CustomEvent<{ cmd?: string; level?: number }>).detail;
    if (typeof detail?.cmd === "string") command(detail.cmd, detail.level);
  });
  if (!isTauri) return;
  watchDock();
  // A game that starts while the video plays (behind Warp) gets its sound lowered too.
  useStore.subscribe((state, previous) => { if (active && state.running !== previous.running) duck(); });
  void import("@tauri-apps/api/event").then(({ listen }) => {
    // View + Menu while the game is in front (Rust hears it then): the big view, or back to the corner.
    void listen("core-pip-chord", () => void togglePip(), { target: "main" });
    // 2.1.0: the big view's buttons over a game.
    void listen<string>("core-pip-pad", ({ payload }) => pipBigButton(String(payload)), { target: "main" });
    // The window asks for its video once its page is ready.
    void listen("core-pip-ready", () => {
      if (!active) return;
      void emitToPip("core-pip-source", active.source).catch(() => {});
      if (big) void emitToPip("core-pip-command", { cmd: "big", on: true, accent: accent(), corner: place.corner }).catch(() => {});
    }, { target: "main" });
    // Its page found the picture's shape: the window takes it.
    void listen<{ aspect?: number; crop?: string }>("core-pip-shape", ({ payload }) => {
      const aspect = Number(payload?.aspect);
      if (payload?.crop) api.log("info", `Core pip: ${payload.crop}`);
      if (!active || !Number.isFinite(aspect) || aspect < .3 || aspect > 4) return;
      if (active.aspect && Math.abs(active.aspect - aspect) < .01) return;
      active.aspect = aspect;
      publish();
      if (big || !stages.warp && !stages.dock) void settle(220);
    }, { target: "main" });
    void listen<Report>("core-pip-report", ({ payload }) => {
      if (!active) return;
      active.report = { ...payload, volume: payload.volume ?? active.report.volume };
      bigReport(); // 2.3.0: the row follows the tracks and the next episode
      // 2.2.0: a next episode picture in picture started itself shows its first picture.
      if (pictureWait && payload.url === pictureWait.url && payload.duration > 0 && payload.position > .3) pictureWait.done(true);
      publish();
      const following = followNext(payload);
      // 2.2.0: never closes while a next episode is on its way or the card says it couldn't start.
      if (payload.ended && !following && !nextCard.dismissed && !pictureWait) void closePip();
    }, { target: "main" });
  });
}
