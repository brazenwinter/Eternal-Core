// Core 3.3.0 (S3, boards Tour32Dock, DockLooks, DockBoth): what the dock shows, pure (erasable types only) so rules.test.mjs
// runs it. The main window builds the feed (DockFeed.tsx); the dock's own window draws it (Dock.tsx).

export type DockPage = "home" | "game" | "stremio" | "music" | "idle";
export type DockLook = "core" | "plain" | "game" | "jarvis";
export type DockPin = "" | "home" | "game" | "stremio" | "music";

export type DockSong = { title: string; artist: string; art: string | null; line: string | null; nextLine: string | null; playing: boolean };
export type DockGame = { name: string; art: string | null; fps: number | null; low: number | null; frameMs: number | null; minutes: number | null };
export type DockFilm = { title: string; detail: string | null; left: string | null; ends: string | null; next: string | null; nextIn: string | null };
export type DockResume = { name: string; ago: string };

export type DockFeed = {
  page: DockPage;
  look: DockLook;
  /** A game runs on the TV: no motion beside it, and the clock only ticks. */
  besideGame: boolean;
  reduced: boolean;
  hour12: boolean;
  /** "dim" after 10 minutes with nothing happening, "black" after 30. */
  idle: "awake" | "dim" | "black";
  weather: { temp: string; sky: string } | null;
  resume: DockResume[];
  song: DockSong | null;
  game: DockGame | null;
  film: DockFilm | null;
  /** A TV notice the TV can't show itself (trouble.ts). */
  trouble: { title: string; line: string } | null;
  /** The game look's colour, taken from the last game's art (a CSS colour). */
  tint: string | null;
};

export const DIM_AFTER_MS = 10 * 60_000;
export const BLACK_AFTER_MS = 30 * 60_000;

/** Pure: the page. His pin wins while it has something to show; otherwise the page follows the TV: a game, then a film in
 *  Stremio, then a song, then Home; and after a while with nothing happening, the idle clock. */
export function pickPage(input: { pin: DockPin; game: boolean; film: boolean; song: boolean; quietMs: number }): DockPage {
  const has = { home: true, game: input.game, stremio: input.film, music: input.song } as const;
  if (input.pin && has[input.pin]) return input.pin;
  if (input.game) return "game";
  if (input.film) return "stremio";
  if (input.song) return "music";
  return input.quietMs >= DIM_AFTER_MS ? "idle" : "home";
}

/** Pure: how far into idle. Beside a game or a film nothing dims. */
export function idleStage(page: DockPage, quietMs: number): DockFeed["idle"] {
  if (page !== "idle") return "awake";
  return quietMs >= BLACK_AFTER_MS ? "black" : "dim";
}

/** Pure: "31 min left", "1 h 4 min left". */
export function timeLeft(position: number | undefined, duration: number | undefined): string | null {
  if (!duration || duration <= 0 || position == null) return null;
  const minutes = Math.max(0, Math.round((duration - position) / 60));
  if (minutes < 60) return `${minutes} min left`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min left`;
}

/** Pure: "Ends at 10:12 PM" (or 22:12), from now. */
export function endsAt(position: number | undefined, duration: number | undefined, now: Date, hour12: boolean): string | null {
  if (!duration || duration <= 0 || position == null) return null;
  const end = new Date(now.getTime() + Math.max(0, duration - position) * 1000);
  return `Ends at ${clockText(end, hour12)}`;
}

/** Pure: "9:41" or "9:41 PM" or "21:41". `suffix` false leaves the AM/PM off (the big clock). */
export function clockText(at: Date, hour12: boolean, suffix = true): string {
  const h = at.getHours(), m = String(at.getMinutes()).padStart(2, "0");
  if (!hour12) return `${String(h).padStart(2, "0")}:${m}`;
  const h12 = h % 12 || 12;
  return suffix ? `${h12}:${m} ${h < 12 ? "AM" : "PM"}` : `${h12}:${m}`;
}

/** Pure: the frame line under the FPS: "Steady · 1% low 98 · 8.5 ms". */
export function frameLine(fps: number | null, low: number | null, frameMs: number | null): string | null {
  if (fps == null || fps <= 0) return null;
  const steady = low != null && low > 0 && low / fps >= 0.8;
  return [steady ? "Steady" : "Uneven", low != null && low > 0 ? `1% low ${Math.round(low)}` : null, frameMs ? `${frameMs.toFixed(1)} ms` : null]
    .filter(Boolean).join(" · ");
}

/** Pure: "Playing · 1 h 12 min". */
export function playingFor(minutes: number | null): string {
  if (minutes == null) return "Playing";
  return minutes < 60 ? `Playing · ${minutes} min` : `Playing · ${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** Pure: the dock's page in a word, for the Screens card ("Home"). */
export function dockWord(page: DockPage, pinned: boolean): string {
  const word = { home: "Home", game: "Game", stremio: "Stremio", music: "Music", idle: "Idle" }[page];
  return pinned ? `${word} (pinned)` : word;
}

/** Pure: whether the dock shows at all. Off by his switch, without the monitor, beside a game until the check passed, and
 *  while the monitor shows something else (`taken`: a game or a film opened there, or a game's lower screen), so the dock is
 *  never drawn under it, nor comes up over it. */
export function dockShows(input: { on: boolean; monitor: boolean; game: boolean; gatePassed: boolean; taken?: boolean }): boolean {
  return input.on && input.monitor && !input.taken && (!input.game || input.gatePassed);
}

/** Pure: whether the dock's window draws its page. During the frame-cost check Rust alone shows and hides it, and it has to
 *  draw while it's up: an empty black window would cost nothing and pass for the real one. */
export function dockDraws(input: { shows: boolean; measuring: boolean; shown: boolean }): boolean {
  return input.measuring ? input.shown : input.shows;
}

/** A TV notice stays on the dock this long: nothing else tells Core that he has seen it. */
export const TROUBLE_MS = 60_000;
export function troubleShows(at: number | undefined, now: number): boolean { return at != null && now - at < TROUBLE_MS; }

/** Pure: the Screens card's line about the check. */
export function gateLine(gate: { passed: boolean; cost: number | null | undefined } | null): string {
  if (!gate || gate.cost == null) return "Off beside games until Core checks it on your PC";
  const cost = `${Math.max(0, gate.cost).toFixed(1)}%`;
  return gate.passed ? `Beside games: costs ${cost} of a frame` : `Off beside games: it cost ${cost}`;
}

/** Pure: a colour for the game look from the art's average colour, kept dark enough for white text. */
export function tintFrom(r: number, g: number, b: number): string {
  const scale = Math.min(1, 90 / Math.max(1, Math.max(r, g, b)));
  return `rgb(${Math.round(r * scale)} ${Math.round(g * scale)} ${Math.round(b * scale)})`;
}

/** Pure: two feeds that would draw the same (the main window sends only changes, at most once a second). */
export function sameFeed(a: DockFeed | null, b: DockFeed): boolean { return !!a && JSON.stringify(a) === JSON.stringify(b); }
