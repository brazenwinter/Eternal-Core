// Core 2.5.0 (2.4.0 tour: "Bottom bar during playback is nice, how can we get that functionality on all screens during
// playback?" and "What are we doing with the void that the footer left?"; board T24MusicBar): a slim now-playing strip
// at the bottom left of every page while music or a podcast plays, in the band the old footer left. Cover, title ·
// artist, a thin progress line on its top edge, a small play/pause glyph, and Up next when there's room.
//
// It is never a focus stop, so every button keeps its meaning everywhere; the music is reached through the Control
// Center's Player widget and the play/pause shortcut (player.ts `musicPlayPause`, Home + Y by default). It shows while
// something plays and for 10 minutes after a pause, lit for 4 s after a change or a press, then dimmed. It hides in a
// game, full-screen video, picture in picture's big view, the keyboard, Warp, boot, sleep, the screensaver, the
// Control Center, options sheets, the visualiser and the Music tab (which has its own bar). While it shows, it sets the
// room it takes (--core-np-strip-room) and the page frame (look/frame.css, 3.0.0) ends every page above it, so nothing
// ever sits under it. Aster mode keeps Aster's footer.
import { useEffect, useRef, useState } from "react";
import { t } from "../../../i18n";
import { useMusic } from "../../../music";
import { useStore } from "../../../store";
import { usePipState } from "../../media/pip";
import { useCoreHold } from "../../shell/hold";
import { useCoreMarks, useReducedMotionSetting } from "../../shell/marks";
import { usePlayer } from "../player";
import { usePlayerPulse } from "../playerEngine";
import { stripLine, stripLit, stripShown, type StripCover } from "./stripRules";
import "./strip.css";

/** Screens drawn over the page that the strip stays out from under (read from the page: they belong to many owners). */
const COVERS = {
  keyboard: ".osk-row",
  motion: ".core-boot, .core-sleep, .core-saver, .core-warp",
  sheet: ".core-sheet-layer, .np-stage, .cc-fullscreen.is-open",
};

function readCovers() {
  if (typeof document === "undefined") return { keyboard: false, motion: false, sheet: false, mpv: false };
  return {
    keyboard: !!document.querySelector(COVERS.keyboard),
    motion: !!document.querySelector(COVERS.motion),
    sheet: !!document.querySelector(COVERS.sheet),
    mpv: document.documentElement.classList.contains("aster-mpv-active"),
  };
}

/** What covers the page now: the stores, and the page itself looked at twice a second while it matters. */
function useCover(watch: boolean): StripCover {
  const hold = useCoreHold();
  const controlCenter = useStore((state) => state.overlay === "menu");
  const launching = useStore((state) => !!state.launching);
  const youtube = useStore((state) => state.youtubeSiteOpen && !state.youtubeSiteBackground);
  const stage = useMusic((state) => state.fullscreen);
  const pip = usePipState();
  const [dom, setDom] = useState(readCovers);
  useEffect(() => {
    if (!watch) return;
    const look = () => setDom((last) => { const now = readCovers(); return JSON.stringify(now) === JSON.stringify(last) ? last : now; });
    look();
    const timer = window.setInterval(look, 500);
    return () => window.clearInterval(timer);
  }, [watch]);
  return {
    game: !!hold.game, video: hold.video || youtube || dom.mpv, pipBig: "big" in pip && !!pip.big, keyboard: dom.keyboard,
    motion: launching || dom.motion, controlCenter, sheet: stage || dom.sheet, hidden: hold.hidden,
  };
}

export function NowPlayingStrip({ view }: { view: string }) {
  const marks = useCoreMarks();
  const reduced = useReducedMotionSetting();
  const { current, queue, episode } = usePlayer(true);
  const playing = current?.state === "playing" || current?.state === "loading";
  // When it was paused (the strip stays 10 minutes after a pause).
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  useEffect(() => { setPausedAt(current && !playing ? Date.now() : null); }, [!!current, playing]); // eslint-disable-line react-hooks/exhaustive-deps
  const [now, setNow] = useState(() => Date.now());
  // A song change lights it.
  const [changedAt, setChangedAt] = useState(0);
  const key = current ? current.key : "";
  useEffect(() => { if (key) setChangedAt(Date.now()); }, [key]);
  const pressedAt = usePlayerPulse((state) => state.at);
  const cover = useCover(marks && !!current);
  const shown = marks && stripShown({ loaded: !!current, playing, pausedAt, now, view, cover });
  const lit = stripLit(now, changedAt, pressedAt);
  // A slow clock for the dimming and the 10 minutes after a pause (the player itself re-renders while it plays).
  useEffect(() => {
    if (!current) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [!!current]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setNow(Date.now()); }, [pressedAt, changedAt]);
  // The room it takes, for the page frame (look/frame.css) and Home's Continue watching (home/continue.css).
  const was = useRef(false);
  useEffect(() => {
    if (was.current === shown) return;
    was.current = shown;
    document.documentElement.classList.toggle("core-strip-on", shown);
    if (shown) document.documentElement.style.setProperty("--core-np-strip-room", "6.75rem");
    else document.documentElement.style.removeProperty("--core-np-strip-room");
  }, [shown]);
  useEffect(() => () => {
    document.documentElement.classList.remove("core-strip-on");
    document.documentElement.style.removeProperty("--core-np-strip-room");
  }, []);
  if (!current) return null;
  const pct = current.duration > 0 ? Math.min(100, Math.max(0, (current.position / current.duration) * 100)) : 0;
  const line = stripLine({ notice: current.notice, loading: current.state === "loading", next: queue[0]?.title ?? null, episode },
    { ready: t("Getting it ready…"), upNext: t("Up next"), podcast: t("Podcast") });
  return <div className={`core-strip${shown ? " is-shown" : ""}${lit ? " is-lit" : ""}${reduced ? " is-still" : ""}`}
    aria-hidden={!shown || undefined} role="status" aria-label={t("Now playing")}>
    <span className="core-strip-line" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>
    <span className="core-strip-art" aria-hidden="true">{current.art ? <img src={current.art} alt="" draggable={false} /> : <b>{current.title.slice(0, 1)}</b>}</span>
    <span className="core-strip-copy">
      <span className="core-strip-title">{current.title}{current.artist && <span className="core-strip-artist"> · {current.artist}</span>}</span>
      {line && <span className="core-strip-sub">{line}</span>}
    </span>
    <span className="core-strip-glyph" aria-label={playing ? t("Playing") : t("Paused")}>
      {playing ? <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" /><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" /></svg>
        : <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z" fill="currentColor" /></svg>}
    </span>
  </div>;
}
