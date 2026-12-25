// Core 2.0.0 (owner's notes, 20 Dec): play the next episode by itself. Near the end of an episode (the last
// CARD_LEAD_SECONDS, or when the file ends) a small smoked-glass card names the next one and counts down; A plays it
// now, B keeps watching (the card stays away for this episode, and the player's own A still offers Next episode at the
// end). The countdown holds while the episode is paused. Both of Aster's players draw it (CinemaPlayer.tsx and
// MpvPlayback.tsx, one line each); StreamingTab decides which source plays (nextUp.ts).
// 2.4.0 (2.3.0 tour, "Autoplay playing a tiny bit too soon"): 2.3.0 counted 10 s down from 30 s before the end, so the
// last ~20 s were lost. The countdown now ends at the file's real end ("Plays when this one ends"), early only when the
// file marks its credits (`credits`, from mpv's chapters), 10 s after they begin; on the player's own clock
// (nextUpRules.ts), so a pause holds it.
import { useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { Glyph } from "../../components/Glyph";
import { useHints, type Hint } from "../../components/Hints";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { useReducedMotionSetting } from "../shell/marks";
import { COUNTDOWN_SECONDS, nextUpPlan } from "./nextUpRules";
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
  /** 3.3.0 (V3): an item this short is an add-on's error clip, not the episode: no card and no next episode at its end (the
   *  next way for this episode is tried instead, useNextEpisode.ts). */
  errorClip?: (duration: number) => boolean;
};

/** Above the player and its options panel. */
const cardPriority = Layer.page + 3;

export function NextEpisodeCard({ upNext, elapsed, duration, ended, playing, blocked, credits }: {
  upNext: UpNext | undefined; elapsed: number; duration: number; ended: boolean; playing: boolean; blocked?: boolean;
  /** 2.4.0: where the file's marked credits begin (seconds), when it marks them. */
  credits?: number;
}) {
  const [dismissed, setDismissed] = useState(false);
  const [starting, setStarting] = useState(false);
  const reduced = useReducedMotionSetting();
  const plan = nextUpPlan({ elapsed, duration, ended, credits });
  const clip = !!upNext?.errorClip?.(duration);
  const shown = !!upNext?.auto && !dismissed && plan.shown && !clip;
  const prepared = useRef(false);
  const upNextRef = useRef(upNext);
  upNextRef.current = upNext;

  useEffect(() => {
    if (!shown || prepared.current) return;
    prepared.current = true;
    upNextRef.current?.prepare();
  }, [shown]);
  const counting = shown && !starting && !blocked && (playing || ended);
  const start = (why: string) => {
    if (starting) return;
    setStarting(true);
    void api.log("info", `[core:stremio] next episode: ${why} at ${Math.round(elapsed)} of ${Math.round(duration)} s${credits !== undefined ? `, credits at ${Math.round(credits)} s` : ""}`);
    upNextRef.current?.play();
  };
  useEffect(() => { if (shown && plan.play && !starting && !blocked) start(plan.early && !ended ? "credits" : "end of file"); }, [shown, plan.play, starting, blocked]); // eslint-disable-line react-hooks/exhaustive-deps

  useInput((action, repeat) => {
    if (repeat) return "silent";
    if (action === "a") return start("A");
    if (action === "b" && !starting) { setDismissed(true); return; }
    return false;
  }, cardPriority, shown && !blocked);
  const hints: Hint[] = starting ? [] : [["a", "Play now"], ["b", "Keep watching"]];
  useHints(hints, cardPriority, shown && !blocked);

  if (!shown || !upNext) return null;
  const left = Math.ceil(plan.left);
  const line = starting ? t("Finding a way to watch it…") : !counting && !plan.play ? t("Waiting while paused")
    : plan.early || left <= COUNTDOWN_SECONDS ? t("Playing in {n} s", { n: left }) : t("Plays when this one ends");
  return <aside className={`core-next-episode${reduced ? " is-still" : ""}`} role="status" aria-live="polite">
    <span className="core-next-episode-label">{t("Next episode")}</span>
    <strong className="core-next-episode-title">{upNext.code ? <span>{upNext.code}</span> : null}{upNext.title}</strong>
    <span className="core-next-episode-line">{line}</span>
    <span className="core-next-episode-bar" aria-hidden="true"><span style={{ transform: `scaleX(${starting ? 1 : plan.fill})` }} /></span>
    {!starting && <span className="core-next-episode-actions">
      <span className="core-next-episode-action is-primary"><Glyph b="a" />{t("Play now")}</span>
      <span className="core-next-episode-action"><Glyph b="b" />{t("Keep watching")}</span>
    </span>}
  </aside>;
}
