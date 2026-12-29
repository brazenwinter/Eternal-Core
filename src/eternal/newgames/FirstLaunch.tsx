// Core 3.4.0 (drawing 3, board M33First; motion "The first time you play it", M33Motion): a game new to Core gets its own
// opening moment, once, while it loads. Warp's launch screen carries it (motion/warp.tsx, one line), so it fills the wait the
// game already has and never makes him wait longer: when the game is ready first, the game wins and the stars fly into it.
// 1. The stars gather, in the game's own colour. 2. "For the first time", the name, then Day one and the date when it came
// out today, the hours most players take (HowLongToBeat, cached only) and the achievements still to find. 3. The hand-off.
// New to Core, not only new games: one he has played before (play time or a last-played date) never gets it.
import { useEffect, useState, type CSSProperties } from "react";
import { api } from "../../api";
import { t } from "../../i18n";
import { useStore } from "../../store";
import type { Game } from "../../types";
import { hltbCached } from "../hltb";
import { useComing } from "./data";
import { changeNewGames, useNewGames } from "./follows";
import { countdownTarget, dayOneLine, firstLaunchDue } from "./rules";
import "./newgames.css";

type Moment = { name: string; dayOne: string | null; hours: number | null; toFind: number | null };

function momentFor(game: Game, now: number): Moment {
  const coming = useComing.getState().games.find((entry) => entry.id === game.id || (!!entry.appid && entry.appid === game.steamAppId));
  const releaseAt = coming ? countdownTarget(coming.release) : null;
  const dayOne = dayOneLine(releaseAt, now) && releaseAt != null
    ? new Date(releaseAt).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" }) : null;
  const main = hltbCached(game)?.main ?? 0;
  const left = game.achievements && game.achievements.total > 0 ? game.achievements.total - game.achievements.unlocked : 0;
  return { name: game.name, dayOne, hours: main >= 1 ? Math.round(main) : null, toFind: left > 0 ? left : null };
}

/** Inside Warp's launch screen. Decides once, when the launch starts, and marks the game as seen at once. */
export function FirstLaunchMoment({ handoff }: { handoff: boolean }) {
  const id = useStore((state) => state.launching?.id ?? null);
  const [moment] = useState<Moment | null>(() => {
    const game = id ? useStore.getState().games.find((entry) => entry.id === id) : undefined;
    if (!game || game.kind === "app" || game.site) return null;
    return firstLaunchDue(game, new Set(useNewGames.getState().firstSeen)) ? momentFor(game, Date.now()) : null;
  });
  useEffect(() => {
    if (!id) return;
    if (!useNewGames.getState().firstSeen.includes(id)) changeNewGames((now) => ({ firstSeen: [...now.firstSeen, id] }));
    if (moment) api.log("info", `[core:newgames] first launch moment: ${moment.name}`);
  }, [id, moment]);
  if (!moment) return null;
  return <div className="core-ng-first" data-handoff={handoff || undefined} aria-hidden="true"
    style={{ "--core-ng-tint": "var(--ui-accent, #E0314A)" } as CSSProperties}>
    <div className="core-ng-first-stars" />
    <div className="core-ng-first-text">
      <div className="core-ng-first-kicker">{t("For the first time")}</div>
      <div className="core-ng-first-name">{moment.name}</div>
      {(moment.dayOne || moment.hours || moment.toFind) && <div className="core-ng-first-facts">
        {moment.dayOne && <span><b>{t("Day one")}</b>{moment.dayOne}</span>}
        {moment.hours && <span><b>{t("{n} hours", { n: moment.hours })}</b>{t("for most players")}</span>}
        {moment.toFind && <span><b>{t("{n} to find", { n: moment.toFind })}</b>{t("achievements")}</span>}
      </div>}
    </div>
  </div>;
}
