// Core 2.4.0 (2.3.0 tour, "games not downloaded are not free to be different shapes"): clean box art is looked up by the
// game's plain English title, which finds far more than RomM's file names and regional names did: no region, revision or
// disc tags, no file type, "Legend of Zelda, The" as "The Legend of Zelda", and No-Intro's " - " read as a space.
// RomM's file name (usually the English No-Intro name) is a second try (altTitles). Pure.

const alternates = new Map<string, string>();
/** A second title to try for a game (RomM's file name), by game id. */
export function setAlternateTitle(id: string, title: string | null | undefined) {
  if (title) alternates.set(id, title); else alternates.delete(id);
}
export const alternateTitle = (id: string) => alternates.get(id);

export function plainTitle(name: string): string {
  let text = name.trim();
  const dot = text.lastIndexOf(".");
  if (dot > 0) {
    const ext = text.slice(dot + 1);
    if (/^[a-z0-9]{1,5}$/i.test(ext) && !/^\d+$/.test(ext)) text = text.slice(0, dot);
  }
  let out = "";
  let depth = 0;
  for (const ch of text) {
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    else if (depth === 0) out += ch;
  }
  out = out.replace(/_/g, " ").replace(/\s+-\s+/g, " ").replace(/\s+/g, " ").trim().replace(/[\s,;:-]+$/, "");
  // "Legend of Zelda, The - A Link to the Past" was cut to "Legend of Zelda, The A Link…": put the article first.
  const article = /^(.*?),\s*(The|A|An)\b\s*(.*)$/i.exec(out);
  if (article) out = `${article[2]} ${article[1]}${article[3] ? ` ${article[3]}` : ""}`.trim();
  return out || name.trim();
}

/** The titles to ask clean art for, best first, without repeats. */
export function artTitles(name: string, alternate?: string | null): string[] {
  return [...new Set([plainTitle(name), ...(alternate ? [plainTitle(alternate)] : [])].filter(Boolean))];
}
