// The Achievements widget for Core (the Control Center). Core 2.3.0 (his 2.2.0 tour note "achievements (lacking)",
// board T22Achievements): worth a look mid-game, three pages the right stick turns on the card (pager.ts, the one rule):
// 1. In a game, that game: its bar, and the next three to unlock, easiest first (the most players have them), with the
//    share of players. With no game, the latest three, the year's count and Mastery.
// 2. The games closest to 100%, with what's left.
// 3. The rarest two you have, and the six-stone Mastery count.
// A enters the rows (the D-pad moves, B steps out), A on a row opens that game's list on the Achievements page; X is the
// widget's options (options.tsx); Start is a real extended view (AchievementsExtended.tsx), hold Start the page itself.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useHints, type Hint } from "../../components/Hints";
import { useSessionAchievements } from "../../components/ControlCenterSession";
import { locale, t } from "../../i18n";
import { Layer, useInput } from "../../input";
import type { Achievement, Game } from "../../types";
import { refreshAchievements, useAchievementSummary, whenText, type AchievementSummary } from "./data";
import { useWidgetPager } from "../controlCenter/pager";
import { WidgetDots } from "../controlCenter/dots";
import { useWidgetOptions, WidgetOptionsSheet, type SheetRow } from "../controlCenter/options";
import { useNowPlayingGame } from "../controlCenter/nowPlaying";
import { askAchievementsGame } from "./open";
import { percentText, STONES, TIERS, TierEmblem, TierRow } from "./rarity";
import "./achievements.css";
import "./achievements23.css";

/** Over the Control Center's own layer (CENTER_PRIORITY + 1 in ControlCenterWidgets.tsx), like Aster's widgets. */
export const ACHIEVEMENTS_PRIORITY = Layer.update + 11;
const PAGES = 3;

export type Leave = (action: () => void, restore?: boolean, showMain?: boolean) => void;
/** A row the widget can enter: what it shows and the game whose list A opens. */
export type AchRow = { key: string; game: Game; node: (focused: boolean) => ReactNode };

/** The next to unlock: locked, not secret, the most players first (easiest), then the furthest along. */
export function nextToUnlock(list: Achievement[] | null | undefined, count: number) {
  const ratio = (item: Achievement) => item.progress?.target ? item.progress.current / item.progress.target : 0;
  return (list ?? []).filter((item) => !item.unlocked && !item.secret)
    .sort((a, b) => (b.rarity ?? -1) - (a.rarity ?? -1) || ratio(b) - ratio(a))
    .slice(0, count);
}

/** A game's count from its full list when read, else from its summary. */
export function countOf(list: Achievement[] | null | undefined, game: Game) {
  const total = list?.length || game.achievements?.total || 0;
  const unlocked = list?.length ? list.filter((item) => item.unlocked).length : game.achievements?.unlocked ?? 0;
  const latest = list?.filter((item) => item.unlocked && item.unlockedAt).sort((a, b) => (b.unlockedAt ?? 0) - (a.unlockedAt ?? 0))[0];
  return { total, unlocked, percent: total ? Math.round(100 * unlocked / total) : 0, latest };
}

export function AchBar({ percent, mastered = false }: { percent: number; mastered?: boolean }) {
  return <span className="core-ach-meter core-achw-bar"><span style={{ width: `${Math.max(0, Math.min(100, percent))}%`,
    background: mastered ? `linear-gradient(90deg, ${STONES.join(", ")})` : percent >= 90 ? TIERS.rare.bar : "var(--ui-accent, #E0314A)" }} /></span>;
}

export function LockedRow({ item, focused }: { item: Achievement; focused: boolean }) {
  const share = item.rarity != null ? percentText(item.rarity)
    : item.progress?.target ? `${Math.round(100 * item.progress.current / item.progress.target)}%` : "";
  return <div className={`core-achw-row${focused ? " is-focused" : ""}`}>
    <span className="core-achw-icon">{item.icon ? <img src={item.icon} alt="" loading="lazy" draggable={false} /> : <TierEmblem tier="progress" size={22} />}</span>
    <span className="core-achw-text"><b>{item.name}</b><small>{item.description}</small></span>
    {share && <span className="core-achw-pct" title={t("Share of players who have it")}>{share}</span>}
  </div>;
}

export function GameRow({ game, unlocked, total, percent, focused }: { game: Game; unlocked: number; total: number; percent: number; focused: boolean }) {
  return <div className={`core-achw-game${focused ? " is-focused" : ""}`}>
    <span className="core-achw-game-line"><b>{game.name}</b><span>{t("{n} / {total}", { n: unlocked, total })}</span></span>
    <AchBar percent={percent} mastered={unlocked >= total && total > 0} />
  </div>;
}

export function Stones() {
  return <span className="core-achw-stones" aria-hidden="true">{STONES.map((color) => <i key={color} style={{ background: color } as CSSProperties} />)}</span>;
}

export const unlockRow = (item: AchievementSummary["recent"][number]): AchRow => ({ key: `u:${item.game.id}:${item.name}`, game: item.game,
  node: (focused) => <TierRow compact tier={item.tier} title={item.name} sub={[item.game.name, whenText(item.unlockedAt)].filter(Boolean).join(" · ")}
    rarity={item.rarity} icon={item.icon} focused={focused} /> });
export const closestRow = (entry: AchievementSummary["closest"][number]): AchRow => ({ key: "c:" + entry.game.id, game: entry.game,
  node: (focused) => <GameRow game={entry.game} unlocked={entry.unlocked} total={entry.total} percent={entry.percent} focused={focused} /> });
export const lockedRows = (game: Game, list: Achievement[] | null | undefined, count: number): AchRow[] =>
  nextToUnlock(list, count).map((item) => ({ key: "n:" + item.name, game, node: (focused) => <LockedRow item={item} focused={focused} /> }));

function rowsFor(page: number, game: Game | null, list: Achievement[] | null | undefined, summary: AchievementSummary): AchRow[] {
  if (page === 0) return game ? lockedRows(game, list, 3) : summary.recent.slice(0, 3).map(unlockRow);
  if (page === 1) return summary.closest.slice(0, 3).map(closestRow);
  return summary.rarest.slice(0, 2).map(unlockRow);
}

export function AchievementsWidget({ active, expand }: { active: boolean; expand: () => void }) {
  const game = useNowPlayingGame();
  return game ? <WidgetWithGame key={game.id} game={game} active={active} expand={expand} />
    : <WidgetBody game={null} list={null} active={active} expand={expand} />;
}

function WidgetWithGame({ game, active, expand }: { game: Game; active: boolean; expand: () => void }) {
  const read = useSessionAchievements(game, true);
  return <WidgetBody game={read.supported ? game : null} list={read.list} active={active} expand={expand} />;
}

function WidgetBody({ game, list, active, expand }: { game: Game | null; list: Achievement[] | null | undefined; active: boolean; expand: () => void }) {
  const summary = useAchievementSummary();
  const [page, setPage] = useState(0);
  const [focus, setFocus] = useState<number | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { void refreshAchievements(); }, []);
  useEffect(() => { if (!active) setFocus(null); }, [active]);
  const rows = useMemo(() => rowsFor(page, game, list, summary), [page, game, list, summary]);
  const totals = useMemo(() => game ? countOf(list, game) : null, [game, list]);
  // `expand` opens the Achievements page (widgets.tsx); asked first, it opens on this game's list.
  const openList = (target: Game) => { askAchievementsGame(target.id); expand(); };
  const turn = (direction: -1 | 1) => {
    const next = page + direction;
    if (next < 0 || next >= PAGES) return false;
    setPage(next);
    setFocus((at) => at == null ? null : 0);
    return true;
  };
  // Right stick: the pages, on the card and inside it alike (the one rule, pager.ts).
  useWidgetPager("achievements", active, turn);

  const options = useWidgetOptions("achievements", active, ACHIEVEMENTS_PRIORITY);
  const inside = focus != null;
  useInput((action, repeat) => {
    if (action === "a") {
      if (repeat) return "silent";
      if (!inside) { if (rows.length) setFocus(0); else expand(); return; }
      const row = rows[Math.min(focus, rows.length - 1)];
      if (row) openList(row.game); else expand();
      return;
    }
    if (!inside) return false;
    if (action === "b") { setFocus(null); return; }
    if (action === "up" || action === "down") {
      const next = focus + (action === "up" ? -1 : 1);
      if (next < 0 || next >= rows.length) return "edge";
      setFocus(next);
      return;
    }
    if (action === "lt" || action === "rt") { setFocus(action === "lt" ? 0 : Math.max(0, rows.length - 1)); return; } // meaning: listEnds
    if (action === "left" || action === "right") return turn(action === "left" ? -1 : 1) ? undefined : "edge";
    return false;
  }, ACHIEVEMENTS_PRIORITY, active && !options.open);
  const hints: Hint[] = inside ? [["a", "Open its list"], ["b", "Back"]] : [["a", rows.length ? "Enter" : "Open achievements"]];
  useHints(hints, ACHIEVEMENTS_PRIORITY, active && !options.open);

  const focused = focus != null ? rows[Math.min(focus, rows.length - 1)] : undefined;
  const sheet: SheetRow[] = [
    ...(focused ? [{ id: "list", title: t("Open {game}'s list", { game: focused.game.name }), press: () => openList(focused.game) }] : []),
    ...(game && !focused ? [{ id: "game", title: t("Open {game}'s list", { game: game.name }), press: () => openList(game) }] : []),
    { id: "page", title: t("Open the Achievements page"), press: expand },
    { id: "read", title: t("Read the lists again"), sub: t("Steam, Xbox and RetroAchievements"), press: () => void refreshAchievements(true) },
  ];

  const titles = [game ? game.name : t("Latest"), t("Closest to 100%"), t("Rarest and Mastery")];
  const closest = summary.closest[0];
  const list3 = <div className="core-achw-rows">{rows.map((row, at) => <div key={row.key}>{row.node(focus === at)}</div>)}</div>;
  const empty = !game && !summary.recent.length && !summary.closest.length && !summary.mastered.length;
  return <div ref={panel} className={`core-ach-widget core-achw${inside ? " is-open" : ""}`}>
    <span className="core-achw-corner">{titles[page]}</span>
    <div className="core-achw-body">
      {empty ? <p className="core-ach-quiet">{t("No achievements to show yet")}</p> : <>
        {page === 0 && game && totals && <>
          <div className="core-achw-total">
            <span><b>{t("{n} / {total}", { n: totals.unlocked, total: totals.total })}</b>
              <small>{t("{p}% · {n} to go", { p: totals.percent, n: Math.max(0, totals.total - totals.unlocked) })}</small></span>
            {totals.latest?.unlockedAt && <small>{t("Latest {when}", { when: whenText(totals.latest.unlockedAt) })}</small>}
          </div>
          <AchBar percent={totals.percent} mastered={totals.total > 0 && totals.unlocked >= totals.total} />
          <p className="core-achw-label">{rows.length ? t("Next to unlock · easiest first")
            : totals.total && totals.unlocked >= totals.total ? t("Every one unlocked") : list === undefined || list === null ? t("Reading the list…") : t("Nothing left that isn't secret")}</p>
          {list3}
        </>}
        {page === 0 && !game && <>
          {list3}
          <p className="core-achw-foot">{t("{n} this year · {m} mastered", { n: summary.thisYear.toLocaleString(locale()), m: summary.mastered.length.toLocaleString(locale()) })}</p>
        </>}
        {page === 1 && <>
          {list3}
          {closest ? <p className="core-achw-foot">{t("{game}: {n} left. A shows which.", { game: closest.game.name, n: closest.total - closest.unlocked })}</p>
            : <p className="core-ach-quiet">{t("No game close to 100% yet")}</p>}
        </>}
        {page === 2 && <>
          {list3}
          <div className="core-achw-mastery">
            <span><b>{summary.mastered.length.toLocaleString(locale())}</b>{t(summary.mastered.length === 1 ? "game mastered" : "games mastered")}<Stones /></span>
            <small>{t("Every achievement in each, with the six-stone edge in the Library's Complete tab.")}</small>
          </div>
        </>}
      </>}
    </div>
    <WidgetDots count={PAGES} index={page} />
    {options.open && <WidgetOptionsSheet title={t("Achievements")} meta={titles[page]} rows={sheet} onClose={options.close} priority={ACHIEVEMENTS_PRIORITY + 5} anchor={panel} />}
  </div>;
}
