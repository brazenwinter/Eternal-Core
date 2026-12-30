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
  /** Core 4.0.0 (M40Page, M40Strip): the size he picked (setting dockScale, 1 at first), his three X settings, the game on the
   *  TV (its id, never for an adult game), the page he used last in it, and a page he keeps (X › Keep this page here). The
   *  dock's window keeps no settings of its own, so they come with the feed. */
  scale?: number;
  news?: "strip" | "card" | "off";
  chat?: "direct" | "all" | "off";
  firstPage?: DockFirst;
  gameId?: string | null;
  lastPage?: string | null;
  kept?: string | null;
};
export type DockFirst = "last" | "achievements" | "guide";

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
  // 4.0.0 review: a song alone (its words line by line) is all music card: Left and Right skip and A pauses there too, since
  // L1 and R1 no longer skip songs on the monitor.
  if (page === "music") return [["music"]];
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

// ---------------------------------------------------------------------------------------------------------------------------
// Core 4.0.0 (boards M40Page, M40Strip, T35Monitor; his yes of 29 Dec): the monitor as pages with marks along the top. The
// host (Dock.tsx) owns L1/R1 (pages), B (back to Now), X (the keep-this-page sheet) and Home twice; every other press goes to
// the page first (pages/contract.ts).

/** The marks in order: now 0, friends 10, notices 20, achievements 30, guide 40, controller 50, gauges 60; follow and setup
 *  (100 and up) are never marks. Each page's own `shows` decides (Gauges only with data). */
export function dockMarks<P extends { id: string; order: number; shows: (context: { besideGame: boolean; hasData: boolean; film: boolean }) => boolean }>(
  pages: readonly P[], context: { besideGame: boolean; film: boolean }, hasData: (id: string) => boolean): string[] {
  return [...pages].filter((page) => page.order < 100 && page.shows({ ...context, hasData: hasData(page.id) }))
    .sort((a, b) => a.order - b.order).map((page) => page.id);
}

/** Pure: L1 (-1) or R1 (+1) from a mark, round the ends. A page that isn't a mark (any more) starts from Now. */
export function stepMark(marks: readonly string[], current: string, side: number): string {
  if (!marks.length) return current;
  const at = marks.indexOf(current);
  if (at < 0) return marks[0];
  return marks[(at + (side < 0 ? -1 : 1) + marks.length) % marks.length];
}

/** Pure (his yes, 29 Dec): on the monitor L1 and R1 move between pages and never skip songs; Left and Right on the music card
 *  do. The action the main window runs (DockHands.tsx), or null. */
export function musicPress(press: string, onMusicCard: boolean): "music:previous" | "music:next" | "music:toggle" | null {
  if (!onMusicCard) return null;
  if (press === "left") return "music:previous";
  if (press === "right") return "music:next";
  if (press === "a") return "music:toggle";
  return null;
}

/** Pure (M40Strip "First page"): the page a game opens on. "Last used": what he used last in that game, else achievements when
 *  the game has ones he can miss, else the guide; "Achievements" and "Guides" go there when the page is there. Else Now. */
export function firstPage(input: { setting: DockFirst; last: string | null | undefined; marks: readonly string[]; missable: boolean }): string {
  const has = (id: string | null | undefined): id is string => !!id && input.marks.includes(id);
  if (input.setting === "achievements" && has("achievements")) return "achievements";
  if (input.setting === "guide" && has("guide")) return "guide";
  if (input.setting === "last") {
    if (has(input.last)) return input.last;
    if (input.missable && has("achievements")) return "achievements";
    if (has("guide")) return "guide";
  }
  return "now";
}

/** Whether a page's data says the game has achievements he can miss (play's achievements page: a `missable` list, or a
 *  `hasMissable` flag). Anything else counts as none. */
export function dataHasMissable(data: unknown): boolean {
  if (!data || typeof data !== "object") return false;
  const value = data as { missable?: unknown; hasMissable?: unknown };
  return value.hasMissable === true || (Array.isArray(value.missable) && value.missable.length > 0);
}

/** The monitor's light from the room slice (channel "core-dock-room"): dark during a film, dimmed, and the dark layer's
 *  strength when the monitor doesn't answer over the cable. */
export type DockRoom = { dark: boolean; dimmed: boolean; overlay: number };

/** Pure (M40Light): what the host draws. A page he keeps wins over a film's darkness: it stays, dimmed. */
export function roomLook(room: Partial<DockRoom> | null | undefined, kept: boolean): { black: boolean; dimmed: boolean; overlay: number } {
  const overlay = Math.min(1, Math.max(0, Number(room?.overlay) || 0));
  if (room?.dark && !kept) return { black: true, dimmed: false, overlay };
  return { black: false, dimmed: !!room?.dark || !!room?.dimmed, overlay };
}

/** Pure (M40Strip): nothing he opened is showing, so a full card may cover the page. Now with a game, Home, music or the idle
 *  clock is "nothing open"; a film, a kept page and every other page are open. */
export function nothingOpen(input: { page: string; feedPage: DockPage | "launch" | ""; kept: string | null | undefined }): boolean {
  return input.page === "now" && !input.kept && input.feedPage !== "stremio" && input.feedPage !== "launch";
}

/** A friend on the monitor's Friends page (board T35Monitor). `message`: Core can send them a message from here (Steam's chat,
 *  Xbox messages when they're on); `join`: their game lets him join (Core reads no such sign today, so it stays false). */
export type DockFriendNet = "steam" | "xbox" | "discord";
export type DockFriend = { key: string; net: DockFriendNet; name: string; avatar: string | null; line: string; playing: boolean;
  message: boolean; join: boolean };
export type DockFriendsData = {
  friends: DockFriend[];
  /** Other chat waiting: a dot on the Friends mark. */
  dot: boolean;
  /** The last message sent from the monitor ("Sent"), or why it wasn't. */
  sent: { key: string; ok: boolean; text: string; at: number } | null;
  /** "Say it": the friend being listened for, and the words heard (waiting for "Send it"). */
  listening: string | null;
  heard: { key: string; text: string } | null;
};
export const NO_FRIENDS: DockFriendsData = { friends: [], dot: false, sent: null, listening: null, heard: null };

/** Pure: "On Steam". */
export function netLine(net: DockFriendNet): string { return net === "steam" ? "On Steam" : net === "xbox" ? "On Xbox" : "On Discord"; }

/** Pure (T35Monitor): what he can do with a friend, in order: Message, Join on the TV (only when their game allows it), Open on
 *  the TV. A network with no way to send from here offers only Open on the TV. */
export function friendActs(friend: Pick<DockFriend, "message" | "join">): ("message" | "join" | "open")[] {
  return [...(friend.message ? ["message" as const] : []), ...(friend.join ? ["join" as const] : []), "open"];
}
export const ACT_LABELS = { message: "Message", join: "Join on the TV", open: "Open on the TV" } as const;

/** T35Monitor's quick replies, then speaking and typing. */
export const DOCK_QUICK_REPLIES = ["On my way", "Give me 10 min", "Not tonight"] as const;

/** Pure: playing first, then by name; at most twelve. */
export function friendOrder<F extends { name: string; playing: boolean }>(friends: readonly F[], most = 12): F[] {
  return [...friends].sort((a, b) => Number(b.playing) - Number(a.playing) || a.name.localeCompare(b.name)).slice(0, most);
}

/** Pure: the first row of a window of `size` rows that keeps row `at` in sight. */
export function windowStart(at: number, start: number, size: number, count: number): number {
  if (count <= size) return 0;
  if (at < start) return at;
  if (at >= start + size) return at - size + 1;
  return Math.min(start, count - size);
}

/** A notice on the monitor's Notices page: A does it. */
export type DockNoticeAct = "start" | "answer" | "see" | "watch" | "open";
export type DockNotice = { id: string; title: string; line: string; act: DockNoticeAct; word: string; friend: string | null; gameId: string | null };
export type DockNoticesData = { notices: DockNotice[] };
export const NO_NOTICES: DockNoticesData = { notices: [] };

/** Pure (T35Monitor): what A does with a notice, from what Core knows of it. A finished install starts the game, a message is
 *  answered here, an achievement is seen here, a game on TV is watched; anything else opens Activities on the TV. */
export function noticeAct(notice: { category: string; media?: { kind?: string; gameId?: string; eventId?: string; brand?: string } | null; tone?: string }):
  { act: DockNoticeAct; word: string } {
  const kind = notice.media?.kind;
  if (kind === "message" || kind === "invite") return { act: "answer", word: "Answer" };
  if (notice.category === "achievements" || kind === "achievement") return { act: "see", word: "See it" };
  if (notice.category === "installs" && notice.media?.gameId && notice.tone !== "warn") return { act: "start", word: "Start it" };
  if (notice.media?.brand === "livetv" || /^(score|game):/.test(notice.media?.eventId ?? "")) return { act: "watch", word: "Watch" };
  return { act: "open", word: "See it" };
}

/** Pure (M40Page): the stops on Now in his hands. Beside a game: the music card, then (Down) the open windows. With no game:
 *  the music card, then the three games to start. A film: its pause and time line. A song alone: the music card. */
export function nowStops(page: DockPage | "launch" | "", windows: readonly { id: string }[], start: readonly { id: string }[]): string[][] {
  if (page === "game") return [["music"], windows.map((window) => `window:${window.id}`)].filter((row) => row.length > 0);
  if (page === "home") return [["music"], start.map((game) => `start:${game.id}`)].filter((row) => row.length > 0);
  if (page === "stremio") return [["film"]];
  // 4.0.0 review: a song alone (its words line by line) is all music card: Left and Right skip and A pauses there too, since
  // L1 and R1 no longer skip songs on the monitor.
  if (page === "music") return [["music"]];
  return [];
}

/** Pure (M40Strip X sheet): the next value of one of his three settings, round. */
export const NEWS_CHOICES = ["strip", "card", "off"] as const;
export const CHAT_CHOICES = ["direct", "all", "off"] as const;
export const FIRST_CHOICES = ["last", "achievements", "guide"] as const;
export function nextChoice<T extends string>(choices: readonly T[], current: T | undefined): T {
  const at = current ? choices.indexOf(current) : -1;
  return choices[(at + 1) % choices.length];
}
export const NEWS_WORDS: Record<(typeof NEWS_CHOICES)[number], string> = { strip: "In the strip", card: "As a full card", off: "Off" };
export const CHAT_WORDS: Record<(typeof CHAT_CHOICES)[number], string> = { direct: "Messages to you", all: "All chat", off: "Off" };
export const FIRST_WORDS: Record<(typeof FIRST_CHOICES)[number], string> = { last: "Last used", achievements: "Achievements", guide: "Guides" };
