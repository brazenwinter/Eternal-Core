// Core 3.3.0 (his 3.2.0 tour K1, board Tour32Club): what Past picks shows and in which order. Pure, so node tests read it.
// The filter and the order come from X (System, Order, Only games I beat, Event) and L2/R2 (Event); the chips over the rows
// say what is picked. With nothing picked and newest first, the latest pick leads as a hero and the rest are grouped by year;
// any other order is one list under one label ("PlayStation 2 · 4 picks · highest rated first").

export type PastSort = "newest" | "rated" | "beaten";
export const PAST_SORTS: PastSort[] = ["newest", "rated", "beaten"];
export const SORT_LABEL: Record<PastSort, string> = { newest: "Newest first", rated: "Highest rated", beaten: "Most beaten" };
const SORT_TAIL: Record<PastSort, string> = { newest: "newest first", rated: "highest rated first", beaten: "most beaten first" };

export interface PastView { event: string; systems: string[]; sort: PastSort; onlyBeaten: boolean }
export const PAST_DEFAULT: PastView = { event: "all", systems: [], sort: "newest", onlyBeaten: false };

/** What the model needs of a past pick (club/data.ts PastGame fits). */
export interface PastLike {
  title: string; console?: string | null; rating?: number | null; beaten?: number | null;
  picks: { event: string; starts?: string | null }[];
}

export const isPlainView = (view: PastView) =>
  view.event === "all" && !view.systems.length && view.sort === "newest" && !view.onlyBeaten;

/** Every console the club has played, most played first, then by name. */
export function systemsOf(games: PastLike[]): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const game of games) if (game.console) counts.set(game.console, (counts.get(game.console) ?? 0) + 1);
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** The System chip: "All systems", the one picked, or "PlayStation 2 + 2". */
export function systemsLabel(systems: string[]): { text: string; vars?: Record<string, string | number> } {
  if (!systems.length) return { text: "All systems" };
  if (systems.length === 1) return { text: systems[0] };
  return { text: "{name} + {n}", vars: { name: systems[0], n: systems.length - 1 } };
}

export function filterPast<T extends PastLike>(games: T[], view: PastView, mine: (game: T) => boolean): T[] {
  return games.filter((game) => (view.event === "all" || game.picks.some((run) => run.event === view.event))
    && (!view.systems.length || (!!game.console && view.systems.includes(game.console)))
    && (!view.onlyBeaten || mine(game)));
}

/** Newest first by the latest run; highest rated and most beaten fall back to newest on a tie (unrated last). */
export function sortPast<T extends PastLike>(games: T[], sort: PastSort, startOf: (game: T) => number | null): T[] {
  const newest = (a: T, b: T) => (startOf(b) ?? 0) - (startOf(a) ?? 0);
  const by = sort === "rated" ? (game: T) => game.rating ?? -1 : sort === "beaten" ? (game: T) => game.beaten ?? -1 : null;
  return [...games].sort((a, b) => by ? by(b) - by(a) || newest(a, b) : newest(a, b));
}

export interface PastRow<T> { key: string; label: { text: string; vars?: Record<string, string | number> } | null; games: T[]; hero?: boolean }

/** A list in another order is cut into rows of this many covers (a year keeps one row that scrolls sideways). */
export const PAST_ROW = 8;

/** The rows on screen, top to bottom. `games` is already filtered and sorted. */
export function pastRows<T extends PastLike>(games: T[], view: PastView, startOf: (game: T) => number | null): PastRow<T>[] {
  if (!games.length) return [];
  if (view.sort === "newest") {
    const plain = isPlainView(view);
    const counts = new Map<string, number>();
    const yearOf = (game: T) => { const ms = startOf(game); return ms === null ? "" : String(new Date(ms).getFullYear()); };
    for (const game of games) counts.set(yearOf(game), (counts.get(yearOf(game)) ?? 0) + 1);
    const rows: PastRow<T>[] = plain ? [{ key: "hero", label: null, games: [games[0]], hero: true }] : [];
    for (const game of plain ? games.slice(1) : games) {
      const year = yearOf(game);
      let row = rows.find((entry) => entry.key === `year:${year}`);
      if (!row) {
        const n = counts.get(year) ?? 0;
        row = { key: `year:${year}`, games: [], label: year ? { text: n === 1 ? "{year} · 1 pick" : "{year} · {n} picks", vars: { year, n } }
          : { text: n === 1 ? "Earlier · 1 pick" : "Earlier · {n} picks", vars: { n } } };
        rows.push(row);
      }
      row.games.push(game);
    }
    return rows;
  }
  const head = systemsLabel(view.systems);
  const rows: PastRow<T>[] = [];
  for (let at = 0; at < games.length; at += PAST_ROW) {
    rows.push({ key: `list:${at}`, games: games.slice(at, at + PAST_ROW), label: at ? null : {
      text: `${head.text} · ${games.length === 1 ? "1 pick" : "{n} picks"} · ${SORT_TAIL[view.sort]}`, vars: { ...head.vars, n: games.length },
    } });
  }
  return rows;
}

/** Up and Down keep the column as near as the next row allows; Left and Right stop at a row's ends. */
export function movePast(rows: { games: unknown[] }[], at: { row: number; col: number }, action: "up" | "down" | "left" | "right"): { row: number; col: number } | null {
  const row = rows[at.row];
  if (!row) return null;
  if (action === "left") return at.col > 0 ? { row: at.row, col: at.col - 1 } : null;
  if (action === "right") return at.col < row.games.length - 1 ? { row: at.row, col: at.col + 1 } : null;
  const next = rows[at.row + (action === "up" ? -1 : 1)];
  if (!next) return null;
  return { row: at.row + (action === "up" ? -1 : 1), col: Math.min(at.col, next.games.length - 1) };
}
