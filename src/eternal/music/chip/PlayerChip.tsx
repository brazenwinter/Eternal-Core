// Core 3.2.0 (3.1.0 tour P1, board Tour31Player): the music player lives in the top bar, left of the clock, on every page
// that has the bar. His words on the tour: the line was "on top of content ... maximize content on each page while still
// being able to show player everywhere". 3.1.0's slim line sat at the page's foot and only four spots were lifted for it by
// hand, so Holiday picks, a game's trailers and Stremio's episodes ended under it. Now no page reserves anything.
//
// The chip: a 32 px cover, "title · artist" and a thin progress line under the words, in a quiet glass pill (46 px tall at
// 1080p). Paused: a pause mark on the cover, dimmer words and line. Lit for 4 s after a change or a press, then dimmed.
// On a crowded bar (Emulation's consoles) it folds to its cover and line; a new song then shows its title beside the cover
// for 4 s. It never pushes the tabs or the clock: the tab row shrinks and fades as it always has, and the chip folds as soon
// as that row runs out of room.
//
// It is never a focus stop; the music is reached through the Control Center's Player widget, the play/pause shortcut and the
// Music page (which keeps its own card and shows no chip). It hides in a game, full-screen video, picture in picture's big
// view, Warp, boot, sleep, the screensaver, the Control Center, the visualiser, while Activities' drop hangs from the clock,
// while a game page shows only its trailer (G1), and whenever a page with its own player asks (chipAway.ts). Aster mode
// shows none.
//
// Core 3.3.0 (his 3.2.0 tour P2, "doesn't look even"; his call 25 Dec: "With the addition of the second screen let's keep the
// music player indicator at the top"; board Tour32TopMusic, signed off "Lock in both"): one steady 380 px at 1080p on every
// page, 36 px from the clock, no box. The cover, then the title and the artist in the clock's own type, and a 4 px line
// 6 px under the words at the same height as the clock's download line (white for music, the accent for downloads). A
// long title scrolls through once as the song starts, then rests at its start and fades at the edge. It never folds: a
// long tab row slides under the row's own soft edge. While picture in picture plays an episode Core opened, it shows and
// follows that episode (M3, music/pipFollow.ts through usePlayer).
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { api } from "../../../api";
import { t } from "../../../i18n";
import { useMusic } from "../../../music";
import { useStore } from "../../../store";
import { usePipState } from "../../media/pip";
import { useCoreHold } from "../../shell/hold";
import { useCoreMarks, useReducedMotionSetting } from "../../shell/marks";
import { useDropState } from "../../shell/NoticeDrop";
import { useTrailerView } from "../../game/trailerViewState";
import { usePlayer } from "../player";
import { usePlayerPulse } from "../playerEngine";
import { usePlayerChipAway } from "./chipAway";
import { CHIP_SCROLL_REST_MS, chipLit, chipScroll, chipShown, chipSubject, type ChipCover } from "./chipRules";
import "./chip.css";

/** Screens drawn over everything that the chip stays out from under (read from the page: they belong to many owners). */
const MOTION = ".core-boot, .core-sleep, .core-saver, .core-warp";
/** How long the chip takes to leave (the CSS's --core-dur-3) before it gives its room back. */
const LEAVE_MS = 320;

function readDom() {
  if (typeof document === "undefined") return { motion: false, mpv: false };
  return { motion: !!document.querySelector(MOTION), mpv: document.documentElement.classList.contains("aster-mpv-active") };
}

/** What covers the top bar now: the stores, and the page itself looked at twice a second while it matters. */
function useCover(watch: boolean): ChipCover {
  const hold = useCoreHold();
  const controlCenter = useStore((state) => state.overlay === "menu");
  const launching = useStore((state) => !!state.launching);
  const youtube = useStore((state) => state.youtubeSiteOpen && !state.youtubeSiteBackground);
  const stage = useMusic((state) => state.fullscreen);
  const pip = usePipState();
  const drop = useDropState((state) => state.activitiesOpen);
  const trailer = useTrailerView((state) => state.on);
  const away = usePlayerChipAway((state) => state.holders.length > 0);
  const [dom, setDom] = useState(readDom);
  useEffect(() => {
    if (!watch) return;
    const look = () => setDom((last) => { const now = readDom(); return now.motion === last.motion && now.mpv === last.mpv ? last : now; });
    look();
    const timer = window.setInterval(look, 500);
    return () => window.clearInterval(timer);
  }, [watch]);
  return {
    game: !!hold.game, video: hold.video || youtube || dom.mpv, pipBig: "big" in pip && !!pip.big, motion: launching || dom.motion,
    controlCenter, sheet: stage, drop, trailer, away, hidden: hold.hidden,
  };
}

export function PlayerChip() {
  const marks = useCoreMarks();
  const reduced = useReducedMotionSetting();
  const view = useStore((state) => state.view);
  const { current, episode } = usePlayer(true);
  const playing = current?.state === "playing" || current?.state === "loading";
  // When it was paused (the chip stays 10 minutes after a pause).
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  useEffect(() => { setPausedAt(current && !playing ? Date.now() : null); }, [!!current, playing]); // eslint-disable-line react-hooks/exhaustive-deps
  const [now, setNow] = useState(() => Date.now());
  // A song change lights it.
  const [changedAt, setChangedAt] = useState(0);
  const key = current ? current.key : "";
  useEffect(() => { if (key) setChangedAt(Date.now()); }, [key]);
  const pressedAt = usePlayerPulse((state) => state.at);
  const cover = useCover(marks && !!current);
  const shown = marks && chipShown({ loaded: !!current, playing, pausedAt, now, view, cover });
  const lit = chipLit(now, changedAt, pressedAt);
  // A slow clock for the 10 minutes after a pause.
  useEffect(() => {
    if (!current) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [!!current]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setNow(Date.now()); }, [pressedAt, changedAt]);

  // In the bar while shown, and a moment longer while it fades.
  const [present, setPresent] = useState(shown);
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    if (shown) { setPresent(true); return; }
    setEntered(false);
    const timer = window.setTimeout(() => setPresent(false), reduced ? 0 : LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [shown, reduced]);
  // Mounted first at rest (opacity 0), then shown on the next frame, so it fades in rather than popping.
  useEffect(() => {
    if (!present || !shown) return;
    const frame = window.requestAnimationFrame(() => setEntered(true));
    return () => window.cancelAnimationFrame(frame);
  }, [present, shown]);

  const self = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLSpanElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  const paused = !playing;
  const subject = current ? chipSubject({ notice: current.notice, loading: current.state === "loading", paused, artist: current.artist, episode },
    { ready: t("Getting it ready…"), paused: t("Paused"), podcast: t("Podcast") }) : null;

  // The line sits exactly at the clock's download line: its top read from the clock (the clock's box can be 1.1em tall
  // with the weather mark), again whenever the bar changes size.
  useLayoutEffect(() => {
    if (!present) return;
    const place = () => {
      const chip = self.current;
      const clock = document.querySelector<HTMLElement>(".topbar .topbar-clock");
      if (!chip || !clock) return;
      const below = clock.getBoundingClientRect().bottom - chip.getBoundingClientRect().top;
      if (Number.isFinite(below) && below > 0) chip.style.setProperty("--core-chip-line-top", `${below}px`);
    };
    place();
    const bar = document.querySelector<HTMLElement>(".topbar");
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(place) : null;
    if (bar) resize?.observe(bar);
    window.addEventListener("resize", place);
    return () => { resize?.disconnect(); window.removeEventListener("resize", place); };
  }, [present]);

  // A long title: the edge fades; when the song starts it scrolls through once (the compositor moves it), then rests.
  const [long, setLong] = useState(false);
  const [scrolling, setScrolling] = useState(false);
  useLayoutEffect(() => {
    if (!entered) return;
    const outer = box.current;
    const inner = text.current;
    if (!outer || !inner) return;
    const overflow = inner.scrollWidth - outer.clientWidth;
    setLong(overflow > 4);
    const plan = reduced ? null : chipScroll(overflow);
    if (!plan || typeof inner.animate !== "function") return;
    const hold = CHIP_SCROLL_REST_MS / plan.ms;
    const travel = (1 - hold * 2) / 2;
    setScrolling(true);
    const run = inner.animate([
      { transform: "translateX(0)", offset: 0 },
      { transform: "translateX(0)", offset: hold, easing: "ease-in-out" },
      { transform: `translateX(${-plan.distance}px)`, offset: hold + travel },
      { transform: `translateX(${-plan.distance}px)`, offset: hold * 2 + travel, easing: "ease-in-out" },
      { transform: "translateX(0)", offset: 1 },
    ], { duration: plan.ms, fill: "none" });
    run.onfinish = () => setScrolling(false);
    return () => { run.cancel(); setScrolling(false); };
  }, [entered, key, subject, reduced]);

  // One log line each time it shows: where it sat and its width, so his log says it's the same everywhere.
  const logged = useRef(false);
  useEffect(() => {
    if (!entered) { logged.current = false; return; }
    if (logged.current) return;
    logged.current = true;
    const rect = self.current?.getBoundingClientRect();
    if (rect) api.log("info", `[core:music] chip: in the top bar at x=${Math.round(rect.left)}..${Math.round(rect.right)}, y=${Math.round(rect.top)}..${Math.round(rect.bottom)}, `
      + `${Math.round(rect.width)} px wide${episode ? ", an episode" : ""} (${view})`);
  }, [entered]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!current || !present) return null;
  const at = current.duration > 0 ? Math.min(1, Math.max(0, current.position / current.duration)) : 0;
  const classes = ["core-chip", entered && shown ? "is-shown" : "", lit ? "is-lit" : "", paused ? "is-paused" : "", long ? "is-long" : "",
    scrolling ? "is-scrolling" : "", reduced ? "is-still" : ""].filter(Boolean).join(" ");
  return <div ref={self} className={classes} role="status" aria-label={t("Now playing")} aria-hidden={!shown || undefined}
    style={{ "--core-chip-at": at } as CSSProperties}>
    <span className="core-chip-art" aria-hidden="true">
      {current.art ? <img src={current.art} alt="" draggable={false} /> : <b>{current.title.slice(0, 1)}</b>}
      <span className="core-chip-pause"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" /><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" /></svg></span>
    </span>
    <span ref={box} className="core-chip-words">
      <span ref={text} className="core-chip-text"><span className="core-chip-title">{current.title}</span>{subject && <span className="core-chip-artist"> · {subject}</span>}</span>
    </span>
    <span className="core-chip-line" aria-hidden="true"><i /></span>
  </div>;
}
