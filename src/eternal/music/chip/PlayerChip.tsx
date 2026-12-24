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
import { chipFolds, chipLit, chipShown, chipSubject, TELL_MS, type ChipCover } from "./chipRules";
import "./chip.css";

/** Screens drawn over everything that the chip stays out from under (read from the page: they belong to many owners). */
const MOTION = ".core-boot, .core-sleep, .core-saver, .core-warp";
/** The page's tab row in the top bar (Library's collections, Emulation's consoles): what the chip makes room for. */
const TAB_ROW = ".topbar .section-ribbon-outlet .filter-track";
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
  // A song change lights it (and, folded, shows its title for a moment).
  const [changedAt, setChangedAt] = useState(0);
  const key = current ? current.key : "";
  useEffect(() => { if (key) setChangedAt(Date.now()); }, [key]);
  const pressedAt = usePlayerPulse((state) => state.at);
  const cover = useCover(marks && !!current);
  const shown = marks && chipShown({ loaded: !!current, playing, pausedAt, now, view, cover });
  const lit = chipLit(now, changedAt, pressedAt);
  // A slow clock for the dimming, the title beside a folded chip and the 10 minutes after a pause.
  useEffect(() => {
    if (!current) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [!!current]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setNow(Date.now()); }, [pressedAt, changedAt]);

  // In the bar while shown, and a moment longer while it fades, then it gives its room back to the tab row.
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

  // Folding: measured against the page's tab row whenever the bar or the row may have changed size.
  const self = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLSpanElement>(null);
  const [folded, setFolded] = useState(false);
  const foldedRef = useRef(folded);
  foldedRef.current = folded;
  useLayoutEffect(() => {
    if (!present) { setFolded(false); return; }
    const measure = () => {
      const chip = self.current;
      const row = document.querySelector<HTMLElement>(TAB_ROW);
      if (!chip) return;
      const art = chip.querySelector<HTMLElement>(".core-chip-art");
      const foldedWidth = art ? art.offsetWidth + 14 : 46;
      const full = foldedWidth + (words.current?.scrollWidth ?? 0) + 24;
      const next = chipFolds({ need: row?.scrollWidth ?? 0, have: row?.clientWidth ?? 0, full, folded: foldedWidth, isFolded: foldedRef.current });
      if (next !== foldedRef.current) setFolded(next);
    };
    measure();
    const bar = document.querySelector<HTMLElement>(".topbar");
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    if (bar) resize?.observe(bar);
    // The tab row's content changes without its box resizing (another page's tabs): looked at once a second too.
    const timer = window.setInterval(measure, 1000);
    window.addEventListener("resize", measure);
    return () => { resize?.disconnect(); window.clearInterval(timer); window.removeEventListener("resize", measure); };
  }, [present, view, key]);
  const telling = folded && now - changedAt < TELL_MS;

  // One log line each time it shows: where it sat and whether it folded, so his log says it never covered a page.
  const logged = useRef(false);
  useEffect(() => {
    if (!entered) { logged.current = false; return; }
    if (logged.current) return;
    logged.current = true;
    const box = self.current?.getBoundingClientRect();
    if (box) api.log("info", `[core:music] chip: in the top bar at x=${Math.round(box.left)}..${Math.round(box.right)}, y=${Math.round(box.top)}..${Math.round(box.bottom)}, ${foldedRef.current ? "folded to its cover" : "full"} (${view})`);
  }, [entered]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!current || !present) return null;
  const at = current.duration > 0 ? Math.min(1, Math.max(0, current.position / current.duration)) : 0;
  const paused = !playing;
  const subject = chipSubject({ notice: current.notice, loading: current.state === "loading", paused, artist: current.artist, episode },
    { ready: t("Getting it ready…"), paused: t("Paused"), podcast: t("Podcast") });
  const classes = ["core-chip", entered && shown ? "is-shown" : "", lit ? "is-lit" : "", paused ? "is-paused" : "", folded ? "is-folded" : "",
    telling ? "is-telling" : "", reduced ? "is-still" : ""].filter(Boolean).join(" ");
  return <div ref={self} className={classes} role="status" aria-label={t("Now playing")} aria-hidden={!shown || undefined}
    style={{ "--core-chip-at": at } as CSSProperties}>
    <span className="core-chip-art" aria-hidden="true">
      {current.art ? <img src={current.art} alt="" draggable={false} /> : <b>{current.title.slice(0, 1)}</b>}
      <span className="core-chip-pause"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" /><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" /></svg></span>
    </span>
    <span className="core-chip-artline" aria-hidden="true"><i /></span>
    <span ref={words} className="core-chip-words">
      <span className="core-chip-title">{current.title}</span>{subject && <span className="core-chip-artist"> · {subject}</span>}
      <span className="core-chip-line" aria-hidden="true"><i /></span>
    </span>
  </div>;
}
