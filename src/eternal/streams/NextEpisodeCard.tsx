// Core 2.0.0 (owner's notes, 20 Dec): play the next episode by itself. Near the end of an episode (the last
// CARD_LEAD_SECONDS, or when the file ends) a small smoked-glass card names the next one and counts down; A plays it
// now, B keeps watching (the card stays away for this episode, and the player's own A still offers Next episode at the
// end). The countdown holds while the episode is paused. Both of Aster's players draw it (CinemaPlayer.tsx and
// MpvPlayback.tsx, one line each); StreamingTab decides which source plays (nextUp.ts).
import { useEffect, useRef, useState } from "react";
import { Glyph } from "../../components/Glyph";
import { useHints, type Hint } from "../../components/Hints";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { useReducedMotionSetting } from "../shell/marks";
import { CARD_LEAD_SECONDS, COUNTDOWN_SECONDS } from "./nextUp";
import "./next-episode.css";

export type UpNext = {
  /** The next episode's own title, and "S2 · E5". */
  title: string;
  code: string;
  /** Settings › Stremio › Play next episode automatically. Off: no card; the player's A at the end still plays it. */
  auto: boolean;
  /** Called once when the card shows: the next episode's sources are looked up ahead. */
  prepare: () => void;
  play: () => void;
};

/** Above the player and its options panel. */
const cardPriority = Layer.page + 3;

export function NextEpisodeCard({ upNext, elapsed, duration, ended, playing, blocked }: {
  upNext: UpNext | undefined; elapsed: number; duration: number; ended: boolean; playing: boolean; blocked?: boolean;
}) {
  const [dismissed, setDismissed] = useState(false);
  const [starting, setStarting] = useState(false);
  const [left, setLeft] = useState(COUNTDOWN_SECONDS);
  const reduced = useReducedMotionSetting();
  const near = duration > CARD_LEAD_SECONDS * 4 && elapsed >= duration - CARD_LEAD_SECONDS;
  const shown = !!upNext?.auto && !dismissed && (ended || near);
  const prepared = useRef(false);
  const upNextRef = useRef(upNext);
  upNextRef.current = upNext;

  // Seeking back out of the last stretch puts the card away and starts its count again next time.
  useEffect(() => { if (!shown && !starting) setLeft(COUNTDOWN_SECONDS); }, [shown, starting]);
  useEffect(() => {
    if (!shown || prepared.current) return;
    prepared.current = true;
    upNextRef.current?.prepare();
  }, [shown]);
  const counting = shown && !starting && !blocked && (playing || ended);
  useEffect(() => {
    if (!counting) return;
    const timer = window.setInterval(() => setLeft((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [counting]);
  const start = () => {
    if (starting) return;
    setStarting(true);
    upNextRef.current?.play();
  };
  useEffect(() => { if (shown && left === 0 && !starting) start(); }, [shown, left, starting]); // eslint-disable-line react-hooks/exhaustive-deps

  useInput((action, repeat) => {
    if (repeat) return "silent";
    if (action === "a") return start();
    if (action === "b" && !starting) { setDismissed(true); return; }
    return false;
  }, cardPriority, shown && !blocked);
  const hints: Hint[] = starting ? [] : [["a", "Play now"], ["b", "Keep watching"]];
  useHints(hints, cardPriority, shown && !blocked);

  if (!shown || !upNext) return null;
  const progress = (COUNTDOWN_SECONDS - left) / COUNTDOWN_SECONDS;
  return <aside className={`core-next-episode${reduced ? " is-still" : ""}`} role="status" aria-live="polite">
    <span className="core-next-episode-label">{t("Next episode")}</span>
    <strong className="core-next-episode-title">{upNext.code ? <span>{upNext.code}</span> : null}{upNext.title}</strong>
    <span className="core-next-episode-line">{starting ? t("Finding a way to watch it…")
      : counting || left === 0 ? t("Playing in {n} s", { n: left }) : t("Waiting while paused")}</span>
    <span className="core-next-episode-bar" aria-hidden="true"><span style={{ transform: `scaleX(${starting ? 1 : progress})` }} /></span>
    {!starting && <span className="core-next-episode-actions">
      <span className="core-next-episode-action is-primary"><Glyph b="a" />{t("Play now")}</span>
      <span className="core-next-episode-action"><Glyph b="b" />{t("Keep watching")}</span>
    </span>}
  </aside>;
}
