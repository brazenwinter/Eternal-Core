// Core 3.4.0 (board M34Score, "R3, then A: straight to the game"): Activities opens with his games on top. A plays the best
// working channel (Live TV finds it, liveSession.ts); X opens Options (Watch, Hide this score for a game he'll see later). Down goes
// on to the rest of Activities. One hook in the Activities drop (shell/CoreActivities.tsx).
import { useEffect, useState } from "react";
import { useHints } from "../../components/Hints";
import { t } from "../../i18n";
import { useInput } from "../../input";
import { meaningOf } from "../controls/map";
import { eternalSettings, setEternal, useEternal } from "../settings";
import { openLiveGame } from "./liveRequest";
import { bestChannel } from "./gamePicks";
import { shownScores, teamsIn, useScores } from "./scores";
import { NBA_SCORES } from "./scoreRules";
import { ScoreLine } from "./ScoreChip";
import { OptionsSheet, SHEET_ICONS } from "../ui/OptionsSheet";
import { reportDropAbove, useDropTop } from "../activities/dropTop";
import "./score.css";

export function ScoreGames({ active, priority, onLeave }: { active: boolean; priority: number; onLeave: () => void }) {
  useScores((state) => state.history);
  useEternal("scoreHidden");
  const games = shownScores();
  const [focus, setFocus] = useState(0);
  // Each time Activities opens, his games have the focus first.
  useEffect(() => { if (active) setFocus(0); }, [active]);
  const [sheet, setSheet] = useState<string | null>(null);
  useEffect(() => { if (!active) setSheet(null); }, [active]);
  const inside = active && focus >= 0 && games.length > 0 && !sheet;
  // 3.4.0 (join, pages slice's dropTop.ts): the list below hands Up at its first row back here, to the last game.
  useEffect(() => { reportDropAbove(games.length, inside); }, [games.length, inside]);
  const up = useDropTop((state) => state.up);
  useEffect(() => { if (up && games.length) setFocus(games.length - 1); }, [up]); // eslint-disable-line react-hooks/exhaustive-deps
  useInput((action, repeat) => {
    if (repeat) return "silent";
    const meaning = meaningOf(action, "tap", "item");
    if (action === "up") { if (focus === 0) return "edge"; setFocus(focus - 1); return; }
    if (action === "down") { if (focus < games.length - 1) setFocus(focus + 1); else setFocus(-1); return; }
    const game = games[focus]?.game;
    if (!game) return false;
    if (meaning === "select") { onLeave(); openLiveGame(teamsIn(game)); return; }
    if (meaning === "options") { setSheet(game.id); return; }
    return false;
  }, priority, inside);
  useHints([["a", t("Watch")], ["x", t("Options")]], priority, inside);
  const picked = games.find((entry) => entry.game.id === sheet)?.game;
  if (!games.length) return null;
  const nba = NBA_SCORES && games.some((entry) => entry.game.league === "nba");
  return <div className="core-score-games" role="list" aria-label={t("Tonight’s games")}>
    <header><span>{t("Tonight’s games")}</span>{nba && <small>{t("NBA statistics: NBA.com")}</small>}</header>
    {games.map((entry, index) => {
      const channel = bestChannel(teamsIn(entry.game));
      return <div key={entry.game.id} role="listitem" className={`core-score-game${inside && index === focus ? " is-focused" : ""}`}>
        <ScoreLine snapshot={entry} />
        {channel && <small>{t("Plays on {name}", { name: channel.name })}</small>}
      </div>;
    })}
    <OptionsSheet open={active && !!picked} title={picked ? t("{away} at {home}", { away: picked.away.name, home: picked.home.name }) : undefined} priority={priority + 1}
      onClose={() => setSheet(null)} sections={[{ rows: picked ? [
        { id: "watch", label: t("Watch"), icon: SHEET_ICONS.play, run: () => { onLeave(); openLiveGame(teamsIn(picked)); } },
        { id: "hide", label: t("Hide this score"), sub: t("For a game you’ll see later. Show hidden scores, in Live TV settings, brings it back."),
          run: () => { void setEternal({ scoreHidden: [...eternalSettings().scoreHidden, picked.id] }); } },
      ] : [] }]} />
  </div>;
}
