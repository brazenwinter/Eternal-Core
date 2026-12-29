// Core 3.4.0 (drawing 27, board M34Top10): the Top 10 rows' ranks and marks. Pure, no imports (top10Rules.test.mjs).
// The ten are the first ten of Stremio's own popular list (the one behind Popular films and Popular series), in its order.
// Core keeps each day's ten on this PC and compares them with the last day it saw: up (green, with how many places), down
// (quiet), New (not in that day's ten), or nothing. On the first day there is nothing to compare, so there are no marks.

export type TopDay = { day: string; ids: string[] };
export type TopSaved = TopDay & { prev?: TopDay };
export type TopMark = { kind: "up" | "down"; by: number } | { kind: "new" } | null;

/** This PC's calendar day, "2027-01-09". */
export function dayKey(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** Today's ten kept; on a new day the last one seen becomes the one to compare with. */
export function rollDay(saved: TopSaved | null | undefined, today: string, ids: readonly string[]): TopSaved {
  const ten = ids.slice(0, 10);
  if (!saved || !Array.isArray(saved.ids) || typeof saved.day !== "string") return { day: today, ids: ten };
  if (saved.day === today) return { ...saved, ids: ten };
  if (saved.day > today) return { day: today, ids: ten, prev: saved.prev };
  return { day: today, ids: ten, prev: { day: saved.day, ids: saved.ids.slice(0, 10) } };
}

/** Each of today's ten against the day before. */
export function topMarks(ids: readonly string[], prev: TopDay | undefined): TopMark[] {
  return ids.slice(0, 10).map((id, rank) => {
    if (!prev?.ids?.length) return null;
    const before = prev.ids.indexOf(id);
    if (before < 0) return { kind: "new" };
    if (before > rank) return { kind: "up", by: before - rank };
    if (before < rank) return { kind: "down", by: rank - before };
    return null;
  });
}
