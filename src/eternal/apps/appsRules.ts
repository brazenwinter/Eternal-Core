// Core 2.3.0 (2.2.0 tour, board T22Apps): the Apps page's sections and the small rules behind them. A leaf with no
// imports, so node's test runner reads it as it is (src/eternal/apps/appsRules.test.mjs).

export type AppSection = "recent" | "pinned" | "media" | "music" | "chat" | "browsers" | "tools" | "store";

/** The sections in the bar, in the board's order. */
export const APP_SECTIONS: readonly AppSection[] = ["recent", "pinned", "media", "music", "chat", "browsers", "tools", "store"];

/** What an app is known by: its name, the site it opens, its install folder. */
export type AppFacts = { name: string; site?: string | null; installDir?: string | null; tool?: boolean };

const MUSIC = /(spotify|youtube music|music\.youtube|apple music|itunes|tidal|deezer|amazon music|soundcloud|pandora|qobuz|foobar|winamp|musicbee|audacious|plexamp|last\.fm)/i;
const MEDIA = /(netflix|youtube|plex|disney|prime video|primevideo|crunchyroll|twitch|vlc|hulu|\bmax\b|hbo|paramount|peacock|apple tv|kodi|jellyfin|emby|stremio|mpc-hc|mpc-be|mpv|pluto|tubi|funimation|dazn|espn|sling|fubo|media player|movies|films)/i;
const CHAT = /\b(discord|signal|whatsapp|telegram|slack|teams|messenger|zoom|skype|element|guilded|mumble|teamspeak|wechat|line|viber)\b/i;
const BROWSER = /\b(chrome|edge|firefox|brave|opera|opera gx|vivaldi|arc|safari|tor browser|librewolf|waterfox|chromium|zen browser|floorp)\b/i;
const TOOLS = /(wallpaper engine|lossless scaling|steamvr|steam link|obs|afterburner|rivatuner|virtual desktop|soundpad|displayfusion|ds4windows|hidhide|playnite|launchbox|retroarch|blender|nvidia|geforce|amd software|radeon|armoury|icue|synapse|g hub|logitech|steelseries|ccleaner|7-zip|winrar|notepad|terminal|powertoys|task manager|control panel|settings|calculator)/i;

/** Which section an app belongs to besides Recent (and Pinned): the first that fits, Media's video sites after Music. */
export function sectionOf(app: AppFacts): AppSection | null {
  const text = `${app.name} ${app.site ?? ""}`;
  if (app.tool) return "tools";
  if (MUSIC.test(text)) return "music";
  if (CHAT.test(text)) return "chat";
  if (BROWSER.test(text) && !app.site) return "browsers";
  if (MEDIA.test(text)) return "media";
  if (TOOLS.test(text)) return "tools";
  if (isStoreApp(app)) return "store";
  return null;
}

/** A Microsoft Store app lives under Program Files\WindowsApps. */
export function isStoreApp(app: AppFacts): boolean {
  return !!app.installDir && /[\\/]windowsapps[\\/]/i.test(app.installDir);
}

/** The apps of one section, in its order: Recent by last used, Pinned in the order pinned, the rest by last used too. */
export function appsIn<T extends AppFacts & { id: string; lastPlayed?: number | null }>(section: AppSection, apps: readonly T[],
  pins: readonly string[], moved: Readonly<Record<string, string>> = {}): T[] {
  const byUse = [...apps].sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0) || a.name.localeCompare(b.name));
  if (section === "recent") return byUse.filter((app) => !app.tool);
  if (section === "pinned") return pins.map((id) => apps.find((app) => app.id === id)).filter((app): app is T => !!app);
  return byUse.filter((app) => placedIn(app, moved) === section);
}

/** Core 3.0.0 (Tour25Apps, X › Move to section): the sections an app can be moved to by hand (Recent and Pinned aren't places). */
export const MOVABLE_SECTIONS: readonly AppSection[] = ["media", "music", "chat", "browsers", "tools", "store"];

/** An app's section: where he moved it, if he did (and it's still a section), else the one its name fits. */
export function placedIn(app: AppFacts & { id: string }, moved: Readonly<Record<string, string>> = {}): AppSection | null {
  const chosen = moved[app.id];
  return chosen && (MOVABLE_SECTIONS as readonly string[]).includes(chosen) ? chosen as AppSection : sectionOf(app);
}

/** The moved-apps record after moving `id` to `section`; back to Core's own pick drops the entry, so it follows the name again. */
export function moveApp(moved: Readonly<Record<string, string>>, app: AppFacts & { id: string }, section: AppSection): Record<string, string> {
  const next = { ...moved };
  if (sectionOf(app) === section) delete next[app.id]; else next[app.id] = section;
  return next;
}

/** The sections worth showing: Recent always (it holds Add app), the others only with something in them. */
export function shownSections(counts: Partial<Record<AppSection, number>>): AppSection[] {
  return APP_SECTIONS.filter((section) => section === "recent" || (counts[section] ?? 0) > 0);
}

/** Pin or unpin: a new list, the newest pin last; never the same id twice. */
export function togglePin(pins: readonly string[], id: string): string[] {
  return pins.includes(id) ? pins.filter((entry) => entry !== id) : [...pins, id];
}

/** Core 2.5.0 (board T24Apps): the grid. Six across, two rows in view. */
export const GRID_COLS = 6;
export const GRID_ROWS = 2;

/** The next place in the grid, `cols` across, read left to right; left and right stop at a row's ends, Down from a row
 *  over a short last row lands on its last place. "edge" when there's nowhere to go that way. */
export function gridStep(at: number, count: number, cols: number, move: "up" | "down" | "left" | "right"): number | "edge" {
  if (count <= 0) return "edge";
  const row = Math.floor(at / cols);
  const lastRow = Math.floor((count - 1) / cols);
  if (move === "up") return row > 0 ? at - cols : "edge";
  if (move === "down") return row < lastRow ? Math.min(at + cols, count - 1) : "edge";
  const next = at + (move === "left" ? -1 : 1);
  return next < 0 || next >= count || Math.floor(next / cols) !== row ? "edge" : next;
}

/** The first row in view: the two rows hold the focused one (a long section slides a row at a time). */
export function firstRowShown(at: number, count: number, cols = GRID_COLS, rows = GRID_ROWS): number {
  const lastRow = Math.max(0, Math.floor((count - 1) / cols));
  const row = Math.floor(Math.max(0, at) / cols);
  return Math.max(0, Math.min(row - rows + 1 < 0 ? 0 : row - rows + 1, lastRow - rows + 1));
}

/** Core 3.0.0 (2.5.0 tour L8, board Tour25Apps): the 2.0 to 2.2 stage is back, so one shelf of square tiles, 184 px (11.5 rem)
 *  with 24 px gaps, the focused tile first at the left edge and grown to 200 px, the one before it peeking in at 40%. */
export const SHELF_TILE_REM = 11.5;
export const SHELF_GAP_REM = 1.5;
export const SHELF_FOCUS_SCALE = 200 / 184;

/** Where tile `n` sits on the shelf with tile `at` focused: its offset in rem from the page's left gutter, its scale and its
 *  opacity. Tiles further left than the peeking one, or past `viewRem` on the right, fade out and stay put for the next move. */
export function shelfSlot(n: number, at: number, viewRem = 120): { x: number; scale: number; opacity: number; nearby: boolean } {
  const step = SHELF_TILE_REM + SHELF_GAP_REM;
  const grow = SHELF_TILE_REM * (SHELF_FOCUS_SCALE - 1);
  const x = (n - at) * step + (n > at ? grow : 0);
  const hidden = n < at - 1 || x > viewRem;
  return { x, scale: n === at ? SHELF_FOCUS_SCALE : 1, opacity: hidden ? 0 : n === at - 1 ? .4 : 1, nearby: n >= at - 1 && x <= viewRem + step };
}

/** Left and right along the one shelf; "edge" at either end. Up and Down have nowhere to go on the stage. */
export function shelfStep(at: number, count: number, move: "up" | "down" | "left" | "right"): number | "edge" {
  if (count <= 0 || move === "up" || move === "down") return "edge";
  const next = at + (move === "left" ? -1 : 1);
  return next < 0 || next >= count ? "edge" : next;
}
