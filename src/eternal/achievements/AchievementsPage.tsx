// The Achievements page: every source together (Steam, Xbox, RetroAchievements) on Core Legacy's five-tier
// ladder, from the approved board of 19 Dec 2026. Opens over any tab (from the Achievements widget) and A on
// an achievement or a game opens Aster's own list of that game's achievements.
import { motion, AnimatePresence } from "motion/react";
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { AchievementList } from "../../components/AchievementList";
import { useHints, type Hint } from "../../components/Hints";
import { Img } from "../../components/Img";
import { readAchievementList, type AchievementRead } from "../../gameInfo";
import { locale, t } from "../../i18n";
import { Layer, useInput } from "../../input";
import type { Game } from "../../types";
import { CoreStarfield } from "../Starfield";
import { refreshAchievements, SOURCE_LABEL, useAchievementLists, whenText, useAchievementSummary, type AchievementSource, type GameProgress,
  type InProgress, type Unlock } from "./data";
import { closeAchievementsPage, takeAchievementsGame, useAchievementsPage } from "./open";
import { useStore } from "../../store";
import { STONES, TIERS, TierEmblem, TierRow, type Tier } from "./rarity";
import { useMeanings } from "../controls/useMeanings";
import "./achievements.css";
import { SEC } from "../look/motion";

const PRIORITY = Layer.page;

type Entry = { key: string; game: Game; node: (focused: boolean) => ReactNode };
type Row = Entry[];

function initials(name: string) {
  return name.split(/\s+/).filter((word) => /^[A-Za-z0-9]/.test(word)).slice(0, 3).map((word) => word[0]).join("").toUpperCase();
}

export function GameArt({ game, className = "", children }: { game: Game; className?: string; children?: ReactNode }) {
  return <span className={`core-ach-art ${className}`}>
    <Img srcs={game.art.cover} className="core-ach-art-img" lazy fallback={<span className="core-ach-art-initials">{initials(game.name)}</span>} />
    {children}
  </span>;
}

function unlockRow(item: Unlock, sub: string): Entry {
  return { key: `u:${item.game.id}:${item.name}`, game: item.game,
    node: (focused) => <TierRow tier={item.tier} title={item.secret && !item.unlocked ? t("Secret achievement") : item.name} sub={sub}
      rarity={item.rarity} icon={item.icon} focused={focused} /> };
}

function progressRow(item: InProgress): Entry {
  const sub = [item.game.name, `${Math.round(item.ratio * 100)}%`, item.progress && t("{current} of {target}", {
    current: item.progress.current.toLocaleString(locale()), target: item.progress.target.toLocaleString(locale()) })].filter(Boolean).join(" · ");
  return { key: `p:${item.game.id}:${item.name}`, game: item.game, node: (focused) => <TierRow tier="progress" title={item.name} sub={sub} focused={focused} /> };
}

function closestCover(entry: GameProgress): Entry {
  const rare = entry.percent >= 90;
  return { key: `c:${entry.game.id}`, game: entry.game, node: (focused) => <div className={`core-ach-cover${focused ? " is-focused" : ""}`}>
    <GameArt game={entry.game} className="is-closest" />
    <span className="core-ach-ell core-ach-cover-title">{entry.game.name}</span>
    <span className="core-ach-cover-count"><span>{t("{n} of {total}", { n: entry.unlocked, total: entry.total })}</span><span>{entry.percent}%</span></span>
    <span className="core-ach-meter"><span style={{ width: `${entry.percent}%`, background: rare ? TIERS.rare.bar : TIERS.progress.bar }} /></span>
  </div> };
}

function masteredCover(entry: GameProgress): Entry {
  return { key: `m:${entry.game.id}`, game: entry.game, node: (focused) => <div className={`core-ach-cover is-mastered${focused ? " is-focused" : ""}`}>
    <GameArt game={entry.game} className="is-mastered"><span className="core-ach-stones" style={{ background: `linear-gradient(90deg, ${STONES.join(", ")})` }} /></GameArt>
    <span className="core-ach-ell core-ach-cover-title">{entry.game.name}</span>
  </div> };
}

function GameAchievements({ game, onClose }: { game: Game; onClose: () => void }) {
  const [read, setRead] = useState<AchievementRead | null>(null);
  const load = () => { void readAchievementList(game.id, game.source, true, true).then(setRead); };
  useEffect(() => { void readAchievementList(game.id, game.source, true).then(setRead); }, [game.id, game.source]);
  return <AchievementList game={game} list={read?.list ?? null} error={read?.error ?? null} catalogOnly={read?.catalogOnly}
    onChanged={load} onClose={onClose} priority={PRIORITY + 2} />;
}

export function AchievementsPage({ active }: { active: boolean }) {
  const [source, setSource] = useState<AchievementSource | "all">("all");
  const summary = useAchievementSummary(source);
  const loading = useAchievementLists((state) => state.loading);
  const [opened, setOpened] = useState<Game | null>(null);
  const [focus, setFocus] = useState({ col: 0, row: 0, item: 0 });
  useEffect(() => { void refreshAchievements(); }, []);
  // 2.3.0: the widget asked for one game's list (A on a row, then A again).
  const asked = useAchievementsPage((state) => state.game);
  useEffect(() => {
    if (!asked) return;
    const id = takeAchievementsGame();
    const game = id ? useStore.getState().games.find((entry) => entry.id === id) : undefined;
    if (game) setOpened(game);
  }, [asked]);

  const sourceLine = (item: Unlock) => [item.game.name, t(SOURCE_LABEL[item.source]), whenText(item.unlockedAt)].filter(Boolean).join(" · ");
  const columns: { title: string; sections: { title?: string; rows: Row[] }[] }[] = useMemo(() => [
    { title: t("Recent unlocks"), sections: [{ rows: summary.recent.slice(0, 6).map((item) => [unlockRow(item, sourceLine(item))]) }] },
    { title: t("Closest to 100%"), sections: [
      { rows: summary.closest.length ? [summary.closest.slice(0, 3).map(closestCover)] : [] },
      { title: t("In progress"), rows: summary.progress.slice(0, 3).map((item) => [progressRow(item)]) },
    ] },
    { title: t("Rarest"), sections: [
      { rows: summary.rarest.slice(0, 4).map((item) => [unlockRow(item, [item.game.name, t(SOURCE_LABEL[item.source])].join(" · "))]) },
      { title: t("Mastered"), rows: summary.mastered.length ? [summary.mastered.slice(0, 4).map(masteredCover)] : [] },
    ] },
  ], [summary]); // eslint-disable-line react-hooks/exhaustive-deps
  const grid: Row[][] = columns.map((column) => column.sections.flatMap((section) => section.rows));
  const col = Math.min(focus.col, grid.length - 1);
  const rows = grid[col] ?? [];
  const row = Math.min(focus.row, Math.max(0, rows.length - 1));
  const item = Math.min(focus.item, Math.max(0, (rows[row]?.length ?? 1) - 1));
  const current = rows[row]?.[item];
  const sources: (AchievementSource | "all")[] = ["all", ...summary.sources.filter((entry) => entry !== "other")];

  const toColumn = (next: number, fromRight: boolean) => {
    for (let c = next; c >= 0 && c < grid.length; c += fromRight ? -1 : 1) {
      if (!grid[c].length) continue;
      const r = Math.min(row, grid[c].length - 1);
      return setFocus({ col: c, row: r, item: fromRight ? grid[c][r].length - 1 : 0 });
    }
    return "edge" as const;
  };

  useInput((action) => {
    if (action === "b") return closeAchievementsPage();
    if (action === "up") return row > 0 ? setFocus({ col, row: row - 1, item: Math.min(item, rows[row - 1].length - 1) }) : "edge";
    if (action === "down") return row < rows.length - 1 ? setFocus({ col, row: row + 1, item: Math.min(item, rows[row + 1].length - 1) }) : "edge";
    if (action === "left") return item > 0 ? setFocus({ col, row, item: item - 1 }) : toColumn(col - 1, true);
    if (action === "right") return item < (rows[row]?.length ?? 1) - 1 ? setFocus({ col, row, item: item + 1 }) : toColumn(col + 1, false);
    if (action === "a") return current ? setOpened(current.game) : "edge";
    if (action === "home" || action === "view" || action === "menu" || action === "y") return false;
    return "silent";
  }, PRIORITY, active && !opened);
  // Core 2.3.0 (the controls map): the source filter moves from Y to L2/R2, a second row of tabs; Y is search again.
  useMeanings("screen", {
    subTabs: (side) => {
      if (sources.length < 2) return "silent";
      setSource(sources[(sources.indexOf(source) + (side < 0 ? sources.length - 1 : 1)) % sources.length]);
      setFocus({ col: 0, row: 0, item: 0 });
    },
  }, PRIORITY, active && !opened);
  const hints: Hint[] = [];
  if (current) hints.push(["a", "Open the game's achievements"]);
  if (sources.length > 1) hints.push([["lt", "rt"], "Filter"]);
  hints.push(["b", "Back"]);
  useHints(hints, PRIORITY, active && !opened);

  const chips: { tier: Tier; label: string }[] = [
    { tier: "progress", label: t("in progress") }, { tier: "standard", label: t("Standard · over 25%") }, { tier: "rare", label: t("Rare · 5 to 25%") },
    { tier: "ultra", label: t("Ultra rare · under 5%") }, { tier: "mastery", label: t("games mastered") },
  ];
  const year = new Date().getFullYear();
  const empty = !summary.recent.length && !summary.closest.length && !summary.mastered.length;
  return <motion.section className="core-ach-page" aria-label={t("Achievements")} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
    transition={{ duration: SEC.base }}>
    <CoreStarfield />
    <div className="core-ach-main">
      <div className="core-ach-head">
        <div>
          <h1 className="core-ach-h1">{t("Achievements")}</h1>
          <p className="core-ach-muted core-ach-intro">{[t("Steam, Xbox and RetroAchievements together"),
            summary.thisYear > 0 && t("{n} unlocked in {year}", { n: summary.thisYear.toLocaleString(locale()), year })].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="core-ach-chips">{sources.map((entry) => <span key={entry} className={`core-ach-chip${entry === source ? " is-on" : ""}`}>
          {entry === "all" ? t("All sources") : t(SOURCE_LABEL[entry])}</span>)}</div>
      </div>
      <div className="core-ach-tiers">
        {chips.map(({ tier, label }) => <div key={tier} className="core-ach-tier" style={{ "--tier-bar": TIERS[tier].bar, "--tier-color": TIERS[tier].color } as CSSProperties}>
          <span className="core-ach-bar" aria-hidden="true" /><span className="core-ach-tier-emblem"><TierEmblem tier={tier} size={22} /></span>
          <span className="core-ach-tier-count">{summary.counts[tier].toLocaleString(locale())}</span><span className="core-ach-quiet">{label}</span>
        </div>)}
      </div>
      {empty ? <p className="core-ach-muted core-ach-empty" role="status">{loading ? t("Reading your achievements…")
        : t("No achievements to show yet. Play a game with achievements and they will appear here.")}</p>
        : <div className="core-ach-columns">
          {columns.map((column, c) => {
            let offset = 0;
            return <section key={column.title} className="core-ach-column">
              <h2 className="core-ach-h2">{column.title}</h2>
              {column.sections.map((section, s) => {
                const start = offset;
                offset += section.rows.length;
                return <div key={s} className="core-ach-section">
                  {section.title && <h2 className="core-ach-h2 is-sub">{section.title}</h2>}
                  {section.rows.map((entries, r) => <div key={r} className={entries.length > 1 || entries[0]?.key.startsWith("c:") || entries[0]?.key.startsWith("m:")
                    ? `core-ach-covers is-${entries[0]?.key.startsWith("m:") ? "four" : "three"}` : "core-ach-rowslot"}>
                    {entries.map((entry, i) => <div key={entry.key} onClick={() => { setFocus({ col: c, row: start + r, item: i }); setOpened(entry.game); }}>
                      {entry.node(active && !opened && c === col && start + r === row && i === item)}</div>)}
                  </div>)}
                  {!section.rows.length && <p className="core-ach-quiet core-ach-none">{t("Nothing here yet")}</p>}
                </div>;
              })}
            </section>;
          })}
        </div>}
    </div>
    <AnimatePresence>{opened && <GameAchievements key={opened.id} game={opened} onClose={() => setOpened(null)} />}</AnimatePresence>
  </motion.section>;
}
