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
import { requestWidgetFocus } from "../controlCenter/focusRequest"; // 3.0.0 (Q1)
import { core } from "../coreApi";
import { setVideoAudible } from "../music/queueHold";
import { reducedMotion } from "../motion/common";
import { pipUpNext, waitForNextInPip } from "../streams/pipNext";
import { setPipChordHandler } from "./inputHooks";
import { carriableSubtitle, carrySubtitles } from "./pipTracks"; // 2.5.0
import { mpvTrackList, type MpvGet } from "./mpvRead"; // 3.1.0 (F3)
import { eternalSettings, setEternal } from "../settings";
import { useCoreHold } from "../shell/hold";
import { avoidBox, cornerFor, type Box, type Context } from "./pipPlace"; // Core 2.4.0
import { balanceFor, balanceLevels, clampBalance, keepPlace, placeFor } from "./pipGames"; // Core 4.0.0 (tour 19)
import { isAdult } from "../adult/adult"; // Core 4.0.0: an adult game is never named on the card
import { useSecond } from "../screens/second"; // Core 3.4.0: the monitor as a place
import { PipSeriesCopy, PIP_START_GRACE_MS, type PipEpisodeSource } from "./pipSeries";
import type { PipCorner, PipSize, PipState } from "./pip";
import type { PipEpisode } from "../music/pipFollow"; // 3.3.0 (M3)
import { togglePodcast, usePodcastPlayer } from "../music/podcastPlayer"; // 3.3.0 (M3): an RSS episode pauses too
import { createSeeker } from "./seekLine"; // 3.5.0 (tour 20)
import { BIG_IDLE_MS, BIG_ROW, bigMayFade, bigRowEnabled, pressActsWhileFaded, settleBigFocus, stepBigFocus, XBOX_BIG_LABELS, type BigButton, type BigPadLabels, type BigRowState } from "./pipBigRow";
import { CONFIRM_MS } from "../controls/map";
import { COUNTDOWN_SECONDS, PRESS_COUNTDOWN_SECONDS, nextUpPlan } from "../streams/nextUpRules"; // 2.4.0; 2.5.0 the pressed countdown
import { autoplayFor } from "../streams/showPrefs"; // 2.4.0
import "./media.css"; // 2.0.0: the Player card's slot (.core-pip-dock) lives in the main window

export type { PipCorner, PipSize } from "./pip";
import { reportProblem } from "../notices/problem";
/** 2.2.0: subtitles that go along with the video (add-on subtitles Streaming had added), and the tracks chosen there. */
export type PipSubtitle = { url: string; lang?: string; title?: string;
  /** 3.0.0 (B7): the subtitle's own WebVTT text, when Streaming's web player made it in the page (a blob: address that
   *  only lives there); the window turns it back into a track of its own. */
  vtt?: string };
export type PipWish = { sub?: { lang?: string; title?: string } | null; audio?: { lang?: string; title?: string } };
export type PipSource =
  | { kind: "html"; url: string; at: number; title: string; subtitles?: PipSubtitle[]; wish?: PipWish }
  | { kind: "mpv"; url: string; at: number; title: string; subtitles?: PipSubtitle[]; wish?: PipWish }
  /** 3.0.0 (L10): the window up at once with the picture's art while its address is still being looked up (fillPip). */
  | { kind: "waiting"; at: number; title: string; art?: string | null; subtitles?: undefined; wish?: undefined }
  /** 3.4.0 (his 3.3.0 tour 6): a podcast's video Core's own player couldn't get, in Core's signed-in YouTube page inside
   *  the small window (Rust pip_youtube.rs). */
  | { kind: "youtube"; id: string; at: number; title: string; art?: string | null; subtitles?: undefined; wish?: undefined };
export type Report = { position: number; duration: number; playing: boolean; ended?: boolean; volume?: number;
  /** 2.4.0: where the file's marked credits begin, when it marks them. */
  credits?: number;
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
  /** 3.3.0 (M3): the podcast episode Core opened here itself; the bar and the top indicator follow it (music/pipFollow.ts). */
  episode?: PipEpisode;
  /** 3.3.0 (M3): what closing does with the music it paused (the opener decides; `resume` is the usual "play it again"). */
  closed?: (report: Report, resume: () => void) => void;
  /** 3.4.0 (N1360): false while a next episode's source is being tried and hasn't been taken yet (its report is not the
   *  episode's place). */
  accepted?: boolean;
};
let active: Active | null = null;
/** 2.4.0: the corner before 2.4.0, from the page's own storage; only read as the starting point of both contexts. */
const legacyCorner: unknown = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}").corner; } catch { return undefined; } })();
let place: { corner: PipCorner; size: PipSize } = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { corner: CORNERS.includes(saved.corner) ? saved.corner : "bottom-right", size: SIZES.includes(saved.size) ? saved.size : "medium" };
  } catch { return { corner: "bottom-right", size: "medium" }; }
})();

// ---- 2.4.0 (2.3.0 tour, PiP): a corner for Home and one in game, in the settings file; never over hints or a panel ----

/** 3.3.0 (W2): the place chosen with Home + the left stick, outside games only (Rust's StickMove in pip.rs). */
const validSpot = (spot: unknown): { x: number; y: number } | null => {
  const value = spot as { x?: unknown; y?: unknown } | null;
  return value && typeof value.x === "number" && typeof value.y === "number" && Number.isFinite(value.x) && Number.isFinite(value.y)
    ? { x: Math.min(1, Math.max(0, value.x)), y: Math.min(1, Math.max(0, value.y)) } : null;
};
const homeSpot = () => pipContext() === "home" ? validSpot(eternalSettings().pipSpot) : null;
/** What Rust's pip_place gets: the corner and size, and outside games the spot he chose. */
const placeArgs = () => ({ ...place, spot: homeSpot() ?? undefined });

/** "game" while a game's window is in front of Core (shell/hold.ts), "home" otherwise. */
const pipContext = (): Context => useCoreHold.getState().game ? "game" : "home";
/** Core 4.0.0 (tour 19): the game running (the first that isn't suspended), and its name for the card (null for one Core
 *  never names, such as an adult game). */
function runningGame(): { id: string; name: string | null } | null {
  const state = useStore.getState();
  const entry = gamesRunning(state)[0];
  if (!entry) return null;
  const game = state.games.find((candidate) => candidate.id === entry.id);
  return { id: entry.id, name: game && !isAdult(game) ? game.name : null };
}
/** Core 4.0.0 (tour 19): over a game, its place is its own (or the one used last, for a new game). */
let placeKept = false;
/** The corner this context keeps (eternal.pipCorners), read again whenever the context or the settings change. 4.0.0
 *  (tour 19): over a game, the corner and the size that game keeps (eternal.pipPlaces), else the place used last. */
function syncCorner(why: string, contextChanged = false) {
  const context = pipContext();
  const game = context === "game" ? runningGame() : null;
  let corner = cornerFor(context, eternalSettings().pipCorners, legacyCorner);
  let size = place.size;
  if (game) {
    const kept = placeFor(game.id, eternalSettings().pipPlaces, { corner, size });
    corner = kept.corner;
    size = kept.size;
    placeKept = kept.kept;
  } else placeKept = false;
  if (size !== place.size) {
    place = { ...place, size };
    if (active) { api.log("info", `Core pip: ${size} (${placeKept ? "kept for this game" : "the size used last"})`); if (!big) void settle(GLIDE_MS); publish(); }
  }
  const changed = corner !== place.corner;
  if (!changed) {
    // 3.4.0 (N1362): the place he chose with Home + the stick counts outside games only, so a change between Core and a
    // game moves the window even when both use the same corner.
    if (contextChanged && active && !big && validSpot(eternalSettings().pipSpot)) {
      api.log("info", `Core pip: back to ${context === "home" ? "the place chosen for Home" : "its corner over the game"} (${why})`);
      void settle(GLIDE_MS);
    }
    return;
  }
  place = { ...place, corner };
  if (active) {
    api.log("info", `Core pip: to the ${corner} corner (${why})`);
    if (!big) void settle(GLIDE_MS);
    publish();
  }
}
let placeWatching = false;
function watchPlace() {
  if (placeWatching) return;
  placeWatching = true;
  syncCorner("start");
  useCoreHold.subscribe((state, previous) => { if (!!state.game !== !!previous.game) syncCorner(state.game ? "a game is in front" : "Core is in front", true); });
  useStore.subscribe((state, previous) => {
    if (state.settings?.aster?.eternal?.pipCorners !== previous.settings?.aster?.eternal?.pipCorners) syncCorner("its corner changed");
    // 4.0.0 (tour 19): another game, or its place kept: its own place and its own "Which is louder".
    if (state.running !== previous.running || state.settings?.aster?.eternal?.pipPlaces !== previous.settings?.aster?.eternal?.pipPlaces) syncCorner("the game changed");
    if (state.running !== previous.running || state.settings?.aster?.eternal?.pipBalance !== previous.settings?.aster?.eternal?.pipBalance) applyBalance();
  });
  // Over Core's page it keeps clear of the hint bar and any open panel (an Options sheet, or anything marked
  // data-core-pip-avoid), looked at a few times a second while it's open.
  window.setInterval(() => {
    // 3.3.0 (W2): a place he chose himself with Home + the stick stays where he put it.
    if (!active || big || document.hidden || pipContext() !== "home" || homeSpot()) { if (stages.avoid) setPipStage("avoid", null); return; }
    const visible = (element: Element) => { const rect = element.getBoundingClientRect(); return rect.width > 0 && rect.height > 0 ? rect : null; };
    const obstacles: Box[] = [];
    for (const element of document.querySelectorAll(".core-sheet, .core-options-sheet, [data-core-pip-avoid]")) {
      const rect = visible(element);
      if (rect) obstacles.push({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
    }
    const bar = document.querySelector(".hintbar");
    const barRect = bar ? visible(bar) : null;
    const hint = barRect && getComputedStyle(bar!).visibility !== "hidden" ? { left: 0, top: barRect.top, width: window.innerWidth, height: barRect.height } : null;
    const box = avoidBox(place.corner, place.size, active.aspect, { width: window.innerWidth, height: window.innerHeight }, obstacles, hint);
    setPipStage("avoid", box, GLIDE_MS);
  }, 400);
}
let busy = false;
/** 3.4.0 (N0440, N1357): Core is opening over a playing video right now, and a close of Core came meanwhile: once the
 *  opening is done, the video goes back to full screen (3.3.0 dropped the close and the video stayed in its corner). */
let openingOverVideo = false;
let closeWanted = false;
/** 2.1.0: the big view is up. */
let big = false;

function publish() {
  const detail: PipState = active
    ? { active: true, title: active.source.title, position: active.report.position, duration: active.report.duration, playing: active.report.playing,
        corner: place.corner, size: place.size, aspect: active.aspect, volume: active.report.volume ?? 100, detail: active.detail, big,
        // build/2.1-cc's Player card reads the detail line as `source`, and offers Next while a series has one.
        source: active.detail, ...upNextState(),
        // 2.2.0: what the Player's Subtitles and Audio buttons show (undefined: nothing to switch, null: subtitles off).
        subtitles: active.report.tracks?.subtitles, audio: active.report.tracks?.audio, overVideo: overVideo || undefined,
        episode: active.episode, monitor: monitorOn(), onMonitor, ...gameState() }
    : { active: false };
  window.dispatchEvent(new CustomEvent("core:pip-state", { detail }));
}

/** Core 4.0.0 (tour 19): over a game, what the card shows about it (its name, which is louder, whether the place is its own). */
function gameState(): Partial<PipState> {
  const game = runningGame();
  if (!game) return {};
  return { game: game.name, balance: balanceFor(game.id, eternalSettings().pipBalance), placeKept };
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
  const found = QUALITY.exec("url" in source ? source.url : "")?.[1] ?? QUALITY.exec(source.title)?.[1];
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

/** 2.2.0: the add-on subtitles Streaming's player added, and the subtitle and audio track chosen there. 2.5.0 (his 2.4.0
 *  tour, "PIP subtitles don't work"): every one it had goes along, the local streaming server's plain address included
 *  (pipTracks.ts carrySubtitles); 2.4.0 kept secure addresses only, so the first episode lost its add-on subtitles. */
async function mpvTracks(): Promise<{ subtitles?: PipSubtitle[]; wish?: PipWish }> {
  try {
    const libmpv = await import("tauri-plugin-libmpv-api");
    // 3.1.0 (F3): one property at a time; Aster's plugin refuses the one-call "node" read of track-list.
    const get: MpvGet = (name, format) => libmpv.getProperty<unknown>(name, format);
    const tracks = await mpvTrackList(get) as MpvTrackNode[];
    if (!tracks.length) api.log("info", "[core:pip] Streaming's mpv lists no tracks (track-list/count read 0)");
    const carried = carrySubtitles(tracks);
    const sub = tracks.find((track) => track.type === "sub" && track.selected);
    // 3.0.0 (B7, his 2.5.0 log had no such line): the hand-over is always logged, 0 of 0 included.
    api.log("info", `[core:pip] subtitles carried ${carried.kept.length} of ${carried.total} from Streaming's mpv${carried.dropped.length ? ` (dropped: ${carried.dropped.join(", ")})` : ""}; `
      + `${sub ? `showing ${sub.external ? "an add-on" : "a built-in"} track${sub.lang ? ` (${sub.lang})` : ""}` : "subtitles off there"}`);
    const audio = tracks.find((track) => track.type === "audio" && track.selected);
    const hasSubs = tracks.some((track) => track.type === "sub");
    return { subtitles: carried.kept, wish: { sub: sub ? { lang: sub.lang, title: sub.title } : hasSubs ? null : undefined,
      audio: audio ? { lang: audio.lang, title: audio.title } : undefined } };
  } catch (error) {
    api.log("warn", `[core:pip] subtitles not carried: Streaming's mpv tracks couldn't be read (${String(error).slice(0, 120)})`);
    return {};
  }
}

/** 2.2.0: a web video's own subtitle tracks (<track> elements) and the one showing. 3.0.0 (B7): Streaming's web player
 *  makes its add-on subtitle in the page as a blob: address and keeps the track "hidden" (its own captions layer draws
 *  the lines), so 2.5.0 carried nothing and turned subtitles off in the window. Now the text itself goes along, and the
 *  track marked as the external subtitle counts as the one chosen. */
async function htmlTracks(element: HTMLVideoElement): Promise<{ subtitles?: PipSubtitle[]; wish?: PipWish }> {
  const nodes = [...element.querySelectorAll("track")].filter((track) => /^(subtitles|captions)$/.test(track.kind || "subtitles"));
  const subtitles: PipSubtitle[] = [];
  for (const track of nodes) {
    const base = { lang: track.srclang || undefined, title: track.label || undefined };
    if (carriableSubtitle(track.src)) { subtitles.push({ url: track.src, ...base }); continue; }
    if (!/^(blob|data):/i.test(track.src)) continue;
    const vtt = await fetch(track.src).then((answer) => answer.ok ? answer.text() : "", () => "").catch(() => "");
    if (vtt.trim()) subtitles.push({ url: `vtt:${subtitles.length}`, vtt, ...base });
  }
  const showing = [...element.textTracks].find((track) => track.mode === "showing");
  const chosen = element.querySelector<HTMLTrackElement>("track[data-external-subtitle]");
  const sub = showing ? { lang: showing.language || undefined, title: showing.label || undefined }
    : chosen ? { lang: chosen.srclang || undefined, title: chosen.label || undefined } : subtitles.length ? null : undefined;
  api.log("info", `[core:pip] subtitles carried ${subtitles.length} of ${nodes.length} from Streaming's web player`
    + `${subtitles.some((entry) => entry.vtt) ? " (as text)" : ""}; ${sub ? `showing${sub.lang ? ` (${sub.lang})` : ""}` : "subtitles off there"}`);
  return { subtitles, wish: { sub } };
}

async function pauseMusic(): Promise<(() => void) | undefined> {
  const local = pauseLocalMusicForPreview();
  if (local) return () => void local(400);
  // 3.3.0 (M3): an RSS podcast episode stops too (it played on under the video), and carries on after.
  if (usePodcastPlayer.getState().playing) {
    togglePodcast();
    return () => { if (!usePodcastPlayer.getState().playing) togglePodcast(); };
  }
  try {
    const session = await mediaSession(undefined, false, "youtubeMusic");
    if (session?.playing) {
      await mediaSession("pause", false, "youtubeMusic");
      api.log("info", "[core:pip] paused YouTube Music's player for the video"); // 3.3.0 (M3): his log never said so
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
  await openFromPlaying("chord");
}

/** 3.0.0 (B7, his 2.5.0 tour: "PIP opens home then core, it can just go straight to core"; Q1: "put in player widget").
 *  Where the window first appears:
 *  - "chord": View + Menu. From Streaming's player with no game running, Streaming's own listener (pipHome.ts) opens
 *    Home and the Control Center on the Player card the moment the state says active, so the window waits for the
 *    card's slot and is made right on it (no corner first, no wait-and-glide). Elsewhere: its corner, as before.
 *  - "over-video": Core is opening over a playing full-screen video (the controls worker's "core:open-over-video"). The
 *    window is made over the whole screen, where the video was, and glides into the Player card as the Control Center
 *    comes in; it keeps playing with its sound and subtitles. `onCard` false: Core opened Orbit or Activities over it (L3,
 *    R3), not the Control Center, so the video keeps playing in its corner instead and comes back when they close. */
async function openFromPlaying(how: "chord" | "over-video", onCard = true): Promise<boolean> {
  busy = true;
  openingOverVideo = how === "over-video";
  closeWanted = false;
  const pressed = performance.now();
  let opened = false;
  try {
    const element = playingVideo();
    const raw: PipSource | null = element
      ? { kind: "html", url: element.currentSrc, at: element.currentTime, title: element.dataset.corePipTitle || document.title || t("Video"), ...await htmlTracks(element) }
      : await playingMpv();
    if (!raw) { if (how === "chord") toast(t("Nothing's playing to tuck into a corner.")); return false; }
    // A series playing in Streaming (its mpv, or its web player's own video) can carry on into the next episode.
    const next = pipUpNext();
    const fromStreaming = raw.kind === "mpv" || !!element?.classList.contains("aster-native-video");
    const series = !!next && fromStreaming;
    const source: PipSource = { ...raw, title: element?.dataset.corePipTitle || cleanVideoTitle(raw.title, series ? next?.show : undefined) };
    const origin: Origin = element ? { kind: "html", element } : { kind: "mpv" };
    if (element) element.pause();
    else await import("../../cinemaMpv").then((mpv) => mpv.setProperty("pause", true)).catch(() => {});
    // 2.2.0: its own copy of the series, so the next episode needs no Streaming player.
    let own: PipSeriesCopy | undefined;
    try { const copy = series ? next?.series?.() : undefined; own = copy ? new PipSeriesCopy(copy) : undefined; } catch { own = undefined; }
    active = { source, origin, report: { position: source.at, duration: 0, playing: true }, series, own, detail: detailFor(raw, raw.kind === "mpv" || series) };
    awaitReveal(); // 3.3.0 (W1)
    resetNext();
    active.resumeMusic = await pauseMusic();
    stages = {};
    big = false;
    watchPlace(); // 2.4.0
    syncCorner("opening");
    const store = useStore.getState();
    const noGame = !gamesRunning(store).length;
    // The Control Center is (about to be) open on the Player card: straight onto it.
    const toCard = noGame && (how === "over-video" ? onCard : store.view === "streaming" && fromStreaming);
    if (how === "over-video") {
      overVideo = onCard ? "card" : "corner";
      // 3.4.0 (N1357): a close that came before this point means Core has already gone: the menu isn't opened again.
      if (onCard && !closeWanted) {
        requestWidgetFocus("music");
        if (useStore.getState().overlay !== "menu") useStore.setState({ overlay: "menu" });
      }
    }
    // Nothing else places the window while it waits for the card (its corner, or a free place on Core's page).
    holdPlace = toCard;
    // The state first: Streaming's listener opens Home and the Control Center in this same step (pipHome.ts).
    publish();
    setVideoAudible(true);
    duck();
    const full = { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    if (how === "over-video" && toCard && !reducedMotion()) await core("pip_dock", { label: "main", rect: rectOf(full), view: viewOf(), ms: 0, open: true });
    const slot = toCard ? await waitForDockSlot(how === "over-video" ? 1200 : 900) : null;
    holdPlace = false;
    if (slot) {
      stages.dock = { label: slot.label, box: slot.box, view: slot.view };
      const glide = how === "over-video" && !reducedMotion() ? CARD_GLIDE_MS : 0;
      await core("pip_dock", { label: slot.label, rect: rectOf(slot.box), view: slot.view, ms: glide, open: true });
      api.log("info", `[core:pip] ${how === "over-video" ? "from full screen into" : "opened straight on"} the Player card `
        + `${Math.round(performance.now() - pressed)} ms after the press${glide ? `, gliding ${glide} ms` : ""}`);
    } else {
      if (toCard) api.log("warn", "[core:pip] the Player card's slot didn't show in time; opening in its corner");
      await core("pip_place", placeArgs());
    }
    // 3.4.0 (tour 7): a window kept from an earlier video gets this one too (its page asked only once, when it loaded).
    if (active) void emitToPip("core-pip-source", active.source).catch(() => {});
    // The game the player was in goes back in front; the video stays above it.
    const running = gamesRunning(useStore.getState())[0];
    if (running) void api.switchToGame(running.id).catch(() => {});
    opened = true;
    return true;
  } catch (error) {
    // 3.4.0 (N0446, N1361): a failed opening puts everything back: the window goes, the video it came from and the music
    // carry on, and the game's sound comes back (pip_close ends the lowering).
    const was = active;
    ended();
    holdPlace = false;
    void core("pip_close", { front: false }).catch(() => {});
    if (was) resumeOrigin(was);
    was?.resumeMusic?.();
    publish();
    reportProblem({ area: "pip", what: t("Picture in picture didn't open"), why: t("The video's window didn't take its place in the corner"),
      error: `(${how}) ${String(error)}` });
    return false;
  } finally {
    busy = false;
    openingOverVideo = false;
    if (closeWanted) {
      closeWanted = false;
      if (opened && overVideo) { api.log("info", "[core:pip] Core was closed while the video moved in: back to full screen"); void backToFullScreen(); }
    }
  }
}

/** 3.4.0 (N0446): the video the window took over plays on where it was (a failed opening). */
function resumeOrigin(was: Active) {
  if (was.origin.kind === "html") { if (was.origin.element.isConnected) void was.origin.element.play().catch(() => {}); }
  else if (was.origin.kind === "mpv") void import("../../cinemaMpv").then((mpv) => mpv.setProperty("pause", false)).catch(() => {});
}

/** 3.3.0 (W1): whether the window has shown (it waits hidden for its first frame, Rust's pip_reveal; at most 2.5 s), and
 *  the reshape in flight, which lands before it shows. */
let revealed = true;
let shaping: Promise<void> = Promise.resolve();
let revealTimer = 0;
function awaitReveal() {
  revealed = false;
  shaping = Promise.resolve();
  window.clearTimeout(revealTimer);
  revealTimer = window.setTimeout(() => { revealed = true; }, 2600); // Rust shows it by then anyway
}

/** 3.0.0 (Q1): Core was opened over this video while it played full screen: "card" when that was the Control Center (the
 *  video is on its Player card), "corner" when it was Orbit or Activities (the video plays in its corner meanwhile). */
let overVideo: "card" | "corner" | false = false;
/** 3.0.0 (Q1): while the window grows back to full screen, nothing moves it elsewhere. */
let holdPlace = false;
/** How long the video takes to glide from full screen into the Player card (the motion token --core-dur-4 is 600 ms; the
 *  Control Center's own slide-in is shorter, so the glide lands just after the card settles). */
const CARD_GLIDE_MS = 420;
const GROW_MS = 320;
const rectOf = (box: PipBox) => ({ x: box.left, y: box.top, width: box.width, height: box.height });
const viewOf = (win: Window = window) => ({ width: win.innerWidth, height: win.innerHeight });

/** The Player card's slot once it's on screen and has stopped moving (two looks a frame apart agree), up to `ms`. */
async function waitForDockSlot(ms: number): Promise<{ box: PipBox; label: Label; view: { width: number; height: number } } | null> {
  const until = performance.now() + ms;
  let last: PipBox | null = null;
  while (performance.now() < until) {
    await new Promise((resolve) => window.setTimeout(resolve, 34));
    const found = findDock();
    const rect = found?.slot.getBoundingClientRect();
    if (!found || !rect || rect.width < 40 || rect.height < 24) { last = null; continue; }
    const box = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    if (last && near(last, box)) return { box, label: found.label, view: viewOf(found.win) };
    last = box;
  }
  return null;
}

/** 3.0.0 (Q1): the controls worker fires these around Core's screens opening and closing over a playing video. */
function watchOverVideo() {
  window.addEventListener("core:open-over-video", (event) => {
    if (busy) return;
    // overVideo.ts names what opened: "Home" for the Control Center, "L3 → Orbit", "R3 → Activities" and so on.
    const what = String((event as CustomEvent<{ what?: string } | undefined>).detail?.what ?? "Home");
    const onCard = what === "Home";
    if (active) {
      // Already in picture in picture (in its corner): it goes onto the card like any open of the Control Center.
      api.log("info", "[core:pip] Core opened over the video in picture in picture; it sits on the Player card");
      return;
    }
    api.log("info", `[core:pip] Core opened over a playing video (${what}): ${onCard ? "into the Player card" : "into its corner while that's open"}`);
    void openFromPlaying("over-video", onCard);
  });
  window.addEventListener("core:close-over-video", () => {
    if (busy && openingOverVideo) { closeWanted = true; api.log("info", "[core:pip] Core closed while the video was moving in; it goes back once it's there"); return; }
    if (!overVideo || !active) return;
    api.log("info", "[core:pip] Core closed over the video: back to full screen");
    void backToFullScreen();
  });
  // B on the Control Center (the way the board closes Core): the video grows back, even if the close event is late.
  useStore.subscribe((state, previous) => {
    if (busy && openingOverVideo && overVideo === "card" && previous.overlay === "menu" && state.overlay === null) { closeWanted = true; return; }
    if (overVideo !== "card" || !active || busy) return;
    if (previous.overlay === "menu" && state.overlay === null && !gamesRunning(state).length) {
      api.log("info", "[core:pip] the Control Center closed over the video: back to full screen");
      void backToFullScreen();
    }
  });
}

/** 2.5.0: when the big view last opened; an overlay change this soon after is ignored. */
let bigAt = -Infinity;
const BIG_KEEP_MS = 600;

/** 2.5.0 (2.4.0 tour, Music › Podcasts: "watch should just open it in PIP"): a video Core found itself (not one already
 *  playing on a page) opens straight into the corner, with the music paused, as an episode picture in picture started
 *  itself ("own": the big view stands in for full screen). `from` names where it came from, for the log. */
export async function openInPip(source: PipSource, from: string, detail?: string,
  extra?: { episode?: PipEpisode; closed?: (report: Report, resume: () => void) => void }): Promise<boolean> {
  if (!isTauri || busy) return false;
  // 4.0.0 (code checks N0449, N1364): a video replacing another keeps the music paused: the first one's resume passes on
  // to the new one instead of starting the music under it.
  const carried = active ? await closePip({ handOver: true }) : undefined;
  busy = true;
  try {
    active = { source, origin: { kind: "own" }, report: { position: source.at, duration: 0, playing: true }, series: false, detail,
      episode: extra?.episode, closed: extra?.closed };
    awaitReveal(); // 3.3.0 (W1)
    resetNext();
    active.resumeMusic = carried ?? await pauseMusic();
    stages = {};
    big = false;
    watchPlace();
    syncCorner("opening");
    await core("pip_place", placeArgs());
    // 3.4.0 (tour 7): a window kept from an earlier video gets this one too.
    void emitToPip("core-pip-source", source).catch(() => {});
    if (source.kind === "youtube") await core("pip_youtube", { id: source.id, at: Math.floor(source.at || 0) });
    setVideoAudible(true);
    duck();
    publish();
    api.log("info", `[core] pip: opened from ${from}`);
    return true;
  } catch (error) {
    // 3.4.0 (N0446, N1361): the window goes and the music it paused carries on (Try again pauses it again).
    const was = active;
    ended();
    void core("pip_close", { front: false }).catch(() => {});
    was?.resumeMusic?.();
    publish();
    reportProblem({ area: "pip", what: t("Picture in picture didn't open"), why: t("The video's window didn't take its place in the corner"),
      action: { label: t("Try again"), run: () => openInPip(source, from, detail, extra) }, error });
    return false;
  } finally { busy = false; }
}

/** 3.0.0 (L10): the video for a window opened "waiting" (openInPip with its art): it takes the window's place there, from
 *  `source.at`. "gone": the window was closed (or another video took it) before the address came, so nothing is opened. */
export function fillPip(source: Exclude<PipSource, { kind: "waiting" }>): "filled" | "gone" {
  if (!active || active.source.kind !== "waiting" || active.source.title !== source.title) return "gone";
  active.source = source;
  active.report = { ...active.report, position: source.at, duration: 0, playing: true };
  void emitToPip("core-pip-command", { cmd: "swap", source }).catch(() => {});
  if (source.kind === "youtube") void core("pip_youtube", { id: source.id, at: Math.floor(source.at || 0) }).catch((error) =>
    api.log("warn", `[core:pip] Core's YouTube page didn't open in the window (${String(error).slice(0, 120)})`));
  publish();
  return "filled";
}

/** 2.1.0 (T20Pip): grow to about 85% of the screen with its controls, or shrink back where it belongs. */
export async function setBig(on: boolean) {
  if (!active || big === on) return;
  big = on;
  if (on) bigAt = performance.now();
  const ms = reducedMotion() ? 0 : 280;
  void emitToPip("core-pip-command", { cmd: "big", on, accent: accent(), corner: place.corner, pad: padLabels }).catch(() => {});
  // 2.3.0: the row's focus starts on Pause; the controls fade after 10 s.
  bigHolding = false; bWoke = false;
  if (on) { bigFocus = "play"; sendFocus(); wakeBig(); } else { window.clearTimeout(idleTimer); bigFaded = false; }
  try {
    if (on) await core("pip_big", { on: true, aspect: active.aspect, ms });
    else { await core("pip_big", { on: false }); await settle(ms); }
    // 3.4.0 (tour 6): Core's YouTube page leaves the foot of the big view to its controls.
    if (active?.source.kind === "youtube") void core("pip_youtube_fit", { share: on ? 0.26 : null }).catch(() => {});
  } catch (error) {
    big = false;
    console.warn("[core] pip big", error);
    void emitToPip("core-pip-command", { cmd: "big", on: false }).catch(() => {});
  }
  publish();
}
export const pipBig = () => big;

/** Core 3.0.0 (2.5.0 tour P1): the big view's hint line names the buttons of the pad in his hands. PipBigInput.tsx (in the
 *  main window, which hears the pad) hands them over; the window gets them with "big", and again if he picks up another pad. */
let padLabels: BigPadLabels = XBOX_BIG_LABELS;
export function setPipPadLabels(labels: BigPadLabels) {
  if (labels.a === padLabels.a && labels.b === padLabels.b && labels.lb === padLabels.lb && labels.rb === padLabels.rb) return;
  padLabels = labels;
  if (active && big) void emitToPip("core-pip-command", { cmd: "pad", pad: labels }).catch(() => {});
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

function ended() {
  cancelStreamingNext?.(); // 3.4.0 (N0442, N1356)
  active = null;
  overVideo = false;
  stages = {};
  big = false;
  pictureWait?.done(false);
  resetNext();
  waitForNextInPip(null);
  setVideoAudible(false);
}

/** 3.4.0 (code check 53; N1354, N1355; joined from the fixes and steady slices): the player it came from still holds this video (he may have left Streaming, or that player
 *  moved on). Without it there is nothing to go back to full screen in, and nothing to seek. */
async function originHolds(was: Active): Promise<boolean> {
  if (was.origin.kind === "own") return false;
  const url = "url" in was.source ? was.source.url : "";
  if (was.origin.kind === "html") return was.origin.element.isConnected && (!url || was.origin.element.currentSrc === url);
  try {
    const mpv = await import("../../cinemaMpv");
    const path = await mpv.getText("path");
    return !!path && (!url || path === url);
  } catch { return false; }
}

/** Back to full screen at the same second; Core comes in front. */
export async function backToFullScreen() {
  if (!active || busy) return;
  // 3.4.0 (tour 6): a podcast's video in Core's YouTube page goes full screen only when he asks: Core's YouTube page,
  // full screen, at the same video (YouTube carries on where his account stopped).
  if (active.source.kind === "youtube") {
    const id = active.source.id;
    api.log("info", "[core:pip] Full screen asked: Core's YouTube page, full screen");
    await closePip();
    useStore.setState({ youtubeSiteOpen: true, youtubeSiteBackground: false, youtubeSiteVideo: id, overlay: null, gameMenu: null });
    return;
  }
  // 2.2.0: an episode picture in picture started itself has no full-screen player behind it: it takes the big view.
  if (active.origin.kind === "own") { api.log("info", "Core pip: this episode plays only here; the big view instead of full screen"); return void setBig(true); }
  // 3.4.0 (code check 53): the same when the player it came from is gone or plays something else now.
  const checking = active;
  if (!await originHolds(checking)) {
    if (active !== checking) return;
    api.log("info", `[core:pip] the ${checking.origin.kind} player no longer holds this video; the big view instead of full screen`);
    return void setBig(true);
  }
  if (!active || busy) return;
  busy = true;
  const was = active;
  const wasOverVideo = overVideo;
  try {
    // 3.0.0 (Q1): A on the Player card puts the video back full screen; the Control Center opened over it closes with it,
    // or it would sit unseen under the full-screen player, holding the buttons.
    if (wasOverVideo && useStore.getState().overlay === "menu") useStore.setState({ overlay: null });
    // 3.0.0 (Q1): over Core with no game in front, the window grows back over the whole screen before the full-screen
    // player takes over again (A on the Player card, or closing Core when it was opened over the video).
    if (!reducedMotion() && pipContext() === "home" && !document.hidden) {
      holdPlace = true;
      await core("pip_dock", { label: "main", rect: rectOf({ left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }), view: viewOf(), ms: GROW_MS }).catch(() => {});
      await new Promise((resolve) => window.setTimeout(resolve, GROW_MS + 20));
      api.log("info", `[core:pip] grew back to full screen (${was.origin.kind})`);
    }
    const report = (await finalReport()) ?? was.report;
    ended();
    holdPlace = false;
    await core("pip_close", { front: true });
    if (was.origin.kind === "html") {
      const element = was.origin.element;
      if (element.isConnected) { element.currentTime = report.position; if (!report.ended) void element.play().catch(() => {}); }
    } else {
      const mpv = await import("../../cinemaMpv");
      await mpv.command("seek", [report.position, "absolute"]).catch(() => {});
      if (!report.ended) await mpv.setProperty("pause", false).catch(() => {});
    }
  } finally { busy = false; holdPlace = false; publish(); }
}

/** Hold B on the Player card (or in the big view): the video stops where it got to and the music carries on. */
export async function closePip(options?: { handOver?: boolean }): Promise<(() => void) | undefined> {
  if (!active || busy) return undefined;
  busy = true;
  const was = active;
  try {
    const holds = await originHolds(was); // 3.4.0 (code check 53)
    const report = (await finalReport()) ?? was.report;
    // 2.2.0: for Continue watching. 3.4.0 (N1355, code check 53): also when the player it came from is gone (its seek would
    // fail, and nothing else records where it got to); (N1360) never a next episode's source that wasn't taken (an error
    // clip's length isn't the episode's place).
    if (was.own && was.accepted !== false && (was.origin.kind === "own" || !holds)) {
      was.own.record(report.position, report.duration);
      if (!holds && was.origin.kind !== "own") api.log("info", `[core:pip] closed with the ${was.origin.kind} player gone; its place was recorded here`);
    }
    // 3.3.0 (M3): its last place, published once more, so the episode's saved place is where it really got to.
    if (was.episode) { was.report = { ...was.report, position: report.position, duration: report.duration || was.report.duration }; publish(); }
    ended();
    await core("pip_close", { front: false });
    if (holds && was.origin.kind === "html" && was.origin.element.isConnected) was.origin.element.currentTime = report.position;
    else if (holds && was.origin.kind === "mpv") await import("../../cinemaMpv").then((mpv) => mpv.command("seek", [report.position, "absolute"])).catch(() => {});
    const resume = () => was.resumeMusic?.();
    if (options?.handOver) { was.closed?.(report, () => undefined); return was.resumeMusic; }
    if (was.closed) was.closed(report, resume); else resume();
    return undefined;
  } finally { busy = false; publish(); }
}

async function move(change: Partial<typeof place>) {
  place = { ...place, ...change };
  try { localStorage.setItem(KEY, JSON.stringify({ size: place.size })); } catch { /* kept for this session */ }
  // 2.4.0: the corner goes to the settings file, kept for the context it was chosen in.
  if (change.corner) {
    const context = pipContext();
    // 3.3.0 (W2): a corner chosen with X replaces the place chosen with Home + the stick.
    // 3.4.0 (N0447): written before the window moves, so the move reads the new corner and not the old spot.
    await setEternal({ pipCorners: { ...(eternalSettings().pipCorners ?? {}), [context]: change.corner }, ...(context === "home" ? { pipSpot: null } : {}) })
      .catch((error: unknown) => api.log("warn", `Core pip: the corner wasn't kept (${String(error).slice(0, 120)})`));
    api.log("info", `Core pip: ${change.corner} kept for ${context === "game" ? "games" : "Home"}`);
  }
  // 4.0.0 (tour 19): over a game, the corner and the size are that game's own, and the place a new game starts with.
  const game = pipContext() === "game" && (change.corner || change.size) ? runningGame() : null;
  if (game) {
    placeKept = true;
    await setEternal({ pipPlaces: keepPlace(eternalSettings().pipPlaces, game.id, place) })
      .catch((error: unknown) => api.log("warn", `Core pip: the place wasn't kept for this game (${String(error).slice(0, 120)})`));
    api.log("info", `Core pip: ${place.corner}, ${place.size} kept for this game`);
  }
  if (!big) await settle(GLIDE_MS);
  publish();
}

// ---- Where the window is: its corner, the Player card's slot, Warp's middle, or the big view ---------------------------

const GLIDE_MS = 300;

// ---- 3.4.0: the monitor, a place of its own (second_open.rs fills it with the window) ---------------------------------
let onMonitor = false;
/** The monitor is on (Screens: useSecond's layout has a lower screen). */
const monitorOn = () => !!useSecond.getState().layout?.lower;
/** Picture in picture is on the monitor now (or back on the TV): told by second_open.rs's "core-second-open". */
export function setPipOnMonitor(on: boolean) {
  if (onMonitor === on) return;
  onMonitor = on;
  api.log("info", `[core:pip] ${on ? "on the monitor: corners, slots and free places leave it there" : "back on the TV"}`);
  if (on && big) void setBig(false);
  publish();
  if (!on) void settle(GLIDE_MS);
}
/** "Second screen" or "Move to the TV" from the Player card or the big view, for any video in picture in picture. */
async function toScreen(to: "monitor" | "tv") {
  if (!active) return;
  if (to === "monitor" && !monitorOn()) { toast(t("The monitor is off")); return; }
  try {
    await core("core_second_move", { what: "film", to, title: active.source.title });
    setPipOnMonitor(to === "monitor");
  } catch (error) { toast(t(String(error)), "warn"); }
}
type Label = "main" | "control-center";
type Stage = { label: Label; box: PipBox; view: { width: number; height: number } };
/** The places that take it from its corner for a while; Warp wins over the Player card, the big view over both, and
 *  2.2.0's sleep (the middle under the keyhole) over all of them. */
let stages: { warp?: Stage; dock?: Stage; sleep?: Stage; avoid?: Stage } = {};

/** Moves the window to where it belongs now, over `ms` (none with Reduce Motion). */
async function settle(ms: number) {
  // 3.4.0 (his report, 26 Dec: "It opens in PIP not the second monitor"): on the monitor wins over the corner, the
  // Player card's slot, Warp's middle and the free place over Core's page; nothing here moves it back to the TV.
  if (!active || holdPlace || onMonitor) return;
  const glide = reducedMotion() ? 0 : ms;
  if (big) { await core("pip_big", { on: true, aspect: active.aspect, ms: glide }).catch(() => {}); return; }
  const target = stages.sleep ?? stages.warp ?? stages.dock ?? stages.avoid; // 2.4.0: avoid, the free place over Core's page
  // 2.2.0: Rust hears with each move whether Warp's middle holds the video (a launch is on: it never gives up the top).
  const warp = !!stages.warp && !stages.sleep;
  if (target) {
    const { label, box, view } = target;
    await core("pip_dock", { label, rect: { x: box.left, y: box.top, width: box.width, height: box.height }, view, ms: glide, warp })
      .catch((error) => dockFailed(`${warp ? "Warp's middle" : target === stages.avoid ? "a free place on Core's page" : "the Player card"} (${label}): ${String(error)}`));
  } else await core("pip_place", { ...placeArgs(), aspect: active.aspect, glide, warp }).catch(() => {});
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
export function setPipStage(kind: "warp" | "dock" | "sleep" | "avoid", box: PipBox | null, ms = GLIDE_MS, label: Label = "main",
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
    // The Control Center opened: the big view makes way for it. 2.5.0 (his 2.4.0 tour, "85% view opens big, then goes back
    // small"): not in its first 600 ms, so a stray Start from the View + Menu chord can't undo the big view.
    if (state.overlay === "menu" && big) {
      if (performance.now() - bigAt < BIG_KEEP_MS) api.log("info", "Core pip: big view kept (overlay change ignored)");
      else void setBig(false);
    }
    follow();
    window.setTimeout(follow, 400);
    window.setTimeout(follow, 1200);
  });
}

// ---- The next episode, inside picture in picture (2.1.0) ----------------------------------------------------------------

/** The card's countdown, and how near the end it comes up (as Streaming's own card). 2.4.0: the next episode plays at the
 *  file's real end, early only at marked credits (streams/nextUpRules.ts), as Streaming's card does. */
const COUNTDOWN_S = COUNTDOWN_SECONDS;
/** How long the next episode may take to start before picture in picture gives up on it. */
const NEXT_WAIT_MS = 120_000;
/** 2.5.0: `pressed`, a press of Next started this countdown (5 s, on the wall clock); `tick` runs it. */
type NextCard = { phase: "idle" | "count" | "starting"; left: number; at: number; dismissed: boolean; timer?: number; pressed?: boolean; tick?: number };
let nextCard: NextCard = { phase: "idle", left: COUNTDOWN_S, at: 0, dismissed: false };

/** What comes next: picture in picture's own copy of the series (2.2.0), or Streaming's word while its player is up. */
type Up = { show: string; title: string; code: string; auto: boolean; prepare: () => void };
function currentUp(): Up | undefined {
  if (!active?.series) return undefined;
  const own = active.own;
  if (own) {
    const mine = own.upNext();
    return mine ? { show: own.show, ...mine, auto: autoplayFor(own.showId), prepare: () => own.prepare() } : undefined; // 2.4.0: the show's own Autoplay
  }
  const up = pipUpNext();
  return up ? { show: up.show, title: up.title, code: up.code, auto: up.auto, prepare: up.prepare } : undefined;
}

/** For the Player card: whether a next episode can follow, and what follows. 2.5.0 (his 2.4.0 tour, "should show more than
 *  just 1 up next"): the next five episodes from picture in picture's own copy of the series (code, title, picture),
 *  else the one Streaming knows; `nextIn` while a countdown runs, so the Player's B cancels it first. */
let upNextSaid = "";
function upNextState(): { hasNext: boolean; upNext?: { id?: string; title: string; detail?: string; art?: string }[]; nextIn?: number } {
  const up = currentUp();
  if (!up) return { hasNext: false };
  type Row = { id?: string; title: string; art?: string };
  const list: Row[] = active?.own?.upcoming(5).map((episode) => ({ id: episode.id, title: episode.code ? `${episode.code} · ${episode.title}` : episode.title,
    art: episode.art })) ?? [{ title: up.code ? `${up.code} · ${up.title}` : up.title }];
  const said = `${list.length}|${list[0]?.id ?? list[0]?.title}`;
  if (said !== upNextSaid) { upNextSaid = said; api.log("info", `Core pip: up next list n=${list.length}`); }
  return { hasNext: true, upNext: list, ...(nextCard.phase === "count" && nextCard.pressed ? { nextIn: Math.ceil(nextCard.left) } : {}) };
}

function resetNext() {
  if (nextCard.timer) window.clearTimeout(nextCard.timer);
  if (nextCard.tick) window.clearInterval(nextCard.tick);
  nextCard = { phase: "idle", left: COUNTDOWN_S, at: 0, dismissed: false };
}

/** 2.5.0 (his 2.4.0 tour: "Next episode shortcut should play a 5 second countdown and not say it is finding the next
 *  episode"): a press of Next counts down 5 s on the Next card ("S22 · E6 · Playing in 5 s") while the sources are looked
 *  up, then plays it. Next again (A) plays it now; B cancels. */
function startPressCountdown(where: string) {
  const up = currentUp();
  if (!active?.series || !up || nextCard.phase === "starting") return;
  if (nextCard.phase === "count") { void playNextInPip(); return; }
  resetNext();
  const started = performance.now();
  nextCard = { phase: "count", left: PRESS_COUNTDOWN_SECONDS, at: started, dismissed: false, pressed: true };
  api.log("info", `Core pip: next by press, ${PRESS_COUNTDOWN_SECONDS} s countdown (${where})`);
  const own = active.own;
  if (own) {
    void own.sources().then((list) => api.log("info", `Core pip: sources ready in ${Math.round(performance.now() - started)} ms (${list.length} to try)`),
      () => api.log("warn", `Core pip: sources didn't come back after ${Math.round(performance.now() - started)} ms`));
  } else up.prepare();
  let shown = PRESS_COUNTDOWN_SECONDS;
  nextCard.tick = window.setInterval(() => {
    if (!active || nextCard.phase !== "count" || !nextCard.pressed) { window.clearInterval(nextCard.tick); return; }
    nextCard.left = Math.max(0, PRESS_COUNTDOWN_SECONDS - (performance.now() - started) / 1000);
    if (nextCard.left <= 0) { window.clearInterval(nextCard.tick); void playNextInPip(); return; }
    const whole = Math.ceil(nextCard.left);
    if (whole !== shown) { shown = whole; showNext(); publish(); }
  }, 200);
  showNext();
  publish();
}

/** B while a pressed countdown runs: no next episode after all. Answers whether there was one to cancel. */
function cancelPressCountdown(): boolean {
  if (nextCard.phase !== "count" || !nextCard.pressed) return false;
  api.log("info", "Core pip: next countdown cancelled");
  active?.own?.resetNext(); // 3.4.0 (N1359): an Up next choice no longer skips the episodes in between
  resetNext();
  showNext();
  publish();
  return true;
}

/** 2.5.0: View + R2 (Next track) while picture in picture holds a show starts the same countdown. Answers whether picture
 *  in picture took the press (the shortcut then leaves the music alone). */
export function pipTakesNextTrack(): boolean {
  if (!active?.series || !currentUp()) return false;
  startPressCountdown("Next track");
  return true;
}

function showNext(failed = false) {
  const up = currentUp();
  const shown = failed || nextCard.phase !== "idle" && !!up;
  // 2.3.0: in the big view the card brings the controls back and puts the focus on Next, so A plays it.
  if (big && shown && nextCard.phase === "count" && bigFocus !== "next") { bigFocus = settleBigFocus("next", rowState()); wakeBig(); }
  void emitToPip("core-pip-command", { cmd: "next", show: shown, title: up?.title ?? "", code: up?.code ?? "",
    left: Math.max(0, Math.ceil(nextCard.left)), starting: nextCard.phase === "starting", failed, accent: accent(),
    total: nextCard.pressed ? PRESS_COUNTDOWN_SECONDS : COUNTDOWN_S, pressed: !!nextCard.pressed }).catch(() => {});
}

/** Each report from the window: near the end of a series' episode the Next card comes up and counts down. Returns
 *  whether the next episode is on its way (the window then stays open at the end). */
function followNext(report: Report) {
  if (!active?.series) return false;
  // 2.5.0: a countdown he started with Next runs on its own clock; the episode's end doesn't touch it.
  if (nextCard.pressed && nextCard.phase !== "idle") return true;
  const up = currentUp();
  if (!up?.auto || nextCard.dismissed) return false;
  if (nextCard.phase === "starting") return true;
  const plan = nextUpPlan({ elapsed: report.position, duration: report.duration, ended: !!report.ended, credits: report.credits });
  const now = performance.now();
  if (nextCard.phase === "idle") {
    if (!plan.shown) return false;
    nextCard = { ...nextCard, phase: "count", left: plan.left, at: now };
    up.prepare();
    showNext();
    if (plan.play) void playNextInPip();
    return true;
  }
  // Seeking back out of the last stretch puts the card away.
  if (!plan.shown) { resetNext(); showNext(); return false; }
  // The player's own clock: a pause holds it.
  nextCard.left = plan.left;
  nextCard.at = now;
  if (plan.play) {
    api.log("info", `[core:stremio] pip next episode: ${plan.early && !report.ended ? "credits" : "end of file"} at ${Math.round(report.position)} of ${Math.round(report.duration)} s`);
    void playNextInPip();
  } else showNext();
  return true;
}

/** A in the big view while the card shows, or the countdown's end: the next episode, here. */
async function playNextInPip() {
  const was = active;
  if (!was || nextCard.phase === "starting" || !currentUp()) return;
  if (nextCard.tick) window.clearInterval(nextCard.tick);
  nextCard.phase = "starting";
  showNext();
  api.log("info", "Core pip: the next episode, in picture in picture");
  if (was.own) return playOwnNext(was, was.own);
  playThroughStreaming(was);
}

/** 2.2.0: picture in picture finds and starts the next episode itself, source after source (pipSeries.ts). */
async function playOwnNext(was: Active, own: PipSeriesCopy) {
  // The episode that's ending counts as watched (Continue watching moves on). 3.4.0 (N1360): not when the window holds a
  // source that was never taken (an error clip's length isn't the episode's place).
  if (was.accepted !== false) own.record(was.report.position, was.report.duration);
  const sources = await own.sources().catch((): PipEpisodeSource[] => []);
  if (active !== was) return;
  const up = own.upNext();
  for (const [index, source] of sources.entries()) {
    api.log("info", `Core pip: next episode, source ${index + 1} of ${sources.length} (${source.stream.provider ?? "add-on"})`);
    const name = up ? (up.code ? `${own.show || up.title} · ${up.code.replace(" · ", " ")}` : up.title) : t("Next episode");
    // 3.0.0 (B7): the next episode gets its own add-on subtitles, logged, and keeps the language he was watching with.
    const subtitles = source.subtitles.filter((sub) => !!sub.url).map((sub) => ({ url: sub.url, lang: sub.lang }));
    const wish = was.report.wish ?? was.source.wish;
    api.log("info", `[core:pip] next episode subtitles: ${subtitles.length} of ${source.subtitles.length} from its add-ons`
      + `${wish?.sub?.lang ? `, ${wish.sub.lang} wanted` : wish?.sub === null ? ", off" : ""}`);
    const next: PipSource = { kind: "mpv", url: source.url, at: 0, title: name, subtitles, wish };
    was.source = next;
    was.origin = { kind: "own" };
    was.accepted = false;
    was.report = { position: 0, duration: 0, playing: true, volume: was.report.volume, wish: next.wish };
    was.detail = detailFor(next, true);
    void emitToPip("core-pip-command", { cmd: "swap", source: next }).catch(() => {});
    publish();
    const started = await waitForPicture(source.url, PIP_START_GRACE_MS);
    if (active !== was) return;
    if (started && own.errorClip(source, was.report.duration)) {
      api.log("warn", `Core pip: source ${index + 1} is only an error clip (${Math.round(was.report.duration)} s long); the next one`);
      continue;
    }
    if (started) {
      own.advance(source);
      was.accepted = true;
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
/** 3.4.0 (N0442, N1356): ends a hand-over to Streaming's player that is still on its way (picture in picture closed or
 *  went full screen meanwhile): Streaming's player gets its sound back and the pending start is called off. */
let cancelStreamingNext: (() => void) | null = null;

async function playThroughStreaming(was: Active) {
  const up = pipUpNext();
  if (!up) { ownGaveUp("Streaming's player has closed"); return; }
  // Streaming's player catches up to where the episode got to (so it counts as watched), then starts the next one, muted.
  const mpv = await import("../../cinemaMpv").catch(() => null);
  if (active !== was) return;
  if (was.origin.kind === "html" && was.origin.element.isConnected) was.origin.element.currentTime = was.report.position;
  else if (was.origin.kind === "mpv") await mpv?.command("seek", [was.report.position, "absolute"]).catch(() => {});
  if (active !== was) return;
  await mpv?.setProperty("mute", true).catch(() => {});
  const unmute = () => void mpv?.setProperty("mute", false).catch(() => {});
  nextCard.timer = window.setTimeout(() => { cancelStreamingNext = null; waitForNextInPip(null); gaveUp(unmute); }, NEXT_WAIT_MS);
  const stopTimer = () => { if (nextCard.timer) window.clearTimeout(nextCard.timer); cancelStreamingNext = null; };
  waitForNextInPip({
    started: (url) => { stopTimer(); was.own?.moveOn(); void takeOver(url, up.show, up.code, up.title, unmute); },
    failed: () => { stopTimer(); gaveUp(unmute); },
  });
  const playTimer = window.setTimeout(() => { if (active === was) up.play(); }, 350);
  cancelStreamingNext = () => {
    cancelStreamingNext = null;
    window.clearTimeout(playTimer);
    unmute();
    api.log("info", "Core pip: the next episode's start through Streaming was called off; its player has its sound back");
  };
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
  if (element) { at = element.currentTime; element.pause(); tracks = await htmlTracks(element); }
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
  active.accepted = true;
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
  // 4.0.0 (tour 19): the game goes to the level "Which is louder" says for it (pip.rs pip_game_share), set first.
  void applyBalance().finally(() => core("pip_duck", { on: true, dirs }).catch(() => {}));
}

/** Core 4.0.0 (tour 19, drawing 72): "Which is louder" for the game running: the game's share (pip.rs) and the film's
 *  (the window's own volume, PipWindow.tsx). In the middle both play as they are. */
let balanceSaid = -1;
function applyBalance(): Promise<unknown> {
  if (!active) return Promise.resolve();
  const game = runningGame();
  const value = game ? balanceFor(game.id, eternalSettings().pipBalance) : 50;
  const levels = balanceLevels(value);
  if (value !== balanceSaid) { balanceSaid = value; api.log("info", `[core:pip] which is louder: ${value} (film ${Math.round(levels.film * 100)}%, game ${Math.round(levels.game * 100)}%)`); }
  void emitToPip("core-pip-command", { cmd: "balance", film: levels.film }).catch(() => {});
  return core("pip_game_share", { share: levels.game }).catch(() => {});
}

/** Core 4.0.0 (tour 19): the card's "Which is louder" moved (0 the film, 100 the game); kept for the game running. */
export function setPipBalance(value: number) {
  const game = runningGame();
  if (!active || !game) return;
  const next = clampBalance(value);
  void setEternal({ pipBalance: { ...(eternalSettings().pipBalance ?? {}), [game.id]: next } })
    .catch((error: unknown) => api.log("warn", `[core:pip] which is louder wasn't kept (${String(error).slice(0, 120)})`))
    .then(() => { void applyBalance(); publish(); });
}

function volume(level: number) {
  if (!active) return;
  const next = Math.max(0, Math.min(100, Math.round(level)));
  youtubeDo("volume", { level: next }); // 3.4.0 (tour 6)
  active.report = { ...active.report, volume: next };
  publish();
  void emitToPip("core-pip-command", { cmd: "volume", level: next }).catch(() => {});
}

/** 3.4.0 (tour 6): the same command for Core's YouTube page in the window (its page can't hear the window's own). */
function youtubeDo(action: string, extra: { by?: number; level?: number } = {}) {
  if (active?.source.kind !== "youtube") return;
  void core("pip_youtube_do", { action, ...extra }).catch(() => {});
}

function command(cmd: string, level?: number, id?: string) {
  if (active?.source.kind === "youtube") {
    if (cmd === "toggle" || cmd === "play-pause") youtubeDo("play-pause");
    else if (cmd === "seek+10" || cmd === "forward-10") youtubeDo("seek", { by: 10 });
    else if (cmd === "seek-10" || cmd === "back-10") youtubeDo("seek", { by: -10 });
  }
  switch (cmd) {
    case "volume": if (typeof level === "number") volume(level); return;
    case "balance": if (typeof level === "number") setPipBalance(level); return; // 4.0.0 (tour 19): "Which is louder"
    case "report": return publish();
    case "toggle": case "play-pause": return void emitToPip("core-pip-command", { cmd: "play-pause" }).catch(() => {});
    case "seek+10": case "forward-10": return void emitToPip("core-pip-command", { cmd: "seek", by: 10 }).catch(() => {});
    case "seek-10": case "back-10": return void emitToPip("core-pip-command", { cmd: "seek", by: -10 }).catch(() => {});
    // 3.3.0 (M3): the bar's seek line while it follows an episode here: `level` is the second to go to.
    case "seek-to": {
      if (!active || typeof level !== "number" || !Number.isFinite(level)) return;
      const by = Math.round(level - active.report.position);
      // 3.5.0 (tour 20): Core's YouTube page in the window takes it itself (its page can't hear the window's own).
      if (active.source.kind === "youtube") {
        if (by) youtubeDo("seek", { by });
        active.report = { ...active.report, position: Math.max(0, level) };
        publish();
        return;
      }
      if (by) void emitToPip("core-pip-command", { cmd: "seek", by }).catch(() => {});
      return;
    }
    case "corner": return void move({ corner: CORNERS[(CORNERS.indexOf(place.corner) + 1) % CORNERS.length] });
    case "size": return void move({ size: SIZES[(SIZES.indexOf(place.size) + 1) % SIZES.length] });
    case "close": return void closePip();
    case "full": return void backToFullScreen();
    case "big": return void setBig(!big);
    // 3.4.0: the Player card's "Second screen" / "Move to the TV".
    case "monitor": return void toScreen("monitor");
    case "tv": return void toScreen("tv");
    // build/2.1-cc's Player extended view. 2.5.0: Next starts the 5-second countdown; Next again (A) plays it now.
    case "next": if (active?.series && currentUp()) startPressCountdown("Player"); return;
    case "next-cancel": cancelPressCountdown(); return;
    // 2.5.0: A on an Up next row: that episode, through the same countdown.
    case "next-to": {
      if (!id || !active?.own || nextCard.phase === "starting") return;
      if (!active.own.chooseNext(id)) return;
      resetNext();
      publish();
      startPressCountdown("Up next row");
      return;
    }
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
    hasNext: !!active?.series && !!currentUp(),
    // 3.4.0 (N0439): Full screen only while there is a player to go back to (a gone clip viewer has none; Streaming's mpv is
    // checked on the press); Core's YouTube page always has one (tour 6).
    canFull: active?.source.kind === "youtube" || (active?.origin.kind !== "own" && !(active?.origin.kind === "html" && !active.origin.element.isConnected)),
    monitor: monitorOn() };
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
    case "next": if (active?.series && currentUp()) startPressCountdown("big view"); return; // 2.5.0: the countdown; again plays now
    case "corner":
      void move({ corner: CORNERS[(CORNERS.indexOf(place.corner) + 1) % CORNERS.length] });
      return void emitToPip("core-pip-command", { cmd: "corner", corner: place.corner }).catch(() => {});
    case "full": return void backToFullScreen();
    case "screen": void toScreen(onMonitor ? "tv" : "monitor"); return void emitToPip("core-pip-command", { cmd: "screen", onMonitor: !onMonitor }).catch(() => {});
    case "close": return void closePip();
  }
}

function ring(on: boolean) {
  bigHolding = on;
  void emitToPip("core-pip-command", { cmd: "ring", on, ms: CONFIRM_MS }).catch(() => {});
}

/** 3.5.0 (his 3.4.0 tour 20; drawing 62, T34Seek): the big view's time line. While LB or RB is held the dot and the time
 *  over it move on the window's line and the video keeps playing; it jumps once when the button is let go. */
const pipSeeker = createSeeker({
  position: () => active?.report.position ?? 0,
  duration: () => active?.report.duration ?? 0,
  seek: (to) => command("seek-to", to),
  show: (at) => void emitToPip("core-pip-command", { cmd: "seek-preview", at }).catch(() => {}),
});

/** LB/RB (or LT/RT) in the big view while Core is in front (PipBigInput.tsx): each press, its repeats while held, and
 *  its letting go. */
export function pipBigSeek(direction: 1 | -1, repeat: boolean, release: boolean) {
  if (!active || !big) return;
  if (release) { pipSeeker.release(); return; }
  if (bigFaded) { if (!repeat) wakeBig(); return; }
  wakeBig();
  if (!repeat) flash(direction < 0 ? "back" : "forward");
  pipSeeker.press(direction, repeat);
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
    // 3.5.0 (tour 20, drawing 62): LB/RB (and LT/RT) move the big view's time line: 10 s a tap, held 30 then 60, one jump.
    case "lb": case "lt": flash("back"); return pipSeeker.press(-1, false);
    case "rb": case "rt": flash("forward"); return pipSeeker.press(1, false);
    case "up": flash("volume"); return volume((active.report.volume ?? 100) + 10);
    case "down": flash("volume"); return volume((active.report.volume ?? 100) - 10);
    case "x": return pressBig("corner"); // meaning: options (the full-screen video exception keeps 2.1.0's corner)
    case "b-down": return ring(true); // meaning: closeThis (the ring fills while B is held)
    case "b-cancel": bWoke = false; return ring(false); // 4.0.0 (code check N0452): the next tap of B counts
    case "b":
      ring(false);
      if (bWoke) { bWoke = false; return; }
      if (cancelPressCountdown()) return; // 2.5.0: B cancels a pressed countdown before it shrinks the video
      return void setBig(false);
    case "hold-b": ring(false); bWoke = false; return void closePip(); // meaning: closeThis
  }
}

/** 3.5.0 (his 3.4.0 tour 20: "Today it stays at the start for YouTube"): while Core's YouTube page plays in the window,
 *  its video's time is read from the page once a second (twice in the big view), for the Player, the music bar and the big
 *  view's line. */
function youtubeClock() {
  let reading = false;
  let at = 0;
  window.setInterval(() => {
    if (reading || active?.source.kind !== "youtube") return;
    const now = performance.now();
    if (now - at < (big ? 450 : 950)) return;
    at = now;
    reading = true;
    const was = active;
    void core<[number, number, boolean] | null>("pip_youtube_time").then((answer) => {
      if (!answer || active !== was || !active) return;
      const [position, duration, playing] = answer;
      active.report = { ...active.report, position, duration: duration || active.report.duration, playing };
      void emitToPip("core-pip-command", { cmd: "clock", position, duration: duration || active.report.duration, playing }).catch(() => {});
      pipSeeker.heard(position);
      bigReport();
      publish();
    }, () => {}).finally(() => { reading = false; });
  }, 250);
}

/** Main window only. */
export function watchPip() {
  setPipChordHandler(() => void togglePip());
  window.addEventListener("core:pip-command", (event) => {
    const detail = (event as CustomEvent<{ cmd?: string; level?: number; id?: string }>).detail;
    if (typeof detail?.cmd === "string") command(detail.cmd, detail.level, typeof detail.id === "string" ? detail.id : undefined);
  });
  if (!isTauri) return;
  watchDock();
  youtubeClock(); // 3.5.0 (tour 20)
  watchOverVideo(); // 3.0.0 (Q1)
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
      if (big) void emitToPip("core-pip-command", { cmd: "big", on: true, accent: accent(), corner: place.corner, pad: padLabels }).catch(() => {});
    }, { target: "main" });
    // Its page found the picture's shape: the window takes it.
    void listen<{ aspect?: number; crop?: string }>("core-pip-shape", ({ payload }) => {
      const aspect = Number(payload?.aspect);
      if (payload?.crop) api.log("info", `Core pip: ${payload.crop}`);
      if (!active || !Number.isFinite(aspect) || aspect < .3 || aspect > 4) return;
      if (active.aspect && Math.abs(active.aspect - aspect) < .01) return;
      active.aspect = aspect;
      publish();
      // 3.3.0 (W1): before the window shows, its shape is set at once, so it never reshapes on screen.
      if (big || !stages.warp && !stages.dock) shaping = settle(revealed ? 220 : 0);
    }, { target: "main" });
    // 3.3.0 (W2): Home + the right stick makes it a size larger or smaller; letting Home go after Home + the left stick keeps
    // the place for Home (Rust has already settled the window there).
    void listen<{ phase?: string; by?: number; spot?: { x: number; y: number } | null }>("core-pip-stick", ({ payload }) => {
      if (!active || big) return;
      const spot = validSpot(payload?.spot);
      if (payload?.phase === "size") {
        const at = SIZES.indexOf(place.size);
        const size = SIZES[Math.min(SIZES.length - 1, Math.max(0, at + (Number(payload.by) > 0 ? 1 : -1)))];
        if (size === place.size) return;
        api.log("info", `[core:pip] Home + right stick: ${size}`);
        // The place it has now is kept first, so the new size grows from there (not from its corner).
        void (spot ? setEternal({ pipSpot: spot }) : Promise.resolve()).catch(() => {}).then(() => move({ size }));
      } else if (payload?.phase === "end" && spot) {
        void setEternal({ pipSpot: spot });
        api.log("info", `[core:pip] place kept for Home: ${Math.round(spot.x * 100)}% across, ${Math.round(spot.y * 100)}% down`);
        publish();
      }
    }, { target: "main" });
    // 3.3.0 (W1): the page has its first frame: once any reshape has landed, the window that waited hidden shows.
    void listen<{ how?: string }>("core-pip-first-frame", ({ payload }) => {
      if (!active || revealed) return;
      const how = String(payload?.how ?? "first frame ready");
      void shaping.then(() => new Promise((resolve) => window.setTimeout(resolve, 34))).then(async () => {
        if (!active || revealed) return;
        revealed = true;
        await core("pip_reveal", { why: `first frame ready: ${how}` }).catch(() => {});
      });
    }, { target: "main" });
    void listen<Report>("core-pip-report", ({ payload }) => {
      if (!active) return;
      // 3.4.0 (N0445): a report still on its way from the episode before (its address differs) doesn't count for this one.
      if (payload.url && "url" in active.source && payload.url !== active.source.url) return;
      // 3.5.0 (tour 20): Core's YouTube page has no video in the window; its clock comes from the page (youtubeClock).
      active.report = active.source.kind === "youtube"
        ? { ...payload, position: active.report.position, duration: active.report.duration, playing: active.report.playing, volume: payload.volume ?? active.report.volume }
        : { ...payload, volume: payload.volume ?? active.report.volume };
      pipSeeker.heard(active.report.position);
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
