// Core 3.5.0 (drawing 61): Settings rows that draw as one group (a card with choices side by side, "core-seg:<group>:<id>")
// and lines that are read, not chosen ("core-note:<id>"). Pure, for the node tests: how the D-pad moves over them.
// Left and right move between a group's choices; up and down leave the group, and land on its chosen choice when they
// enter it; a note is never focused.

export type StepRow = { id: string; value?: unknown };

export const SEG = "core-seg:";
export const NOTE = "core-note:";

export function segGroup(id: string | undefined): string | null {
  if (!id?.startsWith(SEG)) return null;
  const rest = id.slice(SEG.length);
  const cut = rest.indexOf(":");
  return cut > 0 ? rest.slice(0, cut) : null;
}

export const isNote = (id: string | undefined) => !!id?.startsWith(NOTE);

/** Where the D-pad goes: a row id, "edge", "categories" (left out of the first choice), or undefined: the usual move. */
export function segStep(rows: readonly StepRow[], current: string | undefined, direction: -1 | 1, horizontal: boolean): string | "edge" | "categories" | undefined {
  const at = rows.findIndex((row) => row.id === current);
  const group = segGroup(current);
  if (horizontal) {
    if (!group) return undefined;
    const next = rows[at + direction];
    if (next && segGroup(next.id) === group) return next.id;
    return direction < 0 ? "categories" : "edge";
  }
  // Up or down: skip the rest of this group and every note; entering a group lands on its chosen choice.
  let target = at + direction;
  while (rows[target] && ((group && segGroup(rows[target].id) === group) || isNote(rows[target].id))) target += direction;
  const next = rows[target];
  const touched = !!group || rows.slice(Math.min(at, target) + 1, Math.max(at, target)).some((row) => isNote(row.id));
  if (!next) return touched ? "edge" : undefined;
  const entering = segGroup(next.id);
  if (entering) {
    const members = rows.filter((row) => segGroup(row.id) === entering);
    return (members.find((row) => row.value === "chosen") ?? members[0]).id;
  }
  return touched ? next.id : undefined;
}
