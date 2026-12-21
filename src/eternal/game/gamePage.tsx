// Core 1.4.0, the game page (Vonn's 1.3.0 tour, boards T13Beat and T13Game, signed off 20 Dec):
// - Time to beat is built in: "12 / 32 hours", written and drawn exactly like "31 / 50 achievements" beside it
//   (Aster's own achievements figure), in place of the separate Played figure; the breakdown is in Details.
// - The achievements bar takes the colour of how far you are: grey, crimson from 50%, gold from 75%, crimson to
//   gold from 90%, the six stones at 100% (Core Legacy's rarity colours, achievements/rarity.tsx).
// - An anvil after Options opens the game's Forge page (2.0.0); a Mark as complete card becomes "Completed · 19 Dec 2026".
// - ROMs: Remove leaves the button row; Uninstall is a red row in Options (options.tsx).
// Views/Details.tsx calls these with one line each (marked `Core:`). Aster mode keeps Aster's bar colour.
import type { CSSProperties, ReactNode } from "react";
import { t } from "../../i18n";
import { openForge } from "../forge/tile";
import type { Achievements, Game } from "../../types";
import { formatHours, useHltb, type HltbTimes } from "../hltb";
import { STONES } from "../achievements/rarity";
import { useCoreMarks } from "../shell/marks";
import { completedDate, toggleComplete } from "./complete";
import "./game.css";

const STONES_ACROSS = `linear-gradient(90deg, ${STONES.join(", ")})`;

/** The fill of the achievements bar at this share: Core Legacy's tiers, from grey to the six stones. */
export function achievementFill(percent: number): { tier: string; fill: string } {
  if (percent >= 100) return { tier: "mastery", fill: STONES_ACROSS };
  if (percent >= 90) return { tier: "ultra", fill: "linear-gradient(90deg, #E0314A, #F5C451)" };
  if (percent >= 75) return { tier: "rare", fill: "#F5C451" };
  if (percent >= 50) return { tier: "standard", fill: "#E0314A" };
  return { tier: "progress", fill: "#CBD5E1" };
}

/** Aster's achievements figure ("31/50", the label, the thin bar), with the bar in the tier's colour. */
export function CoreAchievementsStat({ a, onOpen }: { a: Achievements; onOpen?: () => void }) {
  const core = useCoreMarks();
  const [value, unit] = a.total > 0 ? [a.unlocked, `/${a.total}`] : [a.percent, "%"];
  const percent = Math.max(0, Math.min(100, a.total > 0 ? (a.unlocked / a.total) * 100 : a.percent));
  const { tier, fill } = achievementFill(percent);
  const Wrapper = onOpen ? "button" : "div";
  return (
    <Wrapper className="stat stat-achievements" data-core-tier={core ? tier : undefined} {...(onOpen ? { type: "button" as const, onClick: onOpen } : {})}>
      <span className="stat-value">{value}<span className="stat-unit">{unit}</span></span>
      <span className="stat-label">{t("Achievements")}</span>
      <span className="stat-meter"><span style={{ width: `${percent}%`, ...(core ? { background: fill } : {}) } as CSSProperties} /></span>
    </Wrapper>
  );
}

/** The time to measure against: the main story, or the next length once that's passed. */
function target(times: HltbTimes, hours: number): number {
  const lengths = [times.main, times.extras, times.completionist].filter((value) => value > 0);
  return lengths.find((value) => hours < value) ?? lengths[lengths.length - 1] ?? 0;
}

const wholeHours = (hours: number) => (hours >= 10 || hours === 0 ? Math.round(hours) : Math.round(hours * 10) / 10);

/**
 * "12/32 Hours": your playtime against HowLongToBeat's length, drawn as Aster draws "31/50 Achievements".
 * Null when HowLongToBeat has nothing for the game (the page then keeps Aster's own Played figure).
 */
export function timeToBeat(game: Game | null | undefined, times: HltbTimes | null): { played: number; goal: number } | null {
  if (!game || !times) return null;
  const played = (game.playtimeMinutes || 0) / 60;
  const goal = target(times, played);
  return goal > 0 ? { played, goal } : null;
}

export { useHltb };

export function TimeToBeatStat({ beat }: { beat: { played: number; goal: number } }) {
  const percent = Math.max(0, Math.min(100, (beat.played / beat.goal) * 100));
  return (
    <div className="stat stat-achievements core-beat-stat" aria-label={t("{played} of {goal} hours to beat", { played: wholeHours(beat.played), goal: Math.round(beat.goal) })}>
      <span className="stat-value">{wholeHours(beat.played)}<span className="stat-unit">/{Math.round(beat.goal)}</span></span>
      <span className="stat-label">{t("Hours")}</span>
      <span className="stat-meter"><span style={{ width: `${percent}%` }} /></span>
    </div>
  );
}

/** Details: HowLongToBeat's three lengths, credited, under the description (no box on the page itself). */
export function TimeToBeatDetails({ times }: { times: HltbTimes | null | undefined }) {
  if (!times || !(times.main > 0 || times.extras > 0 || times.completionist > 0)) return null;
  const rows: [string, number][] = [["Main story", times.main], ["Main + extras", times.extras], ["Completionist", times.completionist]];
  return (
    <section className="core-beat-details" aria-label={t("Time to beat")}>
      <h2>{t("Time to beat")}</h2>
      <dl>{rows.filter(([, value]) => value > 0).map(([label, value]) => <div key={label}><dt>{t(label)}</dt><dd>{formatHours(value)}</dd></div>)}</dl>
      <p>{t("Times from HowLongToBeat")}</p>
    </section>
  );
}

type PageAction = { id: string; label: string; icon: ReactNode; armed?: boolean; run: () => void };

/** Tabler-style anvil, drawn in the page's stroke like the other buttons. */
const ANVIL = <><path d="M3 7h12c3 0 5-1 6-3H10" /><path d="M3 7c0 3 2 4.5 6 4.5V15l-3 5h12l-3-5v-3.5c2 0 3.5-1.2 3.5-3" /></>;
const CHECK = <><circle cx="12" cy="12" r="9" /><path d="m8 12.5 3 3 5-6" /></>;
const CHECKED = <><circle cx="12" cy="12" r="9.5" fill="#34D399" stroke="none" /><path d="m7.5 12.5 3 3 6-6.5" stroke="#000" strokeWidth="2.4" /></>;


/**
 * Core's buttons on a game's page, after Aster's: the Forge anvil right after Options and Mark as complete after
 * it; a ROM's Remove leaves the row for a red Uninstall in Options. `completed`: the day it was marked, if it was.
 */
export function coreGameActions<A extends PageAction>(game: Game, actions: A[], completed: string | undefined, isRom: boolean, owned = true) {
  if (isRom) {
    const remove = actions.findIndex((action) => action.id === "remove");
    if (remove >= 0) actions.splice(remove, 1);
  }
  const options = actions.findIndex((action) => action.id === "options");
  // Store pages (a game to buy) keep their own buttons.
  if (options < 0 || game.kind === "app" || !owned) return;
  const forge = { id: "core-forge", label: t("Forge"), icon: ANVIL,
    run: () => openForge(game) } as A; // Core 2.0.0: the game's Forge page (src/eternal/forge/)
  const complete = { id: "core-complete", label: completed ? t("Completed · {date}", { date: completedDate(completed) }) : t("Mark as complete"),
    icon: completed ? CHECKED : CHECK, run: () => void toggleComplete(game) } as A;
  actions.splice(options + 1, 0, forge, complete);
}
