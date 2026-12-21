// The Achievements widget for Core (the Control Center), from the approved Widgets board of 19 Dec 2026: the
// latest unlock on the five-tier ladder, the game closest to 100% and the year's count by tier, in three pages
// (◁ ▷ once the widget is entered). `expand` opens the Achievements page.
// Core 2.1.0 (§12.4, his 2.0.0 tour "scrolls on its own"): the pages turn only after A, with the right stick or the
// D-pad, and never by themselves; A again opens the page, B steps back out. Moving past the card leaves it as it was.
import { useEffect, useState, type CSSProperties } from "react";
import { useHints } from "../../components/Hints";
import { locale, t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { refreshAchievements, useAchievementSummary, whenText } from "./data";
import { useWidgetPager } from "../controlCenter/pager";
import { TIERS, TierRow, type Tier } from "./rarity";
import "./achievements.css";

/** Over the Control Center's own layer (CENTER_PRIORITY + 1 in ControlCenterWidgets.tsx), like Aster's widgets. */
const PRIORITY = Layer.update + 11;
const PAGES = 3;

export function AchievementsWidget({ active, expand }: { active: boolean; expand: () => void }) {
  const summary = useAchievementSummary();
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState(false);
  useEffect(() => { void refreshAchievements(); }, []);
  useEffect(() => { if (!active) setOpen(false); }, [active]);
  const turn = (direction: -1 | 1) => {
    const next = page + direction;
    if (next < 0 || next >= PAGES) return false;
    setPage(next);
    return true;
  };
  useWidgetPager("achievements", active && open, turn);

  useInput((action, repeat) => {
    if (action === "a") { if (repeat) return "silent"; if (!open) { setOpen(true); return; } return expand(); }
    if (!open) return false;
    if (action === "b") { setOpen(false); return; }
    if (action === "left" || action === "right") return turn(action === "left" ? -1 : 1) ? undefined : "edge";
    if (action === "up" || action === "down") return "edge";
    return false;
  }, PRIORITY, active);
  useHints(open ? [["a", "Open achievements"], ["dpadx", "More"], ["b", "Back"]] : [["a", "Select"]], PRIORITY, active);

  const latest = summary.recent[0];
  const rarest = summary.rarest[0];
  const progress = summary.progress[0];
  const closest = summary.closest[0];
  const mastered = summary.mastered[0];
  const legend: { tier: Tier; label: string }[] = [
    { tier: "standard", label: summary.counts.standard.toLocaleString(locale()) },
    { tier: "rare", label: t("{n} rare", { n: summary.counts.rare.toLocaleString(locale()) }) },
    { tier: "ultra", label: t("{n} ultra rare", { n: summary.counts.ultra.toLocaleString(locale()) }) },
    { tier: "mastery", label: t("{n} mastered", { n: summary.counts.mastery.toLocaleString(locale()) }) },
  ];
  const empty = !latest && !closest && !mastered;
  return <div className={`core-ach-widget${open ? " is-open" : ""}`}>
    {summary.thisYear > 0 && <span className="core-ach-widget-year">{t("{n} in {year}", { n: summary.thisYear.toLocaleString(locale()), year: new Date().getFullYear() })}</span>}
    <div className="core-ach-widget-body">
    {empty ? <p className="core-ach-quiet">{t("No achievements to show yet")}</p> : <>
      {page === 0 && <>
        {latest && <TierRow compact tier={latest.tier} title={latest.name} sub={[latest.game.name, whenText(latest.unlockedAt)].filter(Boolean).join(" · ")}
          rarity={latest.rarity} icon={latest.icon} />}
        {closest && <div className="core-ach-widget-closest">
          <div className="core-ach-widget-line"><span className="core-ach-strong">{t("{game} · closest to 100%", { game: closest.game.name })}</span>
            <span className="core-ach-muted">{t("{n} of {total}", { n: closest.unlocked, total: closest.total })}</span></div>
          <span className="core-ach-meter"><span style={{ width: `${closest.percent}%`, background: closest.percent >= 90 ? TIERS.rare.bar : TIERS.progress.bar }} /></span>
        </div>}
      </>}
      {page === 1 && <>
        {rarest && <TierRow compact tier={rarest.tier} title={rarest.name} sub={t("{game} · your rarest", { game: rarest.game.name })} rarity={rarest.rarity} icon={rarest.icon} />}
        {progress && <TierRow compact tier="progress" title={progress.name} sub={[progress.game.name, `${Math.round(progress.ratio * 100)}%`].join(" · ")} />}
        {!rarest && !progress && <p className="core-ach-quiet">{t("Nothing rare yet")}</p>}
      </>}
      {page === 2 && (mastered ? <TierRow compact tier="mastery" title={mastered.game.name} sub={t("All {n}", { n: mastered.total })} />
        : <p className="core-ach-quiet">{t("No game at 100% yet")}</p>)}
    </>}
    </div>
    <div className="core-ach-widget-legend">
      {legend.map(({ tier, label }) => <span key={tier}><span className="core-ach-swatch" style={{ background: TIERS[tier].swatch } as CSSProperties} />{label}</span>)}
    </div>
    <span className="core-ach-widget-dots" aria-label={t("Page {n} of {total}", { n: page + 1, total: PAGES })}>
      {Array.from({ length: PAGES }, (_, index) => <span key={index} className={index === page ? "is-on" : ""} />)}
    </span>
  </div>;
}
