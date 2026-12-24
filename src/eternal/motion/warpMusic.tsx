// Warp with music (Core 2.3.0, board T22PiP, signed off 22 Dec: "the song card sits in Warp's middle like picture in
// picture. A new setting, 'Fade music while a game launches', fades it out, and Y keeps it playing during a launch").
//
// When a song is playing as Warp begins and no video is in picture in picture, its card (cover, where it plays from, the
// title, the artist, its progress, the music's level and what happens to it) takes the video's place in Warp's middle:
// the game's logo above, the crimson line and its steps under it (warpPip.css, the same room the video makes). With the
// setting on (the default) the music fades out and pauses where it got to; its own volume is never touched (YouTube Music
// through its passing gain, files and podcasts put back after the pause). Y during the launch turns that round for this
// launch only: it keeps the music (bringing it back if it had faded) or fades it. At the hand-off the card leaves with
// the logo. A launch that ends without the game (an error, B to hide) gives the music back. Nothing is resumed when the
// game later closes: the Player still has the song where it stopped. One hook in warp.tsx's CoreWarpLaunch.
//
// Core 3.2.0 (tour P2): the fade itself lives in launchMusic.ts, outside Aster's launch screen and driven by the launch's
// "revealed" state: it starts at the game's first frame (30 s safety), not at Warp's start, and carries on after this
// card and the launch screen are gone. This card only begins it, passes Y on and shows where it is.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { api } from "../../api";
import { Glyph } from "../../components/Glyph";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { useStore } from "../../store";
import { usePipState } from "../media/pip";
import { usePlayerNow, type PlayerNow } from "../music/source";
import { useEternal } from "../settings";
import { useReducedMotionSetting } from "./common";
import { beginLaunchMusic, pressLaunchMusicY, useLaunchMusic } from "./launchMusic";
import { warpMusicChip, warpMusicHint, warpMusicShows } from "./warpMusicRules";
import { fillStyle } from "../look/motion";

const log = (message: string) => { try { api.log("info", `[core:warp] music: ${message}`); } catch { /* outside the app */ } };
const SOURCE_NAMES: Record<string, string> = { youtubeMusic: "YouTube Music", local: "On this PC", podcast: "Podcast" };

/** "1:05", "1:02:10". */
function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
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
  const launchId = useStore((state) => state.launching?.id ?? null);
  // The song as Warp began (only one that was playing then); a song that starts later doesn't join this launch.
  const [song, setSong] = useState<PlayerNow | null>(null);
  const opened = useRef(0);
  const music = useLaunchMusic(song ? launchId : null);
  const { mode, stage, level } = music;
  const reduced = useReducedMotionSetting();

  useEffect(() => {
    if (!on) { setSong(null); return; }
    opened.current = performance.now();
  }, [on]);
  // YouTube Music's state comes from a poll: give it a moment after Warp begins to say it plays.
  useEffect(() => {
    if (!on || handoff || song || !now || !launchId) return;
    if (performance.now() - opened.current > 2500) return;
    if (!warpMusicShows({ playing: now.playing, pipActive: !!pip.active, warpOn: on })) return;
    setSong(now);
    log(`${now.source} plays as Warp begins: the card shows`);
    // 3.2.0: the fade belongs to launchMusic.ts from here, so it keeps going when this card goes.
    beginLaunchMusic(launchId, now.source, fades);
  }, [on, handoff, song, now, pip.active, launchId, fades]);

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
    pressLaunchMusicY();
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
