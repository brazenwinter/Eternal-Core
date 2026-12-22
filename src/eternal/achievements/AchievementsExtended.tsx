// Core 2.3.0 (board T22Achievements, "Start: a real extended view"): the game you're in with its next four to unlock,
// the games closest to 100%, the rarest you have, and Mastery with the year's count, in Core's panel (xpanel.tsx).
// Two columns: the D-pad moves in and between them, L2/R2 jump to a column's ends, the right stick moves between the
// columns, A opens the row's game list on the Achievements page, B goes back, hold Start opens the page itself.
import { useEffect, useMemo, useState } from "react";
import { useSessionAchievements } from "../../components/ControlCenterSession";
import { locale, t } from "../../i18n";
import { useInput, useRightStick } from "../../input";
import type { Achievement, Game } from "../../types";
import { XPanel } from "../controlCenter/xpanel";
import { useNowPlayingGame } from "../controlCenter/nowPlaying";
import { refreshAchievements, useAchievementSummary } from "./data";
import { openAchievementsPage } from "./open";
import { AchBar, closestRow, countOf, lockedRows, Stones, unlockRow, type AchRow, type Leave } from "./AchievementsWidget";
import "./achievements.css";
import "./achievements23.css";

export function AchievementsExtended({ back, leave, priority }: { back: () => void; leave: Leave; priority: number }) {
  const game = useNowPlayingGame();
  return game ? <WithGame key={game.id} game={game} back={back} leave={leave} priority={priority} />
    : <Body game={null} list={null} back={back} leave={leave} priority={priority} />;
}

function WithGame({ game, back, leave, priority }: { game: Game; back: () => void; leave: Leave; priority: number }) {
  const read = useSessionAchievements(game, true);
  return <Body game={read.supported ? game : null} list={read.list} back={back} leave={leave} priority={priority} />;
}

function Body({ game, list, back, leave, priority }: { game: Game | null; list: Achievement[] | null | undefined; back: () => void; leave: Leave; priority: number }) {
  const summary = useAchievementSummary();
  useEffect(() => { void refreshAchievements(); }, []);
  const totals = game ? countOf(list, game) : null;
  // Left: the game you're in and its next four; with no game, your latest four. Right: closest to 100%, then the rarest.
  const columns: AchRow[][] = useMemo(() => [
    game ? lockedRows(game, list, 4) : summary.recent.slice(0, 4).map(unlockRow),
    [...summary.closest.slice(0, 4).map(closestRow), ...summary.rarest.slice(0, 1).map(unlockRow)],
  ], [game, list, summary]);
  const [focus, setFocus] = useState({ col: 0, row: 0 });
  const col = columns[focus.col]?.length ? focus.col : columns[0].length ? 0 : 1;
  const rows = columns[col] ?? [];
  const row = Math.min(focus.row, Math.max(0, rows.length - 1));
  const current = rows[row];
  const openList = (target: Game) => leave(() => openAchievementsPage(target.id), false, true);
  const toColumn = (next: number) => {
    if (next < 0 || next >= columns.length || !columns[next].length) return "edge" as const;
    setFocus({ col: next, row: Math.min(row, columns[next].length - 1) });
  };
  useInput((action, repeat) => {
    if (action === "home") return false;
    if (action === "b") { if (!repeat) back(); return; }
    if (action === "a") { if (repeat) return "silent"; return current ? openList(current.game) : "edge"; }
    if (action === "up" || action === "down") {
      const next = row + (action === "up" ? -1 : 1);
      if (next < 0 || next >= rows.length) return "edge";
      setFocus({ col, row: next });
      return;
    }
    if (action === "left" || action === "right") return toColumn(col + (action === "left" ? -1 : 1));
    if (action === "lt" || action === "rt") { setFocus({ col, row: action === "lt" ? 0 : Math.max(0, rows.length - 1) }); return; } // meaning: listEnds
    // Y (search, hold Y Jarvis), X, Start and L1/R1 go on to the Control Center.
    return false;
  }, priority);
  // meaning: pages (the right stick): here, the two columns.
  useRightStick((direction, repeat) => { if (!repeat) toColumn(col + (direction === "left" ? -1 : 1)); }, priority, true);

  const rendered = (index: number, from: number, count: number) => columns[index].slice(from, from + count)
    .map((entry, at) => <div key={entry.key}>{entry.node(col === index && row === from + at)}</div>);
  const closestCount = Math.min(4, summary.closest.length);
  return <XPanel title={t("Achievements")} priority={priority} className="core-achx"
    meta={game && totals ? t("{game} · {n} of {total}", { game: game.name, n: totals.unlocked, total: totals.total }) : undefined}
    hints={[["a", "Open its list"], ["dpadx", "Columns"], ["lt", "List ends"], ["b", "Back"]]}>
    <div className="core-achx-cols">
      <section className="core-achx-col">
        {game && totals ? <div className="core-achx-game">
          <span className="core-achw-total"><span><b>{game.name}</b><small>{t("{n} / {total} · {p}%", { n: totals.unlocked, total: totals.total, p: totals.percent })}</small></span>
            <small>{t("{n} to go", { n: Math.max(0, totals.total - totals.unlocked) })}</small></span>
          <AchBar percent={totals.percent} mastered={totals.total > 0 && totals.unlocked >= totals.total} />
        </div> : null}
        <p className="core-achw-label">{game ? t("Next to unlock · easiest first") : t("Latest")}</p>
        <div className="core-achw-rows">{rendered(0, 0, 4)}</div>
        {!columns[0].length && <p className="core-ach-quiet">{game ? list ? t("Nothing left that isn't secret") : t("Reading the list…") : t("No unlocks yet")}</p>}
      </section>
      <section className="core-achx-col">
        <p className="core-achw-label">{t("Closest to 100%")}</p>
        <div className="core-achw-rows">{rendered(1, 0, closestCount)}</div>
        {!closestCount && <p className="core-ach-quiet">{t("No game close to 100% yet")}</p>}
        {summary.rarest[0] && <>
          <p className="core-achw-label">{t("Rarest you have")}</p>
          <div className="core-achw-rows">{rendered(1, closestCount, 1)}</div>
        </>}
        <p className="core-achw-foot core-achx-foot"><Stones />{t("{m} mastered · {n} this year", {
          m: summary.mastered.length.toLocaleString(locale()), n: summary.thisYear.toLocaleString(locale()) })}</p>
      </section>
    </div>
  </XPanel>;
}
