// Core 1.3.0: artwork for RomM server tiles from Aster's own emulation catalog, by title and console, the
// way Aster finds art for the games it scans. RomM's own cover pictures need the server's sign-in, so they
// never load on a tile; IGDB's public cover (from the server's listing) stays as the fallback.
// Lookups run one at a time, console by console (Aster keeps two consoles' search index warm), and the
// answers are kept between sessions.
// 2.0.0 (1.4.0 tour: "the plain background before installing is bad"): every server title also gets the catalog's
// background and logo at library sync, installed or not, fetched in one pass for all of them (catalog_art in
// src-tauri/src/eternal/boxart.rs), so a game's page looks the same before and after it's installed.
import { searchEmulationMetadata } from "../../asterApi";

const KEY = "core.romm.art.v1";
type Saved = Record<string, string[]>;

function load(): Saved {
  try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Saved; } catch { return {}; }
}
const saved: Saved = load();
let saveTimer = 0;
function save() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* full storage: lookups just run again */ }
  }, 2000);
}

/** A title as the catalog compares it: lower case, no accents, punctuation or leading "The". */
export function artKey(name: string) {
  return name.toLowerCase().normalize("NFD").replace(/\p{Mark}/gu, "").replace(/^the\s+/, "").replace(/[^a-z0-9]+/g, "");
}

const cacheKey = (console: string, title: string) => `${console}|${artKey(title)}`;

// 2.0.0: the catalog id each title matched, and its background and logo.
// v2 (2.4.0, his yes to Q5): asked once more so every title takes the catalog's covers in rating-free order (below).
const EXTRA_KEY = "core.romm.art.extra.v2";
type Extra = { id: number; hero?: string[]; logo?: string[] };
function loadExtra(): Record<string, Extra> {
  try { return JSON.parse(localStorage.getItem(EXTRA_KEY) ?? "{}") as Record<string, Extra>; } catch { return {}; }
}
const extra = loadExtra();
let extraTimer = 0;
function saveExtra() {
  window.clearTimeout(extraTimer);
  extraTimer = window.setTimeout(() => {
    try { localStorage.setItem(EXTRA_KEY, JSON.stringify(extra)); } catch { /* full storage: fetched again */ }
  }, 2000);
}

/** The catalog's backgrounds and logos for a server title, once fetched. */
export function knownExtraArt(console: string, title: string): { hero: string[]; logo: string[] } {
  const entry = extra[cacheKey(console, title)];
  return { hero: entry?.hero ?? [], logo: entry?.logo ?? [] };
}

let extrasRunning = false;
/** One pass over the catalog for every matched title still without its background and logo. */
async function fetchExtras() {
  if (extrasRunning) return;
  const wanted = Object.entries(extra).filter(([, entry]) => entry.id > 0 && !entry.hero);
  if (!wanted.length) return;
  extrasRunning = true;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const items = wanted.map(([key, entry]) => [key.split("|")[0], entry.id] as [string, number]);
    const answers = await invoke<{ console: string; id: number; covers: string[]; backgrounds: string[]; logos: string[] }[]>("plugin:eternal|catalog_art", { items });
    const byId = new Map(answers.map((answer) => [`${answer.console}#${answer.id}`, answer]));
    for (const [key, entry] of wanted) {
      const answer = byId.get(`${key.split("|")[0]}#${entry.id}`);
      entry.hero = answer?.backgrounds ?? [];
      entry.logo = answer?.logos ?? [];
      // 2.4.0: the catalog's covers in Rust's order (his box art region, then World, then Japan's small CERO corner,
      // Europe's big PEGI or USK square last) replace the search's own order, which often put a German scan first.
      if (answer?.covers.length) saved[key] = answer.covers;
    }
    saveExtra();
    save();
    listener?.();
  } catch (error) {
    console.warn("[core] romm artwork (backgrounds and logos)", error);
  } finally {
    extrasRunning = false;
  }
}

/** 2.1.0: the catalog game a server title matched (its page's facts come from it), or undefined. */
export function catalogIdOf(console: string, title: string): number | undefined {
  const id = extra[cacheKey(console, title)]?.id;
  return id && id > 0 ? id : undefined;
}

/** Covers already known for a game: the catalog's, an empty list when it has none, undefined when not asked yet. */
export function knownArt(console: string, title: string): string[] | undefined {
  return saved[cacheKey(console, title)];
}

const queue: { console: string; title: string }[] = [];
const queued = new Set<string>();
let running = false;
let listener: (() => void) | undefined;

/** Asks the catalog for these games' covers; `changed` runs as answers arrive (at most every few games). */
export function requestArt(games: { console: string; title: string }[], changed: () => void) {
  listener = changed;
  for (const game of games) {
    const key = cacheKey(game.console, game.title);
    // 2.0.0: a title from before 2.0.0 (cover known, no catalog id) is looked up once more for its background and logo.
    if ((key in saved && key in extra) || queued.has(key)) continue;
    queued.add(key);
    queue.push(game);
  }
  // One console after another, so the catalog's search index isn't rebuilt for every game.
  queue.sort((a, b) => a.console.localeCompare(b.console));
  if (!running && queue.length) void work();
  else if (!running) void fetchExtras();
}

async function work() {
  running = true;
  let since = 0, done = 0;
  while (queue.length) {
    const { console: platform, title } = queue.shift()!;
    const key = cacheKey(platform, title);
    try {
      const hits = await searchEmulationMetadata(platform, title);
      const wanted = artKey(title);
      // The same title, else one that starts with it ("Metroid Prime" for "Metroid Prime (v2)"); never a guess.
      const hit = hits.find((entry) => artKey(entry.title) === wanted)
        ?? hits.find((entry) => artKey(entry.title).startsWith(wanted) && wanted.length >= 6);
      saved[key] = hit?.covers.filter((url) => /^https:\/\//.test(url)).slice(0, 3) ?? [];
      extra[key] = extra[key]?.id === hit?.id && hit?.id ? extra[key] : { id: hit?.id ?? 0, ...(hit?.id ? {} : { hero: [], logo: [] }) };
    } catch (error) {
      // The catalog isn't there yet (first start offline): try again next session.
      console.warn("[core] romm artwork", error);
      queue.length = 0;
      queued.clear();
      break;
    }
    queued.delete(key);
    save();
    done++;
    if (++since >= 6 && queue.length) { since = 0; listener?.(); }
  }
  running = false;
  // The tiles redraw with what arrived (never when nothing did, so this can't loop with publish()).
  if (done) listener?.();
  saveExtra();
  void fetchExtras();
}
