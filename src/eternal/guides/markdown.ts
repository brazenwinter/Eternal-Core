// Core 4.0.0 (guide slice, board M40Guide): a RetroAchievements guide page (Markdown, with a little HTML) as parts the
// monitor can read from the couch. Pure, so guideRules.test.mjs runs it with node.
//
// - A part per heading (levels 1 to 3); deeper headings stay inside their part as a line of their own.
// - `<details><summary>…</summary>…</details>` is a spoiler: closed until A opens it (reading.ts).
// - Pictures stay where they are hosted (https only): the page loads them, nothing is bundled or copied.
// - Links keep their words only; the guide's own contents list (links to its own headings) is left out.
// - The author comes from the guide's Credits table ("Guide Author", "RAGuide Author"), never "Set Author" alone.

export type GuideBlock =
  | { kind: "p"; text: string; strong?: boolean }
  | { kind: "li"; text: string }
  | { kind: "img"; src: string; alt: string }
  | { kind: "row"; cells: string[] }
  | { kind: "spoiler"; id: string; title: string; blocks: GuideBlock[] };
export type GuidePart = { id: string; title: string; level: number; blocks: GuideBlock[] };
export type ParsedGuide = { title: string; parts: GuidePart[]; author: string | null; authorLink: string | null; videos: string[] };

const MAX_PARTS = 400;
const MAX_BLOCKS = 400;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", "#39": "'", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };
const decode = (text: string) => text.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+\d*);/gi, (all, name: string) => {
  if (name.startsWith("#x")) return String.fromCodePoint(parseInt(name.slice(2), 16) || 32);
  if (name.startsWith("#") && name !== "#39") return String.fromCodePoint(Number(name.slice(1)) || 32);
  return ENTITIES[name.toLowerCase()] ?? all;
});

/** A YouTube video id in an address, if it is one (youtube.com/watch?v=, youtu.be/, /embed/). */
export function youtubeId(url: string): string | null {
  const found = /(?:youtube\.com\/(?:watch\?(?:[^#\s]*&)?v=|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/.exec(url);
  return found ? found[1] : null;
}

/** Plain words from a line of Markdown: links keep their words, emphasis and code marks go. */
export function inline(text: string, videos?: string[]): string {
  let out = text.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
  out = out.replace(/\[([^\]]*)\]\(([^)\s]*)[^)]*\)/g, (_all, words: string, url: string) => {
    const video = youtubeId(url);
    if (video && videos && !videos.includes(video)) videos.push(video);
    return words;
  });
  out = out.replace(/<https?:\/\/[^>]+>/g, (url) => { const video = youtubeId(url); if (video && videos && !videos.includes(video)) videos.push(video); return " "; });
  out = out.replace(/`+/g, "").replace(/\*\*|__/g, "").replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s).,!?:;]|$)/g, "$1$2").replace(/~~/g, "");
  return decode(out).replace(/\s+/g, " ").trim();
}

const imageTag = (tag: string) => {
  const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1] ?? "";
  const alt = /\balt\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] ?? "";
  return src ? `![${alt}](${src})` : "";
};

/** HTML bits the wiki uses, turned into Markdown lines this reader knows; other tags dropped. A table row stays one line. */
function flattenHtml(text: string): string {
  const spoilersMarked = text
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<details[^>]*>/gi, "\n\u0001open\n")
    .replace(/<\/details>/gi, "\n\u0001close\n")
    .replace(/<summary[^>]*>([\s\S]*?)<\/summary>/gi, (_all, inside: string) => `\n\u0001summary ${inside.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")}\n`);
  return spoilersMarked.split("\n").map((line) => {
    if (line.trim().startsWith("|")) return line.replace(/<br\s*\/?>/gi, " ").replace(/<img\b[^>]*>/gi, "").replace(/<[^>]+>/g, " ");
    return line
      .replace(/<img\b[^>]*>/gi, (tag) => `\n${imageTag(tag)}\n`)
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/?(?:p|div|center|h[1-6]|table|tr|ul|ol)[^>]*>/gi, "\n")
      .replace(/<li[^>]*>/gi, "\n- ")
      .replace(/<\/?(?:span|b|i|u|em|strong|sup|sub|small|big|font|a|td|th|tbody|thead|kbd|code|li)\b[^>]*>/gi, "");
  }).join("\n");
}

/** The guide's author from its Credits table (raw lines, before links lose their addresses). */
export function readAuthor(lines: string[]): { name: string; link: string | null } | null {
  const rows = lines.filter((line) => line.trim().startsWith("|") && /author/i.test(line));
  const pickRows = rows.filter((line) => /guide/i.test(line));
  const chosen = pickRows.length ? pickRows : rows.filter((line) => !/\bset\b/i.test(line));
  const names: { name: string; link: string | null }[] = [];
  for (const line of chosen) {
    const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
    const creditAt = cells.findIndex((cell) => /author/i.test(inline(cell)));
    const nameCell = cells.find((cell, at) => at !== creditAt && inline(flattenHtml(cell)).length > 0);
    if (!nameCell) continue;
    const name = inline(flattenHtml(nameCell)).slice(0, 40);
    if (!name || names.some((known) => known.name === name)) continue;
    const link = /\((https:\/\/retroachievements\.org\/user\/[^)\s]+)\)/.exec(nameCell)?.[1] ?? `https://retroachievements.org/user/${encodeURIComponent(name)}`;
    names.push({ name, link });
  }
  if (!names.length) {
    // "Guide by [Name](…)", "**Guide Authors:** [A](…) and [B](…)", "guide written by name" near the top.
    for (const line of lines.slice(0, 60)) {
      const found = /\b(?:ra\s*)?guide(?:\s+authors?|\s+(?:written|made|created)\s+by|\s+by)\b[*_\s]*:?[*_\s]*(.+)$/i.exec(line);
      if (!found) continue;
      const linked = [...found[1].matchAll(/\[([^\]]+)\]\((https:\/\/retroachievements\.org\/user\/[^)\s]+)\)/g)];
      if (linked.length) return { name: linked.slice(0, 2).map((match) => inline(match[1])).join(" and ").slice(0, 60), link: linked[0][2] };
      const name = inline(found[1]).split(/[,.;(]| and /)[0].trim().split(/\s+/).slice(0, 3).join(" ").slice(0, 40);
      if (name) return { name, link: `https://retroachievements.org/user/${encodeURIComponent(name.split(" ")[0])}` };
    }
    return null;
  }
  return { name: names.slice(0, 2).map((known) => known.name).join(" and "), link: names[0].link };
}

/** A guide page as parts, spoilers and pictures. `title` is the page's own name (used for text before any heading). */
export function parseGuide(markdown: string, title: string): ParsedGuide {
  const rawLines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const author = readAuthor(rawLines);
  const lines = flattenHtml(markdown.replace(/\r\n?/g, "\n")).split("\n");
  const videos: string[] = [];
  const parts: GuidePart[] = [];
  let part: GuidePart = { id: "p0", title, level: 1, blocks: [] };
  const spoilers: { id: string; title: string; blocks: GuideBlock[] }[] = [];
  let paragraph: string[] = [];
  let spoilerCount = 0;

  const target = (): GuideBlock[] => spoilers.length ? spoilers[spoilers.length - 1].blocks : part.blocks;
  const push = (block: GuideBlock) => { const list = target(); if (list.length < MAX_BLOCKS) list.push(block); };
  const flush = () => {
    const text = inline(paragraph.join(" "), videos);
    paragraph = [];
    if (text) push({ kind: "p", text });
  };
  const closePart = () => {
    flush();
    while (spoilers.length) closeSpoiler();
    // Text before the first heading becomes a part named after the page; a heading with nothing under it still counts.
    if (part.blocks.length || parts.length > 0 || part.title !== title) parts.push(part);
  };
  const closeSpoiler = () => {
    flush();
    const done = spoilers.pop();
    if (!done) return;
    if (!done.blocks.length && !done.title) return;
    // "Click here to toggle open this summary" says nothing about what's inside: it reads as a plain spoiler.
    const title = done.title && !/\b(?:click|toggle|expand|tap)\b/i.test(done.title) ? done.title : "Spoiler";
    const block: GuideBlock = { kind: "spoiler", id: done.id, title, blocks: done.blocks };
    // A spoiler inside a spoiler opens with its outer one.
    if (spoilers.length) spoilers[spoilers.length - 1].blocks.push(...done.blocks); else if (part.blocks.length < MAX_BLOCKS) part.blocks.push(block);
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/\t/g, "    ");
    const trimmed = line.trim();
    if (trimmed === "\u0001open") { flush(); spoilers.push({ id: `${part.id}s${spoilerCount++}`, title: "", blocks: [] }); continue; }
    if (trimmed === "\u0001close") { closeSpoiler(); continue; }
    if (trimmed.startsWith("\u0001summary")) {
      flush();
      const words = inline(trimmed.slice(8), videos);
      if (spoilers.length && !spoilers[spoilers.length - 1].title) spoilers[spoilers.length - 1].title = words;
      else if (words) push({ kind: "p", text: words, strong: true });
      continue;
    }
    if (!trimmed) { flush(); continue; }
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(trimmed);
    if (heading) {
      const words = inline(heading[2], videos);
      if (!words) continue;
      const level = heading[1].length;
      if (level <= 3 && !spoilers.length) {
        closePart();
        if (parts.length >= MAX_PARTS) break;
        spoilerCount = 0;
        part = { id: `p${parts.length}`, title: words, level, blocks: [] };
      } else { flush(); push({ kind: "p", text: words, strong: true }); }
      continue;
    }
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) { flush(); continue; }
    const image = /^!\[([^\]]*)\]\((\S+?)(?:\s+"[^"]*")?\)$/.exec(trimmed);
    if (image) { flush(); if (image[2].startsWith("https://")) push({ kind: "img", src: image[2], alt: inline(image[1]) }); continue; }
    if (trimmed.startsWith("|")) {
      flush();
      const cells = trimmed.split("|").slice(1, trimmed.endsWith("|") ? -1 : undefined).map((cell) => inline(cell, videos));
      if (cells.every((cell) => /^:?-*:?$/.test(cell))) continue;
      const kept = cells.filter(Boolean);
      if (kept.length) push({ kind: "row", cells: kept });
      continue;
    }
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      flush();
      // The guide's own contents list: only links to its own headings.
      if (/^(?:\s*\**\[[^\]]*\]\(#[^)]*\)\**\s*)+$/.test(item[1])) continue;
      const text = inline(item[1], videos);
      if (text) push({ kind: "li", text });
      continue;
    }
    paragraph.push(trimmed.replace(/^>\s?/, ""));
  }
  closePart();
  return { title, parts, author: author?.name ?? null, authorLink: author?.link ?? null, videos: videos.slice(0, 5) };
}

/** Every spoiler of a part, in order (for focus and Jarvis). */
export function spoilersOf(part: GuidePart): Extract<GuideBlock, { kind: "spoiler" }>[] {
  return part.blocks.filter((block): block is Extract<GuideBlock, { kind: "spoiler" }> => block.kind === "spoiler");
}

/** A guide page's title from its name, as people read it: "Okami-(PlayStation-2)" → "Okami (PlayStation 2)". */
export function pageTitle(page: string): string {
  return page.replace(/‐/g, "\u0000").replace(/-/g, " ").replace(/\u0000/g, "-").replace(/\(WIP\)\s*/gi, "").replace(/\s+/g, " ").trim();
}
