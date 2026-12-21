// Picture in picture, Core's side (1.4.0, board T13Pip). View + Menu while a video plays in one of Core's
// players (Streaming's mpv, or any video on a Core page: Media, trailers, guide videos Core plays itself)
// moves it into a small window that stays above the game in a corner and never takes the controller
// (src-tauri/src/eternal/pip.rs, the page in PipWindow.tsx). View + Menu again brings it back full screen at the
// same second; holding B on the Control Center's Music card closes it. A song that was playing pauses while
// the video plays and carries on once it closes.
//
// The Control Center's Music card talks to it through two window events (its own src/eternal/media/pip.ts):
//   "core:pip-state"   { active, title, position, duration, playing, corner, size }   sent here on every change
//   "core:pip-command" { cmd }   toggle | play-pause | seek+10 | forward-10 | seek-10 | back-10 | corner | size | close | report
//                                 | volume (with level)
//
// 2.0.0 (the 1.4.0 tour, T15Pip / T15WarpPip): the window takes the picture's shape once its page has found it
// ("core-pip-shape"); it glides onto the Player card's slot while the Control Center is open and into the middle of
// Warp while a game launches (warpPip.tsx), then back to its corner; the game's sound is lowered while it plays and
// theme music stays quiet (Rust's pip_duck, queueHold.ts).
import { api, isTauri } from "../../api";
import { mediaSession } from "../../asterApi";
import { pauseLocalMusicForPreview } from "../../music";
import { t } from "../../i18n";
import { gamesRunning, toast, useStore } from "../../store";
import { core } from "../coreApi";
import { setVideoAudible } from "../music/queueHold";
import { reducedMotion } from "../motion/common";
import { setPipChordHandler } from "./inputHooks";
import "./media.css"; // 2.0.0: the Player card's slot (.core-pip-dock) lives in the main window

export type PipCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type PipSize = "small" | "medium" | "large";
export type PipSource =
  | { kind: "html"; url: string; at: number; title: string }
  | { kind: "mpv"; url: string; at: number; title: string };
type Report = { position: number; duration: number; playing: boolean; ended?: boolean; volume?: number };
/** A place on the screen in physical pixels, as Rust's pip_glide takes it. */
export type PipRect = { x: number; y: number; width: number; height: number };

const CORNERS: PipCorner[] = ["bottom-right", "bottom-left", "top-left", "top-right"];
const SIZES: PipSize[] = ["small", "medium", "large"];
const KEY = "core.pip";

type Origin = { kind: "html"; element: HTMLVideoElement } | { kind: "mpv" };
let active: { source: PipSource; origin: Origin; report: Report; resumeMusic?: () => void; aspect?: number } | null = null;
let place: { corner: PipCorner; size: PipSize } = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { corner: CORNERS.includes(saved.corner) ? saved.corner : "bottom-right", size: SIZES.includes(saved.size) ? saved.size : "medium" };
  } catch { return { corner: "bottom-right", size: "medium" }; }
})();
let busy = false;

function publish() {
  const detail = active
    ? { active: true, title: active.source.title, position: active.report.position, duration: active.report.duration, playing: active.report.playing,
        corner: place.corner, size: place.size, aspect: active.aspect, volume: active.report.volume ?? 100 }
    : { active: false };
  window.dispatchEvent(new CustomEvent("core:pip-state", { detail }));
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
    return { kind: "mpv", url: path, at: Number(position) || 0, title: title || t("Video") };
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

/** View + Menu: into the corner, or back to full screen. */
export async function togglePip() {
  if (!isTauri || busy) return;
  if (active) return backToFullScreen();
  busy = true;
  try {
    const element = playingVideo();
    const source: PipSource | null = element
      ? { kind: "html", url: element.currentSrc, at: element.currentTime, title: element.dataset.corePipTitle || document.title || t("Video") }
      : await playingMpv();
    if (!source) { toast(t("Nothing's playing to tuck into a corner.")); return; }
    const origin: Origin = element ? { kind: "html", element } : { kind: "mpv" };
    if (element) element.pause();
    else await import("../../cinemaMpv").then((mpv) => mpv.setProperty("pause", true)).catch(() => {});
    active = { source, origin, report: { position: source.at, duration: 0, playing: true } };
    active.resumeMusic = await pauseMusic();
    stages = {};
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

/** Back to full screen at the same second; Core comes in front. */
export async function backToFullScreen() {
  if (!active || busy) return;
  busy = true;
  const was = active;
  try {
    const report = (await finalReport()) ?? was.report;
    active = null;
    stages = {};
    setVideoAudible(false);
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

/** Hold B on the Music card: the video stops where it got to and the music carries on. */
export async function closePip() {
  if (!active || busy) return;
  busy = true;
  const was = active;
  try {
    const report = (await finalReport()) ?? was.report;
    active = null;
    stages = {};
    setVideoAudible(false);
    await core("pip_close", { front: false });
    if (was.origin.kind === "html" && was.origin.element.isConnected) was.origin.element.currentTime = report.position;
    else if (was.origin.kind === "mpv") await import("../../cinemaMpv").then((mpv) => mpv.command("seek", [report.position, "absolute"])).catch(() => {});
    was.resumeMusic?.();
  } finally { busy = false; publish(); }
}

async function move(change: Partial<typeof place>) {
  place = { ...place, ...change };
  try { localStorage.setItem(KEY, JSON.stringify(place)); } catch { /* kept for this session */ }
  await settle(GLIDE_MS);
  publish();
}

// ---- Where the window is: its corner, the Player card's slot, or Warp's middle (2.0.0) ---------------------------

const GLIDE_MS = 300;
/** The places that take it from its corner for a while; Warp wins over the Player card. */
let stages: { warp?: PipRect; dock?: PipRect } = {};

/** Moves the window to where it belongs now, over `ms` (none with Reduce Motion). */
async function settle(ms: number) {
  if (!active) return;
  const glide = reducedMotion() ? 0 : ms;
  const target = stages.warp ?? stages.dock;
  if (target) await core("pip_glide", { rect: target, ms: glide }).catch(() => {});
  else await core("pip_place", { ...place, aspect: active.aspect, glide }).catch(() => {});
}

/** Warp's middle (warpPip.tsx) or the Player card's slot, or null to give it back. */
export function setPipStage(kind: "warp" | "dock", rect: PipRect | null, ms = GLIDE_MS) {
  const before = stages[kind];
  if (!rect) { if (!before) return; delete stages[kind]; }
  else {
    if (before && Math.abs(before.x - rect.x) < 2 && Math.abs(before.y - rect.y) < 2 && Math.abs(before.width - rect.width) < 2
      && Math.abs(before.height - rect.height) < 2) return;
    stages[kind] = rect;
  }
  void settle(ms);
}

/** The picture's shape, once its page has found it (16:9 until then). */
export const pipAspect = () => active?.aspect ?? 16 / 9;
export const pipActive = () => !!active;

/** A box on Core's page as a place on the screen (Core's window fills the screen it's on). */
export function screenRect(box: { left: number; top: number; width: number; height: number }): PipRect {
  const scale = window.devicePixelRatio || 1;
  return { x: Math.round((window.screenX + box.left) * scale), y: Math.round((window.screenY + box.top) * scale),
    width: Math.round(box.width * scale), height: Math.round(box.height * scale) };
}

/** While the Control Center shows the Player card's slot, the video sits on it; it waits for the card to settle. */
function watchDock() {
  let last: DOMRect | null = null;
  window.setInterval(() => {
    if (!active) { last = null; return; }
    const slot = document.hidden ? null : document.querySelector<HTMLElement>("[data-core-pip-dock]");
    const box = slot?.getBoundingClientRect();
    if (!box || box.width < 40 || box.height < 24) { last = null; setPipStage("dock", null); return; }
    const still = last && Math.abs(last.left - box.left) < 1 && Math.abs(last.top - box.top) < 1 && Math.abs(last.width - box.width) < 1;
    last = box;
    if (still) setPipStage("dock", screenRect(box));
  }, 120);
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

function command(cmd: string, level?: number) {
  switch (cmd) {
    case "volume":
      if (typeof level !== "number" || !active) return;
      active.report = { ...active.report, volume: Math.max(0, Math.min(100, Math.round(level))) };
      publish();
      return void emitToPip("core-pip-command", { cmd: "volume", level }).catch(() => {});
    case "report": return publish();
    case "toggle": case "play-pause": return void emitToPip("core-pip-command", { cmd: "play-pause" }).catch(() => {});
    case "seek+10": case "forward-10": return void emitToPip("core-pip-command", { cmd: "seek", by: 10 }).catch(() => {});
    case "seek-10": case "back-10": return void emitToPip("core-pip-command", { cmd: "seek", by: -10 }).catch(() => {});
    case "corner": return void move({ corner: CORNERS[(CORNERS.indexOf(place.corner) + 1) % CORNERS.length] });
    case "size": return void move({ size: SIZES[(SIZES.indexOf(place.size) + 1) % SIZES.length] });
    case "close": return void closePip();
    case "full": return void backToFullScreen();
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
    // View + Menu while the game is in front (Rust hears it then).
    void listen("core-pip-chord", () => void backToFullScreen(), { target: "main" });
    // The window asks for its video once its page is ready.
    void listen("core-pip-ready", () => { if (active) void emitToPip("core-pip-source", active.source).catch(() => {}); }, { target: "main" });
    // Its page found the picture's shape: the window takes it.
    void listen<{ aspect?: number }>("core-pip-shape", ({ payload }) => {
      const aspect = Number(payload?.aspect);
      if (!active || !Number.isFinite(aspect) || aspect < .3 || aspect > 4) return;
      if (active.aspect && Math.abs(active.aspect - aspect) < .01) return;
      active.aspect = aspect;
      publish();
      if (!stages.warp && !stages.dock) void settle(220);
    }, { target: "main" });
    void listen<Report>("core-pip-report", ({ payload }) => {
      if (!active) return;
      active.report = payload;
      publish();
      if (payload.ended) void closePip();
    }, { target: "main" });
  });
}
