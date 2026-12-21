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
import type { PipCorner, PipSize, PipState } from "./pip";
import "./media.css"; // 2.0.0: the Player card's slot (.core-pip-dock) lives in the main window

export type { PipCorner, PipSize } from "./pip";
export type PipSource =
  | { kind: "html"; url: string; at: number; title: string }
  | { kind: "mpv"; url: string; at: number; title: string };
type Report = { position: number; duration: number; playing: boolean; ended?: boolean; volume?: number };
/** A place on the screen in physical pixels, as Rust's pip_glide takes it. */
export type PipRect = { x: number; y: number; width: number; height: number };
/** A box on a page, in its CSS pixels. */
export type PipBox = { left: number; top: number; width: number; height: number };

const CORNERS: PipCorner[] = ["bottom-right", "bottom-left", "top-left", "top-right"];
const SIZES: PipSize[] = ["small", "medium", "large"];
const KEY = "core.pip";

type Origin = { kind: "html"; element: HTMLVideoElement } | { kind: "mpv" };
type Active = {
  source: PipSource; origin: Origin; report: Report; resumeMusic?: () => void; aspect?: number;
  /** 2.1.0: shown on the Player card and in the big view. */
  detail?: string;
  /** 2.1.0: it came from Streaming's player while a series played (the next episode can follow it). */
  series: boolean;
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
        source: active.detail, ...upNextState() }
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
    return { kind: "mpv", url: path, at: Number(position) || 0, title: title || path };
  } catch { return null; }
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
      ? { kind: "html", url: element.currentSrc, at: element.currentTime, title: element.dataset.corePipTitle || document.title || t("Video") }
      : await playingMpv();
    if (!raw) { toast(t("Nothing's playing to tuck into a corner.")); return; }
    // A series playing in Streaming (its mpv, or its web player's own video) can carry on into the next episode.
    const next = pipUpNext();
    const series = !!next && (raw.kind === "mpv" || !!element?.classList.contains("aster-native-video"));
    const source: PipSource = { ...raw, title: element?.dataset.corePipTitle || cleanVideoTitle(raw.title, series ? next?.show : undefined) };
    const origin: Origin = element ? { kind: "html", element } : { kind: "mpv" };
    if (element) element.pause();
    else await import("../../cinemaMpv").then((mpv) => mpv.setProperty("pause", true)).catch(() => {});
    active = { source, origin, report: { position: source.at, duration: 0, playing: true }, series, detail: detailFor(raw, raw.kind === "mpv" || series) };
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
  resetNext();
  waitForNextInPip(null);
  setVideoAudible(false);
}

/** Back to full screen at the same second; Core comes in front. */
export async function backToFullScreen() {
  if (!active || busy) return;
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
/** The places that take it from its corner for a while; Warp wins over the Player card, the big view over both. */
let stages: { warp?: Stage; dock?: Stage } = {};

/** Moves the window to where it belongs now, over `ms` (none with Reduce Motion). */
async function settle(ms: number) {
  if (!active) return;
  const glide = reducedMotion() ? 0 : ms;
  if (big) { await core("pip_big", { on: true, aspect: active.aspect, ms: glide }).catch(() => {}); return; }
  const target = stages.warp ?? stages.dock;
  if (target) {
    const { label, box, view } = target;
    await core("pip_dock", { label, rect: { x: box.left, y: box.top, width: box.width, height: box.height }, view, ms: glide })
      .catch((error) => console.warn("[core] pip dock", error));
  } else await core("pip_place", { ...place, aspect: active.aspect, glide }).catch(() => {});
}

const near = (a: PipBox, b: PipBox) => Math.abs(a.left - b.left) < 2 && Math.abs(a.top - b.top) < 2 && Math.abs(a.width - b.width) < 2
  && Math.abs(a.height - b.height) < 2;

/** Warp's middle (warpPip.tsx) or the Player card's slot, as a box on a page (the main window unless `label` says), or
 *  null to give it back. */
export function setPipStage(kind: "warp" | "dock", box: PipBox | null, ms = GLIDE_MS, label: Label = "main",
  view = { width: window.innerWidth, height: window.innerHeight }) {
  const before = stages[kind];
  if (!box) { if (!before) return; delete stages[kind]; }
  else {
    if (before && before.label === label && near(before.box, box)) return;
    stages[kind] = { label, box, view };
  }
  void settle(ms);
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

/** For the Player card: whether a next episode can follow, and what it is. */
function upNextState(): { hasNext: boolean; upNext?: { title: string; detail?: string }[] } {
  const up = active?.series ? pipUpNext() : undefined;
  return up ? { hasNext: true, upNext: [{ title: up.title, detail: up.code || undefined }] } : { hasNext: false };
}

function resetNext() {
  if (nextCard.timer) window.clearTimeout(nextCard.timer);
  nextCard = { phase: "idle", left: COUNTDOWN_S, at: 0, dismissed: false };
}

function showNext() {
  const up = pipUpNext();
  const shown = nextCard.phase !== "idle" && !!up;
  void emitToPip("core-pip-command", { cmd: "next", show: shown, title: up?.title ?? "", code: up?.code ?? "",
    left: Math.max(0, Math.ceil(nextCard.left)), starting: nextCard.phase === "starting", accent: accent() }).catch(() => {});
}

/** Each report from the window: near the end of a series' episode the Next card comes up and counts down. Returns
 *  whether the next episode is on its way (the window then stays open at the end). */
function followNext(report: Report) {
  if (!active?.series) return false;
  const up = pipUpNext();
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
  const up = pipUpNext();
  const was = active;
  if (!up || !was || nextCard.phase === "starting") return;
  nextCard.phase = "starting";
  showNext();
  api.log("info", "Core pip: the next episode, in picture in picture");
  // Streaming's player catches up to where the episode got to (so it counts as watched), then starts the next one, muted.
  const mpv = await import("../../cinemaMpv").catch(() => null);
  if (was.origin.kind === "html" && was.origin.element.isConnected) was.origin.element.currentTime = was.report.position;
  else if (was.origin.kind === "mpv") await mpv?.command("seek", [was.report.position, "absolute"]).catch(() => {});
  await mpv?.setProperty("mute", true).catch(() => {});
  const unmute = () => void mpv?.setProperty("mute", false).catch(() => {});
  nextCard.timer = window.setTimeout(() => { waitForNextInPip(null); gaveUp(unmute); }, NEXT_WAIT_MS);
  const stopTimer = () => { if (nextCard.timer) window.clearTimeout(nextCard.timer); };
  waitForNextInPip({
    started: (url) => { stopTimer(); void takeOver(url, up.show, up.code, up.title, unmute); },
    failed: () => { stopTimer(); gaveUp(unmute); },
  });
  window.setTimeout(() => up.play(), 350);
}

function gaveUp(unmute: () => void) {
  unmute();
  api.log("warn", "Core pip: the next episode didn't start");
  resetNext();
  nextCard.dismissed = true;
  showNext();
  if (active?.report.ended) void closePip();
}

/** Streaming's player shows the next episode's first picture: picture in picture takes it from there. */
async function takeOver(url: string, show: string, code: string, title: string, unmute: () => void) {
  if (!active) { unmute(); return; }
  const videos = [...document.querySelectorAll("video")];
  const element = videos.find((video) => video.currentSrc === url || video.src === url)
    ?? videos.find((video) => video.classList.contains("aster-native-video") && !video.paused) ?? null;
  let at = 0;
  if (element) { at = element.currentTime; element.pause(); }
  else {
    const mpv = await import("../../cinemaMpv").catch(() => null);
    at = Number(await mpv?.getText("time-pos").catch(() => null)) || 0;
    await mpv?.setProperty("pause", true).catch(() => {});
  }
  unmute();
  const name = code ? `${show || title} · ${code.replace(" · ", " ")}` : title;
  const source: PipSource = element ? { kind: "html", url, at, title: name } : { kind: "mpv", url, at, title: name };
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
    case "next": if (active?.series && pipUpNext()) void playNextInPip(); return;
  }
}

/** 2.1.0: one button in the big view (PipBigInput.tsx hears it when Core is in front, Rust's pip.rs over a game). */
export function pipBigButton(button: string) {
  if (!active || !big) return;
  const flash = (name: string) => void emitToPip("core-pip-command", { cmd: "flash", button: name }).catch(() => {});
  switch (button) {
    case "a":
      if (nextCard.phase === "count") { void playNextInPip(); return; }
      flash("play");
      return command("play-pause");
    case "b": return void setBig(false);
    case "hold-b": return void closePip();
    case "x":
      void move({ corner: CORNERS[(CORNERS.indexOf(place.corner) + 1) % CORNERS.length] });
      return void emitToPip("core-pip-command", { cmd: "corner", corner: place.corner }).catch(() => {});
    case "left": flash("back"); return command("back-10");
    case "right": flash("forward"); return command("forward-10");
    case "up": flash("volume"); return volume((active.report.volume ?? 100) + 10);
    case "down": flash("volume"); return volume((active.report.volume ?? 100) - 10);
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
      publish();
      const following = followNext(payload);
      if (payload.ended && !following) void closePip();
    }, { target: "main" });
  });
}
