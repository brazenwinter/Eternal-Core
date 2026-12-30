// Core 3.2.0 (tour P2, his words: "Don't fade out music to fast, it's stopping before the game even starts"): the music
// at a launch, kept apart from Aster's launch screen.
//
// 3.1.0 faded the song over three seconds from Warp's start, inside LaunchScene, and paused it; Persona 3 Reload drew
// after ten seconds, so the music stopped six seconds before the game showed anything (his log: fade 1798102537, paused
// 1798102540, the game drawing 1798102546). Now the song plays at its own level through Warp and fades over WARP_FADE_MS
// from the game's first frame: the launch's "revealed" state in the store (the curtain released, game-curtain-released)
// or its window ready (phase "started"). If neither comes within WARP_FADE_SAFETY_MS of Warp's start it fades anyway.
// A launch that ends without the game (an error, a time-out, B to hide, another launch) gives the music back.
//
// This lives outside LaunchScene on purpose: the store drives it, so the fade carries on after the launch screen has
// gone (Aster's LaunchOverlay unmounts LaunchScene as the game takes the screen; Aster 1.2 does that sooner), and nothing
// unmounting can bring the song back. warpMusic.tsx (the card in Warp's middle) only begins it and passes Y presses on.
import { invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { api, isTauri } from "../../api";
import { fadeLocalMusicForPreview } from "../../music";
import { useStore } from "../../store";
import { youtubeMusicPlayer } from "../../youtubeMusic";
import { setPodcastVolume, togglePodcast, usePodcastPlayer } from "../music/podcastPlayer";
import { noteMusicHeld } from "../music/musicHold"; // Core 4.0.0 (tour 13)
import type { PlayerNow } from "../music/source";
import { reducedMotion } from "./common";
import { fadeLevel, launchEnded, launchHandedOff, launchMusicAction, WARP_BACK_MS, WARP_FADE_MS, WARP_FADE_SAFETY_MS, warpMusicMode,
  type LaunchLook, type WarpMusicMode, type WarpMusicStage } from "./warpMusicRules";

const log = (message: string) => { try { api.log("info", `[core:warp] music: ${message}`); } catch { /* outside the app */ } };

const ytmGain = (gain: number) => isTauri ? invoke<void>("music_preview_gain", { player: "youtubeMusic", gain: Math.max(0, Math.min(1, gain)) }).catch(() => {}) : Promise.resolve();

/**
 * One launch's fade: start() fades the source out and pauses it, back() brings it back (from wherever the fade got to),
 * level() is where it is now (for the card). Each source keeps its own saved volume.
 */
class Fader {
  private stage: WarpMusicStage = "playing";
  private levelNow = 1;
  private run = 0;
  private resumeLocal: ((fadeMs?: number) => Promise<void>) | undefined;
  private podcastVolume = 1;
  constructor(private source: PlayerNow["source"], private changed: (stage: WarpMusicStage, level: number) => void) {}

  level() { return this.levelNow; }
  current() { return this.stage; }

  private set(stage: WarpMusicStage, level: number) { this.stage = stage; this.levelNow = level; this.changed(stage, level); }

  /** Fades out over WARP_FADE_MS (at once with Reduce Motion), then pauses. 3.2.0: called at the game's first frame. */
  start() {
    if (this.stage !== "playing") return;
    const run = ++this.run;
    const from = this.levelNow;
    const ms = reducedMotion() ? 0 : WARP_FADE_MS * from;
    const started = performance.now();
    this.set("fading", from);
    log(`fading ${this.source} over ${Math.round(ms)} ms`);
    if (this.source === "local") {
      // music.ts's own fade, which pauses at the end and puts the volume back.
      void fadeLocalMusicForPreview(Math.max(1, ms), () => this.run === run && this.stage === "fading", () => true).then((resume) => {
        if (this.run !== run) { void resume?.(WARP_BACK_MS); return; }
        this.resumeLocal = resume;
        this.set("faded", 0);
        log("paused for the game (files)");
        // Core 4.0.0 (tour 13, review): files carry on after the game too; music.ts's own resume comes back with its fade.
        if (resume) noteMusicHeld("game", look()?.id ?? state.id, "local", resume);
      });
    }
    if (this.source === "podcast") this.podcastVolume = usePodcastPlayer.getState().volume || 1;
    const tick = () => {
      if (this.run !== run || this.stage !== "fading") return;
      const level = fadeLevel(performance.now() - started, from, Math.max(1, ms));
      this.levelNow = level;
      this.changed("fading", level);
      if (this.source === "youtubeMusic") void ytmGain(level);
      if (this.source === "podcast") setPodcastVolume(this.podcastVolume * level);
      if (level > 0) { window.setTimeout(tick, 60); return; }
      if (this.source === "local") return; // its own fade ends it
      void this.pause(run);
    };
    tick();
  }

  private async pause(run: number) {
    if (this.source === "youtubeMusic") {
      await youtubeMusicPlayer({ action: "pause" }).catch(() => null);
      // Its gain comes back once it has stopped, so the song never jumps back in loud.
      window.setTimeout(() => { if (this.stage !== "playing") void ytmGain(1); }, 400);
    }
    if (this.source === "podcast") {
      if (usePodcastPlayer.getState().playing) togglePodcast();
      setPodcastVolume(this.podcastVolume);
    }
    if (this.run !== run) return;
    this.set("faded", 0);
    log(`paused for the game (${this.source})`);
    noteMusicHeld("game", look()?.id ?? state.id, this.source); // Core 4.0.0 (tour 13): it carries on when the game ends
  }

  /** Back to playing at its own level, quickly. */
  back() {
    if (this.stage === "playing") return;
    const run = ++this.run;
    const was = this.stage;
    const from = this.levelNow;
    this.set("playing", from);
    log(`kept (${this.source}, ${was === "faded" ? "playing again" : "fade stopped"})`);
    if (this.source === "local") {
      const resume = this.resumeLocal;
      this.resumeLocal = undefined;
      if (resume) void resume(reducedMotion() ? 0 : WARP_BACK_MS);
      this.levelNow = 1;
      this.changed("playing", 1);
      return;
    }
    const started = performance.now();
    const ms = reducedMotion() ? 0 : WARP_BACK_MS;
    if (was === "faded") {
      if (this.source === "youtubeMusic") void ytmGain(0).then(() => youtubeMusicPlayer({ action: "play" }).catch(() => null));
      if (this.source === "podcast") { setPodcastVolume(0); if (!usePodcastPlayer.getState().playing) togglePodcast(); }
    }
    const rise = () => {
      if (this.run !== run) return;
      const share = ms ? Math.min(1, (performance.now() - started) / ms) : 1;
      const level = (was === "faded" ? 0 : from) + (1 - (was === "faded" ? 0 : from)) * share;
      this.levelNow = level;
      this.changed("playing", level);
      if (this.source === "youtubeMusic") void ytmGain(level);
      if (this.source === "podcast") setPodcastVolume(this.podcastVolume * level);
      if (share < 1) window.setTimeout(rise, 45);
    };
    rise();
  }

}


// ---- The launch's music, driven by the store -----------------------------------------------------------------------

export type LaunchMusicState = {
  /** The launch this belongs to (the game's id), or null when no song joined a launch. */
  id: string | null;
  mode: WarpMusicMode;
  stage: WarpMusicStage;
  level: number;
};

const IDLE: LaunchMusicState = { id: null, mode: "fade", stage: "playing", level: 1 };
let state: LaunchMusicState = IDLE;
const listeners = new Set<() => void>();
const publish = (next: Partial<LaunchMusicState>) => { state = { ...state, ...next }; listeners.forEach((listener) => listener()); };

type Run = { id: string; fader: Fader; settingFades: boolean; presses: number; began: number; handedOff: boolean; stop: () => void };
let run: Run | null = null;

const look = (): LaunchLook => {
  const launching = useStore.getState().launching;
  return launching ? { id: launching.id, phase: launching.phase, revealed: launching.revealed } : null;
};

/** Looks at the launch and does what the rules say. Called on every store change and by the safety timer. */
function step(current: Run) {
  if (run !== current) return;
  const now = look();
  const mode = warpMusicMode(current.settingFades, current.presses);
  const handedOff = current.handedOff || launchHandedOff(now, current.id);
  const ended = !handedOff && launchEnded(now, current.id);
  if (handedOff && !current.handedOff) {
    current.handedOff = true;
    log(mode === "fade" ? `the game drew: fading ${Math.round(WARP_FADE_MS / 1000)} s from its first frame` : "the game drew: the music keeps playing");
  }
  const action = launchMusicAction({ mode, handedOff, ended, elapsed: performance.now() - current.began });
  if (action === "fade") {
    if (!handedOff && current.fader.current() === "playing") log(`no first frame in ${WARP_FADE_SAFETY_MS / 1000} s: fading anyway`);
    current.fader.start();
  } else if (action === "back") {
    if (ended && current.fader.current() !== "playing") log("the launch ended without the game: the music comes back");
    current.fader.back();
  }
  // Done once the game has the screen (the fade then runs to its end on its own) or the launch is over.
  if (handedOff || ended) { current.stop(); run = null; }
}

/** A song joins this launch (warpMusic.tsx, as Warp begins). It plays on at its own level until the game's first frame. */
export function beginLaunchMusic(id: string, source: PlayerNow["source"], settingFades: boolean) {
  if (run?.id === id) return;
  run?.stop();
  const fader = new Fader(source, (stage, level) => { if (state.id === id) publish({ stage, level }); });
  let timer = 0;
  let unsubscribe = () => {};
  const current: Run = {
    id, fader, settingFades, presses: 0, began: performance.now(), handedOff: false,
    stop: () => { window.clearTimeout(timer); unsubscribe(); },
  };
  run = current;
  publish({ id, mode: warpMusicMode(settingFades, 0), stage: "playing", level: 1 });
  log(warpMusicMode(settingFades, 0) === "fade" ? `${source} plays on until the game's first frame` : `${source} keeps playing into the game`);
  unsubscribe = useStore.subscribe((next, previous) => { if (next.launching !== previous.launching) step(current); });
  timer = window.setTimeout(() => step(current), WARP_FADE_SAFETY_MS + 50);
  step(current);
}

/** Y on Warp: keep the music, or fade it, for this launch only. Ignored once the game has the screen. */
export function pressLaunchMusicY() {
  const current = run;
  if (!current || current.handedOff) return;
  current.presses += 1;
  const mode = warpMusicMode(current.settingFades, current.presses);
  publish({ mode });
  log(mode === "keep" ? "Y: kept for this launch" : "Y: fades at the game's first frame");
  step(current);
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** The card's view of the launch's music: mode, stage and level, for the game `id` only. */
export function useLaunchMusic(id: string | null | undefined): LaunchMusicState {
  const now = useSyncExternalStore(subscribe, () => state, () => IDLE);
  return id && now.id === id ? now : IDLE;
}
