// Core 3.5.0 (drawing 51, A13System): Free up space, one place in Settings › System › Health. Aster 1.3's four places
// (free_space.rs: temporary files, the graphics driver's cache, shaders of games no library has, the Recycle Bin) joined
// with Forge's spare copies (old mod versions). Each row clears alone, only when pressed; the Recycle Bin asks first and
// names what Core put there (eternal/recycled.rs). Pure, for the node tests.

export type FreeId = "temporary" | "graphics" | "steam-shaders" | "forge" | "recycle";
export type FreeRow = { id: FreeId; bytes: number };
export type Recycled = { name: string; kind: string; bytes: number; at: number };

/** The drawing's order and words. */
export const FREE_ROWS: readonly { id: FreeId; label: string; detail: string }[] = [
  { id: "temporary", label: "Temporary files", detail: "Not touched for a week" },
  { id: "graphics", label: "Graphics driver cache", detail: "Games make it again the next time" },
  { id: "steam-shaders", label: "Shaders of games you removed", detail: "From Steam" },
  { id: "forge", label: "Forge's spare copies", detail: "Old mod versions" },
  { id: "recycle", label: "Recycle Bin", detail: "Asks first, and says what's in it" },
];

/** The rows with something to clear, in the drawing's order. */
export function freeRows(found: readonly FreeRow[]): FreeRow[] {
  return FREE_ROWS.flatMap(({ id }) => found.filter((row) => row.id === id && row.bytes > 0).slice(0, 1));
}

export const freeTotal = (rows: readonly FreeRow[]) => rows.reduce((sum, row) => sum + row.bytes, 0);

const KIND_WORDS: Record<string, [string, string]> = {
  film: ["film you stopped halfway", "films you stopped halfway"],
  mod: ["old mod version", "old mod versions"],
  capture: ["capture", "captures"],
  save: ["save backup", "save backups"],
  game: ["", ""],
  file: ["file", "files"],
};

const join = (parts: string[]) => parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`;

/** "2 films you stopped halfway, 3 old mod versions, and an old copy of Tide Runner". Empty when Core put nothing there. */
export function recycledSummary(entries: readonly Recycled[]): string {
  const counts = new Map<string, number>();
  const games: string[] = [];
  for (const entry of entries) {
    if (entry.kind === "game") { const name = entry.name.replace(/\.[a-z0-9]{2,4}$/i, ""); if (!games.includes(name)) games.push(name); continue; }
    const kind = KIND_WORDS[entry.kind] ? entry.kind : "file";
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const parts = ["film", "mod", "capture", "save", "file"].filter((kind) => counts.get(kind)).map((kind) => {
    const n = counts.get(kind)!;
    return n === 1 ? `1 ${KIND_WORDS[kind][0]}` : `${n} ${KIND_WORDS[kind][1]}`;
  });
  if (games.length === 1) parts.push(`an old copy of ${games[0]}`);
  else if (games.length > 1) parts.push(`old copies of ${games.length} games`);
  return join(parts);
}
