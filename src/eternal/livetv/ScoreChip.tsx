// Core 3.4.0 (boards M34Score, M34Wait, M34Motion "Somebody scores"): his teams' score across the top, on every page, beside the
// music: both teams, the points and the time left, in the clock's own type, no box, one steady size. The music doesn't move: the
// score sits to its left (one hook in TopBar.tsx, before the music chip), or takes its place when nothing plays. It waits for
// the picture (scores.ts), so it never gives away the next basket. Two or more games take turns, the one that just scored
// first; a final stays 15 minutes. Never a focus stop (R3, then A opens the game: ScoreGames.tsx). It hides wherever the music
// chip hides (a game, full-screen video, Warp, the Control Center, Activities' drop), with Score at the top off, with no score
// key, and in Aster mode.
import { useEffect, useState } from "react";
import { timeText } from "../../clock";
import { t } from "../../i18n";
import { useStore } from "../../store";
import { useCoreHold } from "../shell/hold";
import { useCoreMarks } from "../shell/marks";
import { useDropState } from "../shell/NoticeDrop";
import { usePipState } from "../media/pip";
import { useEternal } from "../settings";
import { shownScores, useScores } from "./scores";
import { stateText, TURN_MS, type Snapshot } from "./scoreRules";
import "./score.css";

/** A team's colour disc: a steady colour from its letters (no logos, no brand marks). */
function hue(abbr: string) { let sum = 0; for (const ch of abbr) sum = (sum * 31 + ch.charCodeAt(0)) % 360; return sum; }

export function TeamDisc({ abbr }: { abbr: string }) {
  return <span className="core-score-disc" style={{ background: `hsl(${hue(abbr)} 55% 34%)` }} aria-hidden="true"><b>{abbr.slice(0, 3)}</b></span>;
}

/** Both sides and the time, as the top and Activities draw them (away first, as "Pistons at Timberwolves"). */
export function ScoreLine({ snapshot, rolling }: { snapshot: Snapshot; rolling?: boolean }) {
  const timeFormat = useStore((state) => state.settings?.aster?.timeFormat);
  const game = snapshot.game;
  const clock = (seconds: number) => timeText(new Date(seconds * 1000), timeFormat);
  const before = game.state === "scheduled";
  const away = game.away.score ?? 0, home = game.home.score ?? 0;
  return <span className="core-score-line">
    <TeamDisc abbr={game.away.abbr} />
    {before ? <span className="core-score-at">{t("at")}</span>
      : <b key={`a${away}`} className={`core-score-points${away < home ? " is-behind" : ""}${rolling ? " is-rolling" : ""}`}>{away}</b>}
    <TeamDisc abbr={game.home.abbr} />
    {!before && <b key={`h${home}`} className={`core-score-points${home < away ? " is-behind" : ""}${rolling ? " is-rolling" : ""}`}>{home}</b>}
    <span className="core-score-time">{t(stateText(game, clock))}</span>
  </span>;
}

export function ScoreChip() {
  const marks = useCoreMarks();
  const atTop = useEternal("scoreAtTop");
  useEternal("scoreHidden"); useEternal("scoreDelay"); useEternal("scoreTeams");
  const history = useScores((state) => state.history);
  const hold = useCoreHold();
  const overlay = useStore((state) => state.overlay);
  const launching = useStore((state) => !!state.launching);
  const drop = useDropState((state) => state.activitiesOpen);
  const pip = usePipState();
  const [now, setNow] = useState(() => Date.now());
  // The held-back score moves on by itself as time passes, so the chip looks again every second while there's something.
  const any = Object.keys(history).length > 0;
  useEffect(() => {
    if (!any) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [any]);
  const shown = marks && atTop ? shownScores(now) : [];
  const covered = !!hold.game || hold.video || hold.hidden || overlay === "menu" || launching || drop || ("big" in pip && !!pip.big);
  const turn = shown.length > 1 ? Math.floor(now / TURN_MS) % shown.length : 0;
  const current = shown[turn];
  if (!current || covered) return null;
  return <div className="core-score-chip" role="status" aria-label={t("Score")} data-many={shown.length > 1 || undefined}>
    <span key={current.game.id} className="core-score-turn"><ScoreLine snapshot={current} rolling /></span>
    {shown.length > 1 && <span className="core-score-dots" aria-hidden="true">{shown.map((entry, index) =>
      <i key={entry.game.id} data-on={index === turn || undefined} />)}</span>}
  </div>;
}
