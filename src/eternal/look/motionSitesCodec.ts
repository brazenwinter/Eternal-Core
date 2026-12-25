// Core 3.3.0 (3.2.0 tour, review "Motion", step 3: "logs name the source, not the packed file"). The [motion] probe's long
// frames name where the longest script started as `file:character` in the packed build (index-zOMEwG54.js:21384), which
// needed the build's source map, on another machine, to read. The build now writes, beside each packed script, a small
// table from a character in it to the source file and line it came from (vite-motion-sites.ts, at the repository's
// root), and the probe looks the character up before it writes the line: `src=src/input.ts:1254`.
//
// The table holds one entry each time the source file or line changes along the packed script, coded like a source map's
// own numbers (base64 VLQ): about 4 characters an entry, a few hundred KB for the whole interface, read only when a long
// frame needs naming. Leaf file (no imports): the build plugin and node's tests read it as it is.

const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const VALUE = new Map([...DIGITS].map((digit, i) => [digit, i]));

/** One entry: from this character of the packed script on, the code came from this source and line (1-based). */
export type SiteEntry = { offset: number; source: number; line: number };
export type SiteTable = { sources: string[]; entries: SiteEntry[] };

function encodeNumber(value: number): string {
  let rest = value < 0 ? (-value << 1) | 1 : value << 1;
  let out = "";
  do {
    let digit = rest & 31;
    rest >>>= 5;
    if (rest > 0) digit |= 32;
    out += DIGITS[digit];
  } while (rest > 0);
  return out;
}

/** Base64 VLQ numbers, as in a source map's `mappings`. */
export function decodeNumbers(text: string): number[] {
  const out: number[] = [];
  let value = 0;
  let shift = 0;
  for (const char of text) {
    const digit = VALUE.get(char);
    if (digit === undefined) { value = 0; shift = 0; continue; }
    value += (digit & 31) << shift;
    if (digit & 32) { shift += 5; continue; }
    out.push(value & 1 ? -(value >>> 1) : value >>> 1);
    value = 0;
    shift = 0;
  }
  return out;
}

/** A source path as a log should show it: from `src/` on, or the package name for a dependency. */
export function cleanSource(path: string): string {
  const plain = path.replace(/\\/g, "/").replace(/[?#].*$/, "");
  const modules = plain.lastIndexOf("node_modules/");
  if (modules >= 0) {
    const rest = plain.slice(modules + "node_modules/".length).split("/");
    const name = rest[0]?.startsWith("@") ? `${rest[0]}/${rest[1] ?? ""}` : rest[0] ?? "";
    return name || plain;
  }
  const src = plain.lastIndexOf("/src/");
  if (src >= 0) return plain.slice(src + 1);
  if (plain.startsWith("src/")) return plain;
  return plain.replace(/^(\.\.\/)+/, "").replace(/^\/+/, "");
}

/** The table as text: a version line, the sources (tab-separated), then the entries as VLQ deltas. */
export function encodeSites(table: SiteTable): string {
  let previous = { offset: 0, source: 0, line: 0 };
  let body = "";
  for (const entry of table.entries) {
    body += encodeNumber(entry.offset - previous.offset) + encodeNumber(entry.source - previous.source) + encodeNumber(entry.line - previous.line);
    previous = entry;
  }
  return `motion-sites 1\n${table.sources.join("\t")}\n${body}\n`;
}

export function decodeSites(text: string): SiteTable | null {
  const [head, sources, body] = text.split("\n");
  if (head !== "motion-sites 1" || sources === undefined || body === undefined) return null;
  const numbers = decodeNumbers(body);
  const entries: SiteEntry[] = [];
  let offset = 0, source = 0, line = 0;
  for (let i = 0; i + 2 < numbers.length; i += 3) {
    offset += numbers[i]; source += numbers[i + 1]; line += numbers[i + 2];
    entries.push({ offset, source, line });
  }
  return { sources: sources.split("\t"), entries };
}

/** The source and line a packed character came from: the last entry at or before it. */
export function lookupSite(table: SiteTable, offset: number): string | null {
  const list = table.entries;
  let low = 0, high = list.length - 1, found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (list[middle].offset <= offset) { found = middle; low = middle + 1; } else high = middle - 1;
  }
  if (found < 0) return null;
  const entry = list[found];
  const name = table.sources[entry.source];
  return name ? `${name}:${entry.line}` : null;
}

/** Builds a table from a source map (version 3) and its packed code: an entry each time the source or line changes. */
export function sitesFromMap(code: string, map: { sources: readonly (string | null)[]; mappings: string }): SiteTable {
  const lineStarts = [0];
  for (let i = 0; i < code.length; i++) if (code.charCodeAt(i) === 10) lineStarts.push(i + 1);
  const cleaned: string[] = [];
  const index = new Map<string, number>();
  const sourceAt = (raw: number) => {
    const name = cleanSource(map.sources[raw] ?? "");
    let at = index.get(name);
    if (at === undefined) { at = cleaned.length; cleaned.push(name); index.set(name, at); }
    return at;
  };
  const entries: SiteEntry[] = [];
  let source = 0, line = 0;
  let lastKey = "";
  map.mappings.split(";").forEach((segments, genLine) => {
    let column = 0;
    if (!segments) return;
    for (const segment of segments.split(",")) {
      if (!segment) continue;
      const numbers = decodeNumbers(segment);
      column += numbers[0] ?? 0;
      if (numbers.length < 4) continue;
      source += numbers[1];
      line += numbers[2];
      const at = sourceAt(source);
      const key = `${at}:${line}`;
      if (key === lastKey) continue;
      lastKey = key;
      entries.push({ offset: (lineStarts[genLine] ?? 0) + column, source: at, line: line + 1 });
    }
  });
  entries.sort((a, b) => a.offset - b.offset);
  return { sources: cleaned, entries };
}
