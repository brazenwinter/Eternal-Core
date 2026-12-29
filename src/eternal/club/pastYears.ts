// Core 3.4.0 (his 3.3.0 tour 25, board M34Club): Past picks by year, the months laid over the covers. Pure (no value
// imports), so node tests load it as it is (pastYears.test.mjs).

/** One year: its picks in month order (two in one month sit side by side), and which months have one. */
export type PastYear<T> = { year: string; games: T[]; months: (number | null)[] };

/** Pure: the picks grouped by year, newest year first, each year's picks January to December. A pick without a date goes
 *  in "Earlier" at the end. `months[m]` is the index of that month's first pick in `games`, or null. */
export function pastYears<T>(games: readonly T[], startOf: (game: T) => number | null): PastYear<T>[] {
  const byYear = new Map<string, { game: T; at: number }[]>();
  for (const game of games) {
    const at = startOf(game);
    const year = at === null ? "" : String(new Date(at).getFullYear());
    const list = byYear.get(year) ?? [];
    list.push({ game, at: at ?? 0 });
    byYear.set(year, list);
  }
  return [...byYear.entries()]
    .sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : Number(b) - Number(a)))
    .map(([year, list]) => {
      const sorted = list.sort((a, b) => a.at - b.at);
      const months: (number | null)[] = Array.from({ length: 12 }, () => null);
      sorted.forEach((entry, index) => {
        if (!year) return;
        const month = new Date(entry.at).getMonth();
        if (months[month] === null) months[month] = index;
      });
      return { year, games: sorted.map((entry) => entry.game), months };
    });
}

/** Where the focus is: a year, a pick in it, and whether it sits on the month strip above the covers. */
export type PastFocus = { year: number; pick: number; months: boolean };

/** Pure: the newest pick, where the page starts (the last pick of the newest year). */
export function newestFocus(years: readonly PastYear<unknown>[]): PastFocus {
  return { year: 0, pick: Math.max(0, (years[0]?.games.length ?? 1) - 1), months: false };
}

/** The month a pick sits in, from the year's month index. */
function monthOf(year: PastYear<unknown>, pick: number): number {
  let found = -1;
  year.months.forEach((index, month) => { if (index !== null && index <= pick) found = month; });
  return found;
}

/** Pure: one press on Past picks. On the covers left and right move pick by pick and up goes to the months; on the months
 *  left and right jump month by month (the covers and the picture follow), down goes back to the covers, and up again
 *  changes year (to the newer one). Down from the covers goes to the next (older) year's months. Null at an edge. */
export function movePastYears(years: readonly PastYear<unknown>[], at: PastFocus, press: "up" | "down" | "left" | "right"): PastFocus | null {
  const year = years[at.year];
  if (!year) return null;
  if (!at.months) {
    if (press === "left") return at.pick > 0 ? { ...at, pick: at.pick - 1 } : null;
    if (press === "right") return at.pick < year.games.length - 1 ? { ...at, pick: at.pick + 1 } : null;
    if (press === "up") return year.year ? { ...at, months: true } : (at.year > 0 ? { year: at.year - 1, pick: 0, months: true } : null);
    const older = years[at.year + 1];
    return older ? { year: at.year + 1, pick: 0, months: !!older.year } : null;
  }
  if (press === "down") return { ...at, months: false };
  if (press === "up") {
    const newer = years[at.year - 1];
    return newer ? { year: at.year - 1, pick: Math.max(0, newer.games.length - 1), months: true } : null;
  }
  const month = monthOf(year, at.pick);
  const step = press === "left" ? -1 : 1;
  for (let next = month + step; next >= 0 && next < 12; next += step) {
    const index = year.months[next];
    if (index !== null && index !== undefined) return { ...at, pick: index };
  }
  return null;
}

/** Core 3.5.0 (3.4.0 tour note 12, "jumps back to the newest pick on each refresh"): after the club's list is read again, the
 *  focus stays on the same pick (found by `keyOf`), its months mark too; only a pick that is gone sends it to the newest. */
export function keepFocus<T>(years: readonly PastYear<T>[], key: string | null, keyOf: (game: T) => string, months = false): PastFocus {
  if (key !== null) {
    for (let year = 0; year < years.length; year++) {
      const pick = years[year].games.findIndex((game) => keyOf(game) === key);
      if (pick >= 0) return { year, pick, months };
    }
  }
  return newestFocus(years);
}
