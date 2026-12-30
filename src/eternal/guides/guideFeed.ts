// Core 4.0.0 (guide slice): the pure half of the Guide page's feeder (dockFeeder.ts): what "What there is for this game"
// lists, which view opens first, which parts are sent, and the sites that are link only. guideRules.test.mjs runs it.
import { rightOf, spreadOf, type GuideFeed, type GuideOption, type GuideView } from "./dockTypes.ts";
import type { GuidePart } from "./markdown.ts";
import { progressOf } from "./reading.ts";

/** Sites that don't let apps read them (second-screen-design-4.0.0.md): they open on the TV, as a link, nothing more. */
export const LINK_ONLY: Record<string, (name: string) => string> = {
  StrategyWiki: (name) => `https://strategywiki.org/w/index.php?search=${encodeURIComponent(name)}`,
  PCGamingWiki: (name) => `https://www.pcgamingwiki.com/w/index.php?search=${encodeURIComponent(name)}`,
  GameFAQs: (name) => `https://gamefaqs.gamespot.com/search?game=${encodeURIComponent(name)}`,
};
/** The one link-only site that fits the game best: PCGamingWiki for a PC game, StrategyWiki otherwise. */
export const linkSiteFor = (pcGame: boolean) => pcGame ? "PCGamingWiki" : "StrategyWiki";

export type OptionFacts = {
  ra: { headings: string[]; part: number | null; author: string; unsure: boolean } | null;
  manual: { pages: number } | null;
  video: { title: string; channel?: string | null } | null;
  pcGame: boolean;
};

/** "What there is for this game", in the drawing's order; three to five lines at most. */
export function optionsFor(facts: OptionFacts): GuideOption[] {
  const out: GuideOption[] = [];
  if (facts.ra) {
    const { headings, part } = facts.ra;
    const detail = facts.ra.unsure ? "This guide may be for another version"
      : part !== null && part > 0 && headings[part] ? `You stopped at ${headings[part]}` : `By ${facts.ra.author}`;
    out.push({ kind: "ra", title: "The guide from RetroAchievements", detail, value: part !== null && part > 0 ? `${progressOf(part, headings.length)}%` : null });
  }
  if (facts.manual) out.push({ kind: "manual", title: "The game’s own manual", detail: "From your server", value: `${facts.manual.pages} pages` });
  if (facts.video) out.push({ kind: "video", title: "A walkthrough video", detail: facts.video.title, value: "On the TV" });
  const site = linkSiteFor(facts.pcGame);
  out.push({ kind: "link", title: site, detail: "Opens on the TV", value: null, site });
  return out;
}

/** What opens first: the one he used last in this game, else the guide, else the manual, else the list. */
export function firstView(last: "ra" | "manual" | undefined, hasRa: boolean, hasManual: boolean): "guide" | "manual" | "list" {
  if (last === "manual" && hasManual) return "manual";
  if (last === "ra" && hasRa) return "guide";
  return hasRa ? "guide" : hasManual ? "manual" : "list";
}

/** The parts sent to the monitor: one before the part he's on and three after (the page moves through them at once and
 *  the main window sends the next ones as he goes). */
export function windowOf(parts: GuidePart[], part: number, before = 1, after = 3): { from: number; parts: GuidePart[] } {
  const from = Math.max(0, Math.min(part, parts.length - 1) - before);
  return { from, parts: parts.slice(from, Math.min(parts.length, part + after + 1)) };
}

/** The guide as the page gets it. */
export function guideViewOf(guide: { page: string; title: string; author: string | null; link: string; unsure: boolean; stale: boolean; parts: GuidePart[] },
  place: { part: number; spoiler: string | null; offset: number }): GuideView {
  const part = Math.max(0, Math.min(place.part, guide.parts.length - 1));
  const slice = windowOf(guide.parts, part);
  return {
    page: guide.page, title: guide.title, author: guide.author ?? "the RetroAchievements community", link: guide.link,
    unsure: guide.unsure, stale: guide.stale, headings: guide.parts.map((entry) => entry.title), from: slice.from, parts: slice.parts,
    part, spoiler: place.spoiler, offset: place.offset,
  };
}

/** A part named by number or by heading (the missable page may send either). */
export function partNamed(parts: GuidePart[], part: number | string | null | undefined): number | null {
  if (typeof part === "number" && Number.isFinite(part)) return Math.max(0, Math.min(parts.length - 1, Math.floor(part)));
  if (typeof part === "string" && part.trim()) {
    const wanted = part.trim().toLowerCase();
    const found = parts.findIndex((entry) => entry.title.toLowerCase() === wanted);
    if (found >= 0) return found;
    const near = parts.findIndex((entry) => entry.title.toLowerCase().includes(wanted));
    return near >= 0 ? near : null;
  }
  return null;
}

// ——— The feed ———

export type FeedState = {
  loaded: { gameId: string; name: string; pcGame: boolean;
    guide: { page: string; title: string; author: string | null; link: string; unsure: boolean; stale: boolean; parts: GuidePart[] } | null;
    manual: { rom: number; pages: number } | null; video: { id: string; title: string; channel?: string | null } | null } | null;
  view: GuideFeed["view"];
  place: { part: number; spoiler: string | null; offset: number };
  manualPage: number;
  manualHi: boolean;
  pictures: Record<string, string>;
  moved: number;
  said: string | null;
};

/** What the page gets on "core-dock-guide". */
export function feedOf(state: FeedState): GuideFeed | null {
  const loaded = state.loaded;
  if (!loaded) return null;
  const { guide, manual } = loaded;
  const list = optionsFor({
    ra: guide ? { headings: guide.parts.map((part) => part.title), part: state.place.part, author: guide.author ?? "the RetroAchievements community", unsure: guide.unsure } : null,
    manual: manual ? { pages: manual.pages } : null,
    video: loaded.video ? { title: loaded.video.title, channel: loaded.video.channel } : null,
    pcGame: loaded.pcGame,
  });
  const left = spreadOf(state.manualPage);
  const right = manual ? rightOf(left, manual.pages) : null;
  const width = state.manualHi ? 2400 : 1600;
  const picture = (page: number) => state.pictures[`${page}-${width}`] ?? state.pictures[`${page}-1600`] ?? null;
  return {
    gameId: loaded.gameId, game: loaded.name, view: state.view, list,
    guide: guide ? guideViewOf(guide, state.place) : null,
    manual: manual ? { pages: manual.pages, page: left, left: picture(left), right: right === null ? null : picture(right) } : null,
    moved: state.moved, said: state.said,
  };
}

/** Sends at most once every `ms` and only what changed (DockFeed's rule); the last change always goes, a little later. */
export function pacedSender<T>(emit: (value: T) => void, ms: number, clock: () => number,
  later: (run: () => void, wait: number) => unknown, cancel: (handle: unknown) => void) {
  let lastText = "";
  let lastAt = -Infinity;
  let handle: unknown = null;
  let pending: T | null = null;
  const run = () => {
    handle = null;
    if (pending === null) return;
    const value = pending;
    const text = JSON.stringify(value);
    if (text === lastText) { pending = null; return; }
    const wait = lastAt + ms - clock();
    if (wait > 0) { handle = later(run, wait); return; }
    pending = null;
    lastText = text;
    lastAt = clock();
    emit(value);
  };
  return {
    send(value: T) { pending = value; if (handle !== null) return; run(); },
    stop() { if (handle !== null) cancel(handle); handle = null; pending = null; },
    /** Core 4.0.0 (join): the monitor's window said it listens ("core-dock-ready"): the next value goes even if unchanged. */
    reset() { lastText = ""; lastAt = -Infinity; },
  };
}
