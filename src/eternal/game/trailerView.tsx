// Core 3.2.0 (3.1.0 tour G1, board Tour31Trailer): leave a game page alone for about 8 seconds and it becomes its trailer,
// like a console's own store. The trailer already plays muted behind the page (components/Background.tsx); after 8 s with
// no input the page fades out over 0.8 s, the shade over the trailer lifts, and only a small logo and "Press any button"
// stay at the bottom left with a thin line for how far the trailer has run. The top bar, the hints and the music chip
// step aside. The first press (any button, a stick, Jarvis) only brings the page back, in 0.3 s, with focus where it was:
// that press does nothing else, so A never starts the game by surprise. Sound: silent while music plays (Aster's rule,
// the same lease the page's own trailer player uses); otherwise the trailer's own sound fades in. A YouTube trailer
// (emulated games) stays silent: Core can't reach its sound. The 60 s screensaver keeps its own rules.
//
// Mounted by one line in views/Details.tsx. Not on a running or suspended game's page, never over Options, a sheet or a
// picker, never while typing, and never in Aster mode. Logs `[core:game] trailer view on/off` (the game's name and why).
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { api } from "../../api";
import { Img } from "../../components/Img";
import { t } from "../../i18n";
import { idleFor, Layer, textEntryActive, topPriority, useInput } from "../../input";
import { gamesRunning, useStore } from "../../store";
import type { Game } from "../../types";
import { useCoreMarks, useReducedMotionSetting } from "../shell/marks";
import { useTrailerView } from "./trailerViewState";
import { pictureMoving, pictureStuck, samplePicture, TRAILER_BACK_MS, TRAILER_SWALLOW_MS, trailerViewEnds, trailerViewReady, type PictureSample, type TrailerBlock } from "./trailerViewRules";
import { followTrailerSound, otherSoundNow } from "./trailerSoundFollow"; // 3.5.0 (tour 8)
import { usePipState } from "../media/pip";
import "./trailer-view.css";

/** The trailer behind the page, on screen: Background.tsx's own video, or its YouTube backdrop (marked playing only once
 *  YouTube says it plays and its time is past 1.6 s, CinemaExtras.tsx). */
const YOUTUBE = ".bg .cinema-hero-trailer[data-playing]";
const VIDEO = ".bg .bg-trailer-layer.is-shown video";
/** Core 3.3.0 (G1): the class on <html> while the view is on. 3.2.0 used `core-trailer-view`, the overlay's own class, whose
 *  rule (position: fixed, opacity 0) then applied to the whole page: that was the black screen. */
const ROOT_ON = "core-trailer-viewing";
/** On <html> while a shown native trailer is stuck (black or frozen): the trailer layer steps aside for the game's art. */
const ROOT_STILL = "core-trailer-still";
/** Screens over the page that belong to other owners (Options sheets, pickers, the visualiser). */
const OVER = ".core-sheet-layer, .np-stage, .cc-fullscreen.is-open, .aster-inline-keyboard";

/** Which trailer moves behind the page right now, if any. `sample` is the last look at the native video. */
function movingTrailer(sample: PictureSample | null, at: number): "" | "its own video" | "YouTube" {
  if (typeof document === "undefined") return "";
  if (document.querySelector(VIDEO)) return pictureMoving(sample, at) ? "its own video" : "";
  return document.querySelector(YOUTUBE) ? "YouTube" : "";
}

export function CoreTrailerView({ game, allowed }: { game: Game | null | undefined; allowed: boolean }) {
  const marks = useCoreMarks();
  const reduced = useReducedMotionSetting();
  const trailersOff = useStore((s) => s.settings?.aster?.showDetailsTrailer === false);
  const busy = useStore((s) => s.overlay !== null || s.gameMenu !== null || s.launching !== null || s.watching || s.youtubeSiteOpen || s.setupStep !== null);
  const playing = useStore((s) => !!game && (gamesRunning(s).some((entry) => entry.id === game.id)));
  const [on, setOn] = useState(false);
  const [at, setAt] = useState(0);
  const onRef = useRef(on);
  onRef.current = on;
  const live = marks && allowed && !!game;
  const why = useRef("");
  const picture = useRef<PictureSample | null>(null);
  const source = useRef("");

  // Looked at twice a second while the page is up: 8 s idle with the trailer on screen fades it; any input, the trailer
  // ending or something opening over the page brings it back.
  useEffect(() => {
    if (!live) { if (onRef.current) { why.current = "the page closed or something opened over it"; setOn(false); } return; }
    const look = () => {
      const now = performance.now();
      const video = document.querySelector<HTMLVideoElement>(VIDEO);
      picture.current = samplePicture(picture.current, video, now);
      const stuck = !!video && pictureStuck(picture.current, now);
      document.documentElement.classList.toggle(ROOT_STILL, stuck);
      const moving = movingTrailer(picture.current, now);
      const block: TrailerBlock = {
        // The trailer view's own layer ranks above the page while it shows, so the layer count is read only before it.
        covered: busy || (!onRef.current && topPriority() > Layer.page) || !!document.querySelector(OVER),
        playing, typing: textEntryActive(), ambient: !!document.querySelector(".app.is-ambient"), trailersOff,
      };
      const input = { idleMs: idleFor(), trailerShown: !!moving, block };
      if (!onRef.current && trailerViewReady(input)) { why.current = ""; source.current = moving; setOn(true); return; }
      if (onRef.current && trailerViewEnds(input)) {
        why.current = input.idleMs < 400 ? "a press" : !input.trailerShown ? (stuck ? "the trailer stopped for 1.5 s" : "the trailer ended") : "something came over the page";
        setOn(false);
      }
      if (onRef.current && video && video.duration > 0) setAt(Math.min(1, video.currentTime / video.duration));
    };
    look();
    const timer = window.setInterval(look, 500);
    return () => { window.clearInterval(timer); picture.current = null; document.documentElement.classList.remove(ROOT_STILL); };
  }, [live, busy, playing, trailersOff]);

  // The state everything else reads (the chip, the hints), the root class the CSS keys on, and the log.
  const name = game?.name ?? "";
  useEffect(() => {
    const root = document.documentElement;
    useTrailerView.setState({ on });
    root.classList.toggle(ROOT_ON, on);
    if (on) { root.classList.remove("core-trailer-back"); void api.log("info", `[core:game] trailer view on (${name}, after 8 s idle, on ${source.current || "a trailer"})`); return; }
    if (!why.current) return;
    void api.log("info", `[core:game] trailer view off (${name}, ${why.current})`);
    // The page, bar and hints come back in 0.3 s; after that each keeps its own transitions again.
    root.classList.add("core-trailer-back");
    const timer = window.setTimeout(() => root.classList.remove("core-trailer-back"), TRAILER_BACK_MS + 100);
    return () => window.clearTimeout(timer);
  }, [on]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => {
    useTrailerView.setState({ on: false });
    document.documentElement.classList.remove(ROOT_ON, ROOT_STILL, "core-trailer-back");
  }, []);

  // The first press only brings the page back: every button is taken while the trailer shows, and that button's release
  // and repeats a moment after, so nothing reaches the page.
  const [catching, setCatching] = useState(false);
  useEffect(() => { if (on) setCatching(true); }, [on]);
  const woke = useRef<{ action: string; until: number } | null>(null);
  useEffect(() => {
    if (!catching || on) return;
    const timer = window.setTimeout(() => setCatching(false), TRAILER_SWALLOW_MS);
    return () => window.clearTimeout(timer);
  }, [catching, on]);
  useInput((action, _repeat, phase) => {
    if (onRef.current) {
      woke.current = { action, until: performance.now() + TRAILER_SWALLOW_MS };
      why.current = "a press";
      setOn(false);
      return "silent";
    }
    const held = woke.current;
    if (held && held.action === action && performance.now() < held.until) {
      if (phase === "release") { woke.current = null; setCatching(false); }
      return "silent";
    }
    setCatching(false);
    return false;
  }, Layer.modal, live && (on || catching));

  // Sound: the trailer's own, faded in, only while no music plays; silent again the moment it ends or music starts.
  // 3.4.0 (tour 21): never over other sound either (a film in picture in picture, Stremio, another video or song playing in
  // Core), looked at twice a second; and a trailer with no sound track is noted, so this game's page picks one with sound.
  // 3.5.0 (his 3.4.0 tour 8): the trailer now carries its sound (trailer.ts); the game's own theme music no longer counts as
  // other sound, and when other sound stops the trailer's own comes in (trailerSoundFollow.ts).
  const pip = usePipState();
  const pipRef = useRef(pip.active);
  pipRef.current = pip.active;
  useEffect(() => {
    if (!on) return;
    const video = document.querySelector<HTMLVideoElement>(VIDEO);
    if (!video) return;
    return followTrailerSound(video, { others: () => otherSoundNow(video, () => pipRef.current), fadeMs: 1000, where: "trailer view", noteSilent: true });
  }, [on]);

  if (!live || !game) return null;
  const logo = game.art.logo ?? [];
  return createPortal(<div className={`core-trailer-view${on ? " is-on" : ""}${reduced ? " is-still" : ""}`} aria-hidden={!on || undefined}
    style={{ "--core-trailer-at": at } as CSSProperties}>
    <div className="core-trailer-view-mark">
      {logo.length ? <Img className="core-trailer-view-logo" srcs={logo} trim fallback={<span className="core-trailer-view-name">{game.name}</span>} />
        : <span className="core-trailer-view-name">{game.name}</span>}
      <span className="core-trailer-view-press">{t("Press any button")}</span>
    </div>
    <span className="core-trailer-view-line" aria-hidden="true"><i /></span>
  </div>, document.body);
}
