// Core 3.1.0 (3.0.0 tour A2, board Tour30Strip): no longer a box. One slim line in the hint row at the page's left edge:
// cover, "title · artist", a thin progress line under the words; it takes almost no room, so pages get their foot back.
//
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
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { api } from "../../../api";
import { t } from "../../../i18n";
import { useMusic } from "../../../music";
import { useStore } from "../../../store";
import { usePipState } from "../../media/pip";
import { useCoreHold } from "../../shell/hold";
import { useCoreMarks, useReducedMotionSetting } from "../../shell/marks";
import { usePlayer } from "../player";
import { usePlayerPulse } from "../playerEngine";
import { STRIP_ROOM, STRIP_TOP, stripLit, stripShown, stripSubject, type StripCover } from "./stripRules";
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
  const { current, episode } = usePlayer(true);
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
  // The room it takes (3.1.0, A2): almost none. The frame gets 1rem; what sits at the bottom left (Home's shelf, the
  // Store's focus line, Media's info line, Continue watching) rises to the top of the line. Logged once each time it
  // shows, with where it sat, so his log says whether it ever covered anything.
  const was = useRef(false);
  const self = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (was.current === shown) return;
    was.current = shown;
    const root = document.documentElement;
    root.classList.toggle("core-strip-on", shown);
    if (shown) {
      root.style.setProperty("--core-np-strip-room", STRIP_ROOM);
      root.style.setProperty("--core-np-strip-top", STRIP_TOP);
      const box = self.current?.getBoundingClientRect();
      if (box) api.log("info", `[core:music] strip: a line at x=${Math.round(box.left)}..${Math.round(box.right)}, ${Math.round(window.innerHeight - box.bottom)} px up, ${Math.round(box.height)} px tall (${view})`);
    } else {
      root.style.removeProperty("--core-np-strip-room");
      root.style.removeProperty("--core-np-strip-top");
    }
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => {
    const root = document.documentElement;
    root.classList.remove("core-strip-on");
    root.style.removeProperty("--core-np-strip-room");
    root.style.removeProperty("--core-np-strip-top");
  }, []);
  if (!current) return null;
  const at = current.duration > 0 ? Math.min(1, Math.max(0, current.position / current.duration)) : 0;
  const paused = !playing;
  const subject = stripSubject({ notice: current.notice, loading: current.state === "loading", paused, artist: current.artist, episode },
    { ready: t("Getting it ready…"), paused: t("Paused"), podcast: t("Podcast") });
  return <div ref={self} className={`core-strip${shown ? " is-shown" : ""}${lit ? " is-lit" : ""}${paused ? " is-paused" : ""}${reduced ? " is-still" : ""}`}
    aria-hidden={!shown || undefined} role="status" aria-label={t("Now playing")} style={{ "--core-strip-at": at } as CSSProperties}>
    <span className="core-strip-art" aria-hidden="true">
      {current.art ? <img src={current.art} alt="" draggable={false} /> : <b>{current.title.slice(0, 1)}</b>}
      <span className="core-strip-pause"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" /><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" /></svg></span>
    </span>
    <span className="core-strip-words">
      <span className="core-strip-title">{current.title}</span>{subject && <span className="core-strip-artist"> · {subject}</span>}
    </span>
    <span className="core-strip-line" aria-hidden="true"><i /></span>
  </div>;
}
