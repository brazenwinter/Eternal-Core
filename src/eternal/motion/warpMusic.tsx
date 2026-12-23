// Warp with music (Core 2.3.0, board T22PiP, signed off 22 Dec: "the song card sits in Warp's middle like picture in
// picture. A new setting, 'Fade music while a game launches', fades it out, and Y keeps it playing during a launch").
//
// When a song is playing as Warp begins and no video is in picture in picture, its card (cover, where it plays from, the
// title, the artist, its progress, the music's level and what happens to it) takes the video's place in Warp's middle:
// the game's logo above, the crimson line and its steps under it (warpPip.css, the same room the video makes). With the
// setting on (the default) the music fades out over three seconds from Warp's start and pauses where it got to; its own
// volume is never touched (YouTube Music through its passing gain, files and podcasts put back after the pause). Y during
// the launch turns that round for this launch only: it keeps the music (bringing it back if it had faded) or fades it.
// At the hand-off the card leaves with the logo. A launch that ends without the game (an error, B to hide) gives the
// music back. Nothing is resumed when the game later closes: the Player still has the song where it stopped.
// One hook in warp.tsx's CoreWarpLaunch.
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { api, isTauri } from "../../api";
import { Glyph } from "../../components/Glyph";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { fadeLocalMusicForPreview } from "../../music";
import { youtubeMusicPlayer } from "../../youtubeMusic";
import { usePipState } from "../media/pip";
import { setPodcastVolume, togglePodcast, usePodcastPlayer } from "../music/podcastPlayer";
import { usePlayerNow, type PlayerNow } from "../music/source";
import { useEternal } from "../settings";
import { reducedMotion, useReducedMotionSetting } from "./common";
import { fadeLevel, WARP_BACK_MS, WARP_FADE_MS, warpMusicChip, warpMusicHint, warpMusicMode, warpMusicShows, type WarpMusicStage } from "./warpMusicRules";
import { fillStyle } from "../look/motion";

const log = (message: string) => { try { api.log("info", `[core:warp] music: ${message}`); } catch { /* outside the app */ } };
const SOURCE_NAMES: Record<string, string> = { youtubeMusic: "YouTube Music", local: "On this PC", podcast: "Podcast" };

/** "1:05", "1:02:10". */
function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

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

  /** Fades out over WARP_FADE_MS (at once with Reduce Motion), then pauses. */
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

  /** The launch is over. Handed off to the game: a fade still under way pauses now (files finish their own short fade,
   *  so their volume never jumps back for a moment). Ended without the game: the music comes back. */
  finish(handedOff: boolean) {
    if (handedOff) {
      if (this.stage === "fading" && this.source !== "local") void this.pause(++this.run);
      return;
    }
    if (this.stage !== "playing") this.back();
  }
}

/** Warp's middle for the card, as warpPip.tsx's box for a video: about 880 × 300 at 1080p, a little above the centre. */
function cardBox() {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const width = Math.min(window.innerWidth * .8, 55 * rem), height = 18.75 * rem;
  return { left: (window.innerWidth - width) / 2, top: window.innerHeight * .4167 - height / 2, width, height };
}

export function WarpMusic({ root, on, handoff }: { root: RefObject<HTMLElement | null>; on: boolean; handoff: boolean }) {
  const pip = usePipState();
  const now = usePlayerNow(on);
  const fades = useEternal("warpFadeMusic");
  // The song as Warp began (only one that was playing then); a song that starts later doesn't join this launch.
  const [song, setSong] = useState<PlayerNow | null>(null);
  const opened = useRef(0);
  const [presses, setPresses] = useState(0);
  const [stage, setStage] = useState<WarpMusicStage>("playing");
  const [level, setLevel] = useState(1);
  const fader = useRef<Fader | null>(null);
  const reduced = useReducedMotionSetting();

  useEffect(() => {
    if (!on) { setSong(null); setPresses(0); setStage("playing"); setLevel(1); return; }
    opened.current = performance.now();
  }, [on]);
  // YouTube Music's state comes from a poll: give it a moment after Warp begins to say it plays.
  useEffect(() => {
    if (!on || handoff || song || !now) return;
    if (performance.now() - opened.current > 2500) return;
    if (!warpMusicShows({ playing: now.playing, pipActive: !!pip.active, warpOn: on })) return;
    setSong(now);
    log(`${now.source} plays as Warp begins: the card shows`);
  }, [on, handoff, song, now, pip.active]);

  const mode = warpMusicMode(fades, presses);
  // The fade follows the mode: fade out, or keep (bringing it back).
  useEffect(() => {
    if (!song) return;
    const current = fader.current ?? (fader.current = new Fader(song.source, (next, value) => { setStage(next); setLevel(value); }));
    if (mode === "fade") current.start(); else current.back();
  }, [song, mode]);
  // The hand-off pauses a fade still under way; a launch that ends without the game gives the music back.
  const handed = useRef(false);
  handed.current = handoff;
  useEffect(() => () => { fader.current?.finish(handed.current); fader.current = null; }, [song]);
  useEffect(() => { if (handoff && fader.current?.current() === "fading") fader.current.finish(true); }, [handoff]);

  const shown = !!song && !pip.active;
  // The logo and the line make room for the card, as for a video (warpPip.css).
  useLayoutEffect(() => {
    const parent = root.current?.parentElement;
    if (!parent || !shown) return;
    const place = () => {
      const box = cardBox();
      parent.style.setProperty("--core-pip-top", `${box.top}px`);
      parent.style.setProperty("--core-pip-bottom", `${box.top + box.height}px`);
    };
    place();
    parent.classList.add("core-warp-pip", "core-warp-music");
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("resize", place);
      parent.classList.remove("core-warp-pip", "core-warp-music");
      parent.style.removeProperty("--core-pip-top");
      parent.style.removeProperty("--core-pip-bottom");
    };
  }, [root, shown]);

  // Y during the launch: keep the music, or fade it (this launch only). // meaning: search (Warp has no search; the
  // board gives Y to the music here)
  useInput((action, repeat) => {
    if (action !== "y") return false;
    if (repeat) return "silent";
    setPresses((count) => count + 1);
    return "silent";
  }, Layer.update + 31, shown && !handoff);

  if (!shown || !song) return null;
  const live = now && now.source === song.source && now.title === song.title ? now : song;
  const share = live.duration > 0 ? Math.min(1, live.elapsed / live.duration) : 0;
  const fading = mode === "fade";
  const box = cardBox();
  const style = { left: box.left, top: box.top, width: box.width, height: box.height } as CSSProperties;
  return <>
    <div className="core-warp-music-card core-surface-glass" style={style} data-handoff={handoff || undefined} data-reduced={reduced || undefined} role="status"
      aria-label={t("{title}, {state}", { title: song.title, state: t(warpMusicChip(mode, stage)) })}>
      <div className="core-warp-music-art">{song.art ? <img src={song.art} alt="" /> : null}</div>
      <div className="core-warp-music-text">
        <div className="core-warp-music-source">{t(SOURCE_NAMES[song.source] ?? "Music")}</div>
        <div className="core-warp-music-title">{song.title}</div>
        {song.artist && <div className="core-warp-music-artist">{song.artist}</div>}
        {live.duration > 0 && <div className="core-warp-music-time">
          <span>{clock(live.elapsed)}</span><div className="core-warp-music-bar"><b style={fillStyle(share)} /></div><span className="is-muted">{clock(live.duration)}</span>
        </div>}
        <div className={`core-warp-music-level${fading ? " is-fading" : ""}`}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z" />{level > .05 && <path d="M16 9a4 4 0 0 1 0 6" />}{level > .5 && <path d="M18.5 6.5a8 8 0 0 1 0 11" />}</svg>
          <span className="core-warp-music-meter"><b style={{ width: `${Math.round(level * 100)}%` }} /></span>
          <span className="core-warp-music-chip">{t(warpMusicChip(mode, stage))}</span>
        </div>
      </div>
    </div>
    {!handoff && <div className="core-warp-music-hint"><Glyph b="y" />{t(warpMusicHint(mode))}</div>}
  </>;
}
