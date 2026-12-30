// Core 4.0.0 (play slice, board M40Missable): the monitor's Achievements page, the ones he can miss first, and the one warning
// before it's too late. Pure, with only erasable types, so node's test runner loads it as is (missable.test.mjs). The main
// window's feeder (dockFeeder.ts) builds the page's data with it; the monitor's page (screens/dock/pages/Achievements.tsx)
// only draws what arrives.
//
// - RetroAchievements marks an achievement you can miss (its type "missable") and gives each one's median play time to unlock
//   it and how many players that median comes from (missable.rs). The time is when most players get it, not a promise, and
//   stays hidden when fewer than MIN_SAMPLES players make it up, or when RetroAchievements gives none.
// - Steam doesn't say which can be missed, so a Steam game shows the ones most players have and he doesn't (global share).
// - Hidden ones stay hidden until A.

/** One achievement as the feeder gathers it: the list Core already reads, plus RetroAchievements' marks where there are any. */
export type MissableInput = {
  name: string;
  description: string;
  icon: string | null;
  unlocked: boolean;
  secret: boolean;
  progress: { current: number; target: number } | null;
  /** Share of players who have it, in percent (Steam's global share, or RetroAchievements'). */
  rarity: number | null;
  missable: boolean;
  /** Median play time to unlock it, seconds, and how many players that median comes from. */
  medianSeconds: number | null;
  samples: number;
};

export type AchievementRow = {
  key: string;
  name: string;
  description: string;
  icon: string | null;
  hidden: boolean;
  /** "About 6 h in", or a Steam game's "71% have it"; null leaves the right side empty. */
  when: string | null;
  /** "You're at 5 h 20" under the first one with a time. */
  at: string | null;
  /** "4 of 7" where the achievement counts. */
  progress: string | null;
};

export type AchievementSection = { tone: "missable" | "plain"; title: string; rows: AchievementRow[] };

/** What the monitor's Achievements page gets on its channel ("core-dock-achievements"). */
export type AchievementsData = {
  gameId: string;
  /** "12 of 30". */
  count: string | null;
  sections: AchievementSection[];
  /** Core 4.0.0 (join): the game still has achievements he can miss, the sign the dock's first-page rule reads
   *  (screens/dock/rules.ts dataHasMissable: achievements first in that game). */
  hasMissable: boolean;
};

/** Fewer players than this behind a median, and the time stays hidden. */
export const MIN_SAMPLES = 20;
/** The warning comes this long before the median time. */
export const WARN_AHEAD_S = 30 * 60;
/** ...and still comes this long after it, in case Core started late; later than that, only the page shows it. */
export const WARN_LATE_S = 15 * 60;
/** Steam: "most players have it" from this share up. */
export const MOST_PLAYERS = 50;
/** The page holds this many rows in each part at most (three to six things on a page). */
export const ROWS_PER_PART = 4;

/** The time shown for an achievement, or null when it stays hidden. */
export function shownSeconds(item: Pick<MissableInput, "medianSeconds" | "samples">): number | null {
  return item.medianSeconds != null && item.medianSeconds > 0 && item.samples >= MIN_SAMPLES ? item.medianSeconds : null;
}

/** "About 6 h in", "About 1 h 30 in", "About 40 min in". */
export function aboutText(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `About ${Math.max(5, Math.round(minutes / 5) * 5)} min in`;
  if (minutes < 120) {
    const rest = Math.round((minutes - 60) / 10) * 10;
    return rest === 0 ? "About 1 h in" : rest === 60 ? "About 2 h in" : `About 1 h ${rest} in`;
  }
  return `About ${Math.round(minutes / 60)} h in`;
}

/** "You're at 5 h 20", "You're at 40 min". */
export function atText(seconds: number): string {
  const minutes = Math.max(0, Math.floor(seconds / 60));
  if (minutes < 60) return `You\u2019re at ${minutes} min`;
  const rest = minutes % 60;
  return rest ? `You\u2019re at ${Math.floor(minutes / 60)} h ${rest < 10 ? `0${rest}` : rest}` : `You\u2019re at ${minutes / 60} h`;
}

const progressText = (item: MissableInput) =>
  item.progress && item.progress.target > 1 && !item.unlocked ? `${Math.min(item.progress.current, item.progress.target)} of ${item.progress.target}` : null;

const keyOf = (gameId: string, name: string) => `${gameId}:${name}`;

function row(gameId: string, item: MissableInput, when: string | null, at: string | null): AchievementRow {
  return { key: keyOf(gameId, item.name), name: item.name, description: item.description, icon: item.icon, hidden: item.secret,
    when, at, progress: progressText(item) };
}

/** The missable ones he doesn't have yet, soonest first (those with no time shown after them, in list order). */
export function missableOrder(items: readonly MissableInput[]): MissableInput[] {
  return items.map((item, index) => ({ item, index })).filter(({ item }) => item.missable && !item.unlocked)
    .sort((a, b) => (shownSeconds(a.item) ?? Infinity) - (shownSeconds(b.item) ?? Infinity) || a.index - b.index)
    .map(({ item }) => item);
}

/** Steam: the ones most players have and he doesn't, the most common first. */
export function mostHave(items: readonly MissableInput[]): MissableInput[] {
  return items.filter((item) => !item.unlocked && item.rarity != null && item.rarity >= MOST_PLAYERS)
    .sort((a, b) => (b.rarity ?? 0) - (a.rarity ?? 0));
}

/** The rest he can get any time: the ones counting up first (closest to done), then the most common. */
export function anyTime(items: readonly MissableInput[]): MissableInput[] {
  const ratio = (item: MissableInput) => item.progress && item.progress.target > 0 ? item.progress.current / item.progress.target : -1;
  return items.filter((item) => !item.unlocked && !item.missable)
    .sort((a, b) => ratio(b) - ratio(a) || (b.rarity ?? -1) - (a.rarity ?? -1));
}

/** The page's data. `steam`: the game's list is Steam's (no missable marks). `played`: his play time in the game, seconds. */
export function achievementsData(gameId: string, items: readonly MissableInput[], played: number, steam: boolean): AchievementsData {
  const total = items.length;
  const count = total ? `${items.filter((item) => item.unlocked).length} of ${total}` : null;
  const sections: AchievementSection[] = [];
  let hasMissable = false;
  if (steam) {
    const most = mostHave(items).slice(0, ROWS_PER_PART);
    if (most.length) sections.push({ tone: "plain", title: "Most players have these", rows: most.map((item) => row(gameId, item, `${Math.round(item.rarity ?? 0)}% have it`, null)) });
  } else {
    let atShown = false;
    const miss = missableOrder(items).slice(0, ROWS_PER_PART).map((item) => {
      const seconds = shownSeconds(item);
      const at = seconds != null && !atShown ? atText(played) : null;
      if (at) atShown = true;
      return row(gameId, item, seconds != null ? aboutText(seconds) : null, at);
    });
    hasMissable = miss.length > 0;
    if (miss.length) sections.push({ tone: "missable", title: "You can still miss these", rows: miss });
    const rest = anyTime(items).slice(0, Math.max(1, ROWS_PER_PART - miss.length));
    if (rest.length) sections.push({ tone: "plain", title: "Any time", rows: rest.map((item) => row(gameId, item, null, null)) });
  }
  return { gameId, count, sections, hasMissable };
}

/** The warnings due now: once for each, about half an hour before its time. `seen` holds the keys already warned. */
export function dueWarnings(gameId: string, items: readonly MissableInput[], played: number, seen: ReadonlySet<string>): MissableInput[] {
  return items.filter((item) => {
    if (!item.missable || item.unlocked) return false;
    const seconds = shownSeconds(item);
    if (seconds == null || seen.has(keyOf(gameId, item.name))) return false;
    return played >= seconds - WARN_AHEAD_S && played <= seconds + WARN_LATE_S;
  });
}

/** The strip item for one warning (kind "missable"; the dock draws its small shake). A hidden one keeps its name hidden. */
export function warningItem(gameId: string, item: MissableInput) {
  const seconds = shownSeconds(item);
  const name = item.secret ? "a hidden achievement" : item.name;
  return {
    kind: "missable" as const, key: `missable:${keyOf(gameId, item.name)}`, title: `You can miss ${name}.`,
    detail: seconds != null ? `Usually ${aboutText(seconds).replace(/^About/, "about")}` : undefined, face: item.icon,
  };
}

/** The warned keys kept in settings (missableSeen), newest last, at most `limit`. */
export function rememberWarned(seen: readonly string[], key: string, limit = 400): string[] {
  return [...seen.filter((entry) => entry !== key), key].slice(-limit);
}

export const warnedKey = keyOf;

/** One achievement of the list Core already reads (data.ts keeps these fields). */
export type ListItem = { name: string; description: string; icon: string | null; unlocked: boolean; secret?: boolean;
  rarity?: number | null; progress?: { current: number; target: number } | null };
/** RetroAchievements' marks for one achievement (missable.rs, retro.rs), by title. */
export type RetroMark = { title: string; missable: boolean; medianSeconds?: number | null; samples?: number; rarity?: number | null };

/** The list joined with RetroAchievements' marks by title (the progression's first, then the game list's own type). */
export function joinMarks(list: readonly ListItem[], progression: readonly RetroMark[], extras: readonly RetroMark[]): MissableInput[] {
  const by = (marks: readonly RetroMark[]) => new Map(marks.map((mark) => [mark.title, mark]));
  const timed = by(progression);
  const typed = by(extras);
  return list.map((item) => {
    const mark = timed.get(item.name);
    const typedMark = typed.get(item.name);
    return {
      name: item.name, description: item.description ?? "", icon: item.icon ?? null, unlocked: !!item.unlocked, secret: !!item.secret,
      progress: item.progress && item.progress.target > 0 ? item.progress : null,
      rarity: item.rarity ?? typedMark?.rarity ?? null,
      missable: !!(mark?.missable || typedMark?.missable),
      medianSeconds: mark?.medianSeconds ?? null, samples: mark?.samples ?? 0,
    };
  });
}
