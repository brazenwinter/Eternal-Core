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
export function pickPage(input: { pin: DockPin; game: boolean; film: boolean; song: boolean; quietMs: number; hands?: boolean }): DockPage {
  const has = { home: true, game: input.game, stremio: input.film, music: input.song } as const;
  // Core 3.5.0 (tour 3, board T34Dock): with a controller here the page is one it can work: the game's, the film's, or Home
  // with its cards (never the lyrics or the idle clock, where nothing can be selected).
  if (input.hands) {
    if (input.pin && input.pin !== "music" && has[input.pin]) return input.pin;
    return input.game ? "game" : input.film ? "stremio" : "home";
  }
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
export function dockShows(input: { on: boolean; monitor: boolean; game: boolean; gatePassed: boolean; taken?: boolean; hands?: boolean }): boolean {
  // Core 3.5.0 (tour 3): a controller moved here shows the dock at once, beside a game too, without waiting for the check.
  return input.on && input.monitor && !input.taken && (!input.game || input.gatePassed || !!input.hands);
}

/** Pure (Core 3.5.0, tour 3, T34Dock "If the monitor can't take it, Core says why"): why a controller can't move to the monitor
 *  now, as a word Rust keeps (dock.rs) and hands back in `Moved.why`; "" when it can. A film opened there takes it (its pause and
 *  time line); a game's lower screen doesn't, and neither does a dock he switched off. */
export function dockRefusal(input: { on: boolean; twoScreens: boolean }): "" | "dockOff" | "twoScreens" {
  if (input.twoScreens) return "twoScreens";
  if (!input.on) return "dockOff";
  return "";
}

/** Pure: whether the dock's window draws its page. During the frame-cost check Rust alone shows and hides it, and it has to
 *  draw while it's up: an empty black window would cost nothing and pass for the real one. */
export function dockDraws(input: { shows: boolean; measuring: boolean; shown: boolean }): boolean {
  return input.measuring ? input.shown : input.shows;
}

/** Core 3.4.0 (his 3.3.0 tour 10 to 12, board M34Dock, signed off 27 Dec): what the dock shows beside a game and in his
 *  hands, sent apart from the feed by DockHands.tsx ("core-dock-extra"), so the feed's own logic stays as it was. */
export type DockExtra = {
  /** The game on the TV's achievements: "31 of 48", the bar, "Last: Lantern Bearer, 8:52 PM". */
  achievements: { unlocked: number; total: number; last: string | null; lastAt: string | null } | null;
  /** Friends online, playing first (two show on the card, the rest when it opens). */
  friends: { key: string; name: string; avatar: string | null; line: string; playing: boolean }[];
  /** The newest notices (one shows on the card, with "N more"). */
  notices: { id: string; title: string; line: string }[];
  /** Open windows: the game on the TV, a film in picture in picture, suspended games. A brings one to the TV. */
  windows: DockWindow[];
  /** While a game starts: its name and art (tour 10: the game's picture, never the store's own window). */
  launch: { name: string; art: string | null } | null;
  /** How far into the song, 0 to 1, for the music card's line. */
  songAt: number | null;
  /** Core 3.5.0 (T34Dock): tonight's game from Live TV's scores, top right of Home ("Pistons at Timberwolves"). */
  tonight?: { title: string; line: string } | null;
  /** Core 3.5.0 (T34Dock): "Start on the TV", three games (Quick Resume first, then the last played). */
  start?: DockStart[];
};
export type DockWindow = { id: string; kind: "game" | "film" | "resume"; name: string; line: string; art: string | null };
export type DockStart = { id: string; name: string; line: string; art: string | null };
export const NO_EXTRA: DockExtra = { achievements: null, friends: [], notices: [], windows: [], launch: null, songAt: null, tonight: null, start: [] };

/** Pure (M34Dock, T34Dock): the dock's focus stops in his hands, page by page. Beside a game: the music, friends and notices
 *  cards, then each open window. Home: the same three cards, then the games to start on the TV. A film: its pause and time
 *  line. Every page a controller can land on has at least one stop, so something is always selected. */
export function dockStops(page: DockPage | "launch", extra: Pick<DockExtra, "windows"> & { start?: DockStart[] }): string[][] {
  const cards = ["music", "friends", "notices"];
  if (page === "game") return [cards, extra.windows.map((window) => `window:${window.id}`)].filter((row) => row.length > 0);
  if (page === "home") return [cards, (extra.start ?? []).map((game) => `start:${game.id}`)].filter((row) => row.length > 0);
  if (page === "stremio") return [["film"]];
  return [];
}

/** Pure (T34Dock, "X Options"): what X offers for the focused stop on Home, as short as its choices. Each id is an action the
 *  main window runs (DockHands.tsx runDockAction). */
export function dockOptions(stop: string, playing: boolean): { id: string; label: string }[] {
  if (stop === "music") return [{ id: "music:toggle", label: playing ? "Pause" : "Play" }, { id: "music:next", label: "Next song" }, { id: "music:previous", label: "Previous song" }];
  if (stop === "friends") return [{ id: "friends:open", label: "Open Friends on the TV" }];
  if (stop === "notices") return [{ id: "notices:open", label: "Open Activities on the TV" }];
  if (stop.startsWith("start:")) {
    const id = stop.slice("start:".length);
    return [{ id: `start:${id}`, label: "Start on the TV" }, { id: `page:${id}`, label: "Open its page on the TV" }];
  }
  if (stop.startsWith("window:")) return [{ id: stop, label: "Bring to the TV" }];
  return [];
}

/** The few fields of a library game "Start on the TV" reads (types.ts Game). */
export type StartGame = { id: string; name: string; installed: boolean; hidden: boolean; kind?: string | null; site?: string | null;
  lastPlayed?: number | null; playtimeMinutes: number };

/** Pure (T34Dock "Start on the TV"): three games, suspended ones first ("In Quick Resume"), then the last played, installed
 *  games only (no apps, nothing hidden, nothing never played). `lastPlayed` is in seconds, `now` in milliseconds.
 *  For the adult slice: this is a place that lists games (Continue playing's kind). */
export function startList<G extends StartGame>(games: readonly G[], suspended: readonly string[], now: number, count = 3): { game: G; line: string }[] {
  const out: { game: G; line: string }[] = [];
  for (const id of suspended) {
    const game = games.find((entry) => entry.id === id);
    if (game && !out.some((item) => item.game.id === id)) out.push({ game, line: "In Quick Resume" });
  }
  const played = games.filter((game) => game.installed && !game.hidden && game.kind !== "app" && !game.site && (game.lastPlayed ?? 0) > 0
    && (game.lastPlayed ?? 0) * 1000 <= now && !out.some((item) => item.game.id === game.id))
    .sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0));
  for (const game of played) out.push({ game, line: playedLine(game.lastPlayed ?? 0, game.playtimeMinutes, now) });
  return out.slice(0, count);
}

/** Pure: "Yesterday, 41 h", "Today, 25 min", "Last week", "Dec 3, 12 h". */
export function playedLine(lastPlayedSeconds: number, minutes: number, now: number): string {
  const startOfDay = (ms: number) => { const day = new Date(ms); day.setHours(0, 0, 0, 0); return day.getTime(); };
  const days = Math.round((startOfDay(now) - startOfDay(lastPlayedSeconds * 1000)) / 86_400_000);
  const when = days <= 0 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? `${days} days ago` : days < 14 ? "Last week"
    : new Date(lastPlayedSeconds * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const time = minutes >= 60 ? `${Math.round(minutes / 60)} h` : minutes > 0 ? `${minutes} min` : "";
  return time ? `${when}, ${time}` : when;
}

/** Pure: where the ring goes from `at` on a press (a row and an index), or null at an edge. Down and up keep the nearest
 *  column. */
export function dockMove(rows: string[][], at: { row: number; col: number }, press: "up" | "down" | "left" | "right"): { row: number; col: number } | null {
  const row = rows[at.row];
  if (!row) return rows.length ? { row: 0, col: 0 } : null;
  if (press === "left") return at.col > 0 ? { row: at.row, col: at.col - 1 } : null;
  if (press === "right") return at.col < row.length - 1 ? { row: at.row, col: at.col + 1 } : null;
  const next = rows[at.row + (press === "down" ? 1 : -1)];
  if (!next) return null;
  const fraction = row.length > 1 ? at.col / (row.length - 1) : 0;
  return { row: at.row + (press === "down" ? 1 : -1), col: Math.round(fraction * (next.length - 1)) };
}

/** Pure (tour 11): whether the dock's speed check runs by itself now: the dock on, beside a game that has drawn for a while,
 *  never checked before, not already tried in this run of Core. */
export const AUTO_CHECK_AFTER_S = 45;
export function autoCheckDue(input: { on: boolean; monitor: boolean; game: boolean; playedSeconds: number | null; measured: boolean; tried: boolean; measuring: boolean; hands?: boolean }): boolean {
  // 3.5.0: never while a controller works the dock (the check hides it for 30 seconds).
  return input.on && input.monitor && input.game && !input.measured && !input.tried && !input.measuring && !input.hands
    && input.playedSeconds != null && input.playedSeconds >= AUTO_CHECK_AFTER_S;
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
