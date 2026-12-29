// Core 3.4.0 (drawings 1 to 9, M33Coming to M33Motion; signed off 25 Dec): new games get celebrated the way old ones already
// are. These are the pure rules behind Coming up, Launch night, the first launch, Series you love, PC ports, achievements in
// ports, Workshop items and the Steam Frame hand-over: no React, no value imports, so node's test runner loads them as they
// are (rules.test.mjs).

// ---- Dates: only what Steam gives ----------------------------------------------------------------------------------------

/** How precisely Steam names a release: a day, a month, a quarter (shown as a season), a year, or nothing yet. */
export type Precision = "day" | "month" | "quarter" | "year" | "none";

export type Release = { precision: Precision; /** Local midnight of the day, or the first day of the month, quarter or year. */ at: number | null;
  /** The exact moment it unlocks, when Steam gives one (unix ms). Only with "day". */ exact?: number | null };

/** From the store's `coming:<label>` tag ("2026-07-15", "2026-07", "Q3 2026", "2026") and, when Rust read it, the unlock time. */
export function releaseOf(label: string | null | undefined, exactSeconds?: number | null): Release {
  if (!label) return { precision: "none", at: null };
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(label);
  if (day) {
    const at = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).getTime();
    return { precision: "day", at, exact: exactSeconds && exactSeconds > 0 ? exactSeconds * 1000 : null };
  }
  const month = /^(\d{4})-(\d{2})$/.exec(label);
  if (month) return { precision: "month", at: new Date(Number(month[1]), Number(month[2]) - 1, 1).getTime() };
  const quarter = /^Q([1-4]) (\d{4})$/.exec(label);
  if (quarter) return { precision: "quarter", at: new Date(Number(quarter[2]), (Number(quarter[1]) - 1) * 3, 1).getTime() };
  const year = /^(\d{4})$/.exec(label);
  if (year) return { precision: "year", at: new Date(Number(year[1]), 0, 1).getTime() };
  return { precision: "none", at: null };
}

/** The season a quarter falls in, as the drawing names it (northern seasons, by the quarter's middle month). */
export function seasonOf(at: number): string {
  const month = new Date(at).getMonth();
  return month < 3 ? "Winter" : month < 6 ? "Spring" : month < 9 ? "Summer" : "Fall";
}

/** The moment a countdown counts to: the unlock time Steam gives, else the day's local midnight. Null without a real day. */
export function countdownTarget(release: Release): number | null {
  if (release.precision !== "day" || release.at == null) return null;
  return release.exact ?? release.at;
}

/** Days, hours and minutes left (never negative), as the hero's three numbers. */
export function countdownParts(target: number, now: number): { days: number; hours: number; minutes: number } {
  const left = Math.max(0, target - now);
  const minutes = Math.floor(left / 60_000);
  return { days: Math.floor(minutes / 1440), hours: Math.floor((minutes % 1440) / 60), minutes: minutes % 60 };
}

/** Whole local days from today to that day ("6 days", "Tomorrow", "Today"). */
export function daysUntil(at: number, now: number): number {
  const start = (time: number) => { const date = new Date(time); return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(); };
  return Math.round((start(at) - start(now)) / 86_400_000);
}

export function sameLocalDay(a: number, b: number): boolean { return daysUntil(a, b) === 0; }

// ---- Coming up: who's on the page, and in what order ---------------------------------------------------------------------

export type Why = "wishlist" | "series" | "big" | "followed";
export type Upcoming = { id: string; appid?: number; name: string; why: Why; release: Release; owned?: boolean };

const WHY_ORDER: Record<Why, number> = { wishlist: 0, followed: 1, series: 2, big: 3 };

/**
 * The page's list (board M33Coming): his wishlist first, then games he follows, then series he plays, then big names; a game
 * he said "Not for me" to never comes back, and nothing out already. Dated games go on the line by date; games with only a
 * month, a season or a year wait in "No day yet" in date order, then the rest.
 */
export function comingList<T extends Upcoming>(all: readonly T[], notForMe: ReadonlySet<string>, now: number): { dated: T[]; later: T[] } {
  const seen = new Map<string, T>();
  for (const entry of all) {
    if (notForMe.has(entry.id)) continue;
    const kept = seen.get(entry.id);
    if (!kept || WHY_ORDER[entry.why] < WHY_ORDER[kept.why]) seen.set(entry.id, entry);
  }
  const live = [...seen.values()].filter((entry) => {
    const end = periodEnd(entry.release);
    return end == null || daysUntil(end, now) >= 0;
  });
  const dated = live.filter((entry) => entry.release.precision === "day")
    .sort((a, b) => (countdownTarget(a.release) ?? 0) - (countdownTarget(b.release) ?? 0) || WHY_ORDER[a.why] - WHY_ORDER[b.why]);
  const later = live.filter((entry) => entry.release.precision !== "day")
    .sort((a, b) => (periodEnd(a.release) ?? Infinity) - (periodEnd(b.release) ?? Infinity) || WHY_ORDER[a.why] - WHY_ORDER[b.why]);
  return { dated, later };
}

/** The last moment a release could still be ahead: its day, or the last day of its month, quarter or year. */
export function periodEnd(release: Release): number | null {
  if (release.at == null || release.precision === "none") return null;
  if (release.precision === "day") return countdownTarget(release);
  const date = new Date(release.at);
  const months = release.precision === "month" ? 1 : release.precision === "quarter" ? 3 : 12;
  return new Date(date.getFullYear(), date.getMonth() + months, 0).getTime();
}

/** "Hollow Choir, March", "Paper Kingdom II, spring", "Sky Ledger, 2027": the "No day yet" line. */
export function laterText(name: string, release: Release, monthName: (at: number) => string): string {
  if (release.at == null || release.precision === "none") return name;
  if (release.precision === "month") return `${name}, ${monthName(release.at)}`;
  if (release.precision === "quarter") return `${name}, ${seasonOf(release.at).toLowerCase()}`;
  return `${name}, ${new Date(release.at).getFullYear()}`;
}

/** The hero's kicker: why this game is on the page. */
export const WHY_LINE: Record<Why, string> = { wishlist: "On your wishlist", followed: "You follow it", series: "Next in a series you play", big: "Coming soon on Steam" };

// ---- Launch night ---------------------------------------------------------------------------------------------------------

/** Steam's own word for an owned game that can be preloaded (`appinfo › common › releasestate`). */
export const PRELOAD_STATES = new Set(["preloadonly"]);
/** How often the local cache is looked at for a new preload (the drawing: "Core looks every hour"). */
export const PRELOAD_LOOK_MS = 60 * 60_000;
/** The last hour: the thin line under the clock, on every page. */
export const LAST_HOUR_MS = 60 * 60_000;

export type LaunchCandidate = { id: string; name: string; owned: boolean; followed: boolean; target: number | null };

/**
 * The game Home wears today (board M33Launch): only one he owns or follows, out today, not turned off today, and never over
 * Christmas ("Christmas wins over both, as it does today"). Two on one day: the one he owns wins, then the earlier.
 */
export function launchDayGame<T extends LaunchCandidate>(games: readonly T[], now: number, opts: { christmas: boolean; notToday: ReadonlySet<string> }): T | null {
  if (opts.christmas) return null;
  const today = games.filter((game) => (game.owned || game.followed) && game.target != null && sameLocalDay(game.target, now)
    && game.target <= now && !opts.notToday.has(game.id));
  today.sort((a, b) => Number(b.owned) - Number(a.owned) || (a.target ?? 0) - (b.target ?? 0));
  return today[0] ?? null;
}

/** The game in its last hour, if any, with how much of the hour has gone (0 to 1) and the minutes left. */
export function lastHour<T extends LaunchCandidate>(games: readonly T[], now: number): { game: T; filled: number; minutes: number } | null {
  const near = games.filter((game) => (game.owned || game.followed) && game.target != null && game.target > now && game.target - now <= LAST_HOUR_MS)
    .sort((a, b) => (a.target ?? 0) - (b.target ?? 0) || Number(b.owned) - Number(a.owned));
  const game = near[0];
  if (!game || game.target == null) return null;
  const left = game.target - now;
  return { game, filled: Math.min(1, Math.max(0, 1 - left / LAST_HOUR_MS)), minutes: Math.max(1, Math.ceil(left / 60_000)) };
}

/** "Ready for Thursday at 1 PM" under a preload notice, or just the day when Steam gave no time. */
export function readyLine(target: number | null, dayName: (at: number) => string, time: (at: number) => string, exact: boolean): string | null {
  if (target == null) return null;
  return exact ? `Ready for ${dayName(target)} at ${time(target)}` : `Ready for ${dayName(target)}`;
}

// ---- The first launch -----------------------------------------------------------------------------------------------------

/** Once for each game new to Core (old or new games alike); a game he has played before, in Core or anywhere it counts, never. */
export function firstLaunchDue(game: { id: string; playtimeMinutes?: number; lastPlayed?: number | null }, seen: ReadonlySet<string>): boolean {
  if (seen.has(game.id)) return false;
  return !(game.playtimeMinutes && game.playtimeMinutes > 0) && !game.lastPlayed;
}

/** "Day one" on the day it came out, else nothing. */
export function dayOneLine(releaseAt: number | null, now: number): boolean {
  return releaseAt != null && sameLocalDay(releaseAt, now);
}

// ---- Series you love ------------------------------------------------------------------------------------------------------

/** Hours played in a game before Core counts its series as one he plays (the drawing: "from what you've played for hours"). */
export const SERIES_MIN_MINUTES = 120;
export const SERIES_MAX = 14;

export type Played = { id: string; name: string; minutes: number; franchises: readonly string[] };

/** The series he plays, most played first: Steam's franchise names on the games he has spent hours in, with the total time. */
export function seriesFromPlay(games: readonly Played[], off: ReadonlySet<string>): { name: string; minutes: number; games: number }[] {
  const by = new Map<string, { name: string; minutes: number; games: number }>();
  for (const game of games) {
    if (game.minutes < SERIES_MIN_MINUTES) continue;
    for (const raw of game.franchises) {
      const name = raw.trim();
      if (!name || off.has(seriesKey(name))) continue;
      const entry = by.get(seriesKey(name)) ?? { name, minutes: 0, games: 0 };
      entry.minutes += game.minutes;
      entry.games += 1;
      by.set(seriesKey(name), entry);
    }
  }
  return [...by.values()].sort((a, b) => b.minutes - a.minutes).slice(0, SERIES_MAX);
}

export const seriesKey = (name: string) => name.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Jarvis speaks up three times for a sequel, once for each piece of news: its Steam page, its date, and release day. */
export type SeriesNews = "page" | "date" | "out";

/** The news not told yet about one sequel, newest only (a page and a date seen together are told as the date). */
export function seriesNewsDue(release: Release, now: number, told: readonly SeriesNews[]): SeriesNews | null {
  const target = countdownTarget(release);
  if (target != null && target <= now && daysUntil(target, now) > -3) return told.includes("out") ? null : "out";
  if (release.precision === "day") return told.includes("date") || told.includes("out") ? null : "date";
  return told.length ? null : "page";
}

// ---- PC ports of classic games --------------------------------------------------------------------------------------------

export type Port = {
  id: string;
  name: string;
  /** The original game, as its ROM is usually named. */
  original: string;
  console: string;
  /** Words that find the port among his games (lower case, letters and digits). */
  names: readonly string[];
  /** Words that find the original among his ROMs. */
  romNames: readonly string[];
  /** What the drawing's line says about it. */
  note: string;
  /** RetroAchievements opened to ports around 6 Dec 2026; each port adds it itself. Only those known to have it. */
  achievements: boolean;
  /** The port shows its own achievement pop-up, so Core stays quiet. */
  ownPopups: boolean;
};

/** Core's list of native PC versions it can link to a ROM he owns. A port joins the list once it's known to run from its own
 *  folder with its own saves; RecompLauncher (beta) installs many of them. */
export const PORTS: readonly Port[] = [
  { id: "zelda64recomp", name: "Zelda 64: Recompiled", original: "The Legend of Zelda: Majora's Mask", console: "n64",
    names: ["zelda 64 recompiled", "zelda64recompiled", "zelda64recomp"], romNames: ["majora s mask", "majoras mask"], note: "PC port · up to 120 fps", achievements: false, ownPopups: false },
  { id: "2ship2harkinian", name: "2 Ship 2 Harkinian", original: "The Legend of Zelda: Majora's Mask", console: "n64",
    names: ["2 ship 2 harkinian", "2ship2harkinian", "2ship"], romNames: ["majora s mask", "majoras mask"], note: "PC port · its own saves", achievements: false, ownPopups: false },
  { id: "shipofharkinian", name: "Ship of Harkinian", original: "The Legend of Zelda: Ocarina of Time", console: "n64",
    names: ["ship of harkinian", "soh"], romNames: ["ocarina of time"], note: "PC port · its own saves", achievements: false, ownPopups: false },
  { id: "starship", name: "Starship", original: "Star Fox 64", console: "n64",
    names: ["starship"], romNames: ["star fox 64", "starfox 64", "lylat wars"], note: "PC port · its own saves", achievements: false, ownPopups: false },
  { id: "spaghettikart", name: "SpaghettiKart", original: "Mario Kart 64", console: "n64",
    names: ["spaghettikart", "spaghetti kart"], romNames: ["mario kart 64"], note: "PC port · its own saves", achievements: false, ownPopups: false },
  { id: "sm64coopdx", name: "sm64coopdx", original: "Super Mario 64", console: "n64",
    names: ["sm64coopdx", "sm64ex", "super mario 64 pc"], romNames: ["super mario 64"], note: "PC port · its own saves", achievements: false, ownPopups: false },
  { id: "bof3", name: "Breath of Fire III (PC port)", original: "Breath of Fire III", console: "ps1",
    names: ["breath of fire iii pc", "bof3", "breath of fire 3 pc"], romNames: ["breath of fire iii", "breath of fire 3"], note: "PC port · RetroAchievements in the port", achievements: true, ownPopups: false },
];

/** Letters and digits only, lower case, single spaces: how names are compared. */
export const plainName = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The ports of a ROM game: by its console and its plain title. */
export function portsForRom(rom: { name: string; console?: string | null }): Port[] {
  const name = plainName(rom.name);
  return PORTS.filter((port) => (!rom.console || rom.console.toLowerCase() === port.console) && port.romNames.some((word) => name.includes(word)));
}

/** A PC game of his that is one of the known ports (by its name or its program's name). */
export function portOfGame(game: { name: string; exe?: string | null }): Port | null {
  const name = plainName(game.name);
  const exe = game.exe ? plainName(game.exe.replace(/^.*[\\/]/, "").replace(/\.exe$/i, "")) : "";
  return PORTS.find((port) => port.names.some((word) => name === word || exe === word.replace(/ /g, "") || exe === word)) ?? null;
}

/** What Play starts: the remembered choice if it's still there, else the first installed port, else the emulator. */
export function playChoice(saved: string | null | undefined, installed: readonly string[]): string {
  if (saved === "emulator") return "emulator";
  if (saved && installed.includes(saved)) return saved;
  return installed[0] ?? "emulator";
}

/** The achievement line for a port (board M33PortAch): works, can't yet (the emulator can), or no list at all. */
export function portAchievementState(port: Port, gameHasList: boolean): "works" | "emulator" | "none" {
  if (!gameHasList) return "none";
  return port.achievements ? "works" : "emulator";
}

// ---- Steam Workshop items -------------------------------------------------------------------------------------------------

/** "41 MB", "1.2 GB": a folder's size the way the drawing writes it. */
export function sizeText(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return "1 MB";
  if (mb < 1024) return `${Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(1).replace(/\.0$/, "")} GB`;
}

/** Workshop items and Forge mods that ship the same file: the pairs to warn about (names only; Core can't say which wins). */
export function workshopClashes(items: readonly { title: string; files: readonly string[] }[], mods: readonly { name: string; files: readonly string[] }[]): { mod: string; item: string; files: number }[] {
  const out: { mod: string; item: string; files: number }[] = [];
  for (const item of items) {
    const own = new Set(item.files.map((file) => file.toLowerCase().replace(/\\/g, "/")));
    if (!own.size) continue;
    for (const mod of mods) {
      const shared = mod.files.filter((file) => own.has(file.toLowerCase().replace(/\\/g, "/"))).length;
      if (shared) out.push({ mod: mod.name, item: item.title, files: shared });
    }
  }
  return out;
}

// ---- The Steam Frame hand-over --------------------------------------------------------------------------------------------

export type FrameStage = "starting" | "waiting" | "found" | "playing" | "done";

/** Where the hand-over is, from what Windows shows: SteamVR running, then the headset answering, then the game. */
export function frameStage(state: { steamvr: boolean; headset: boolean }, gameRunning: boolean, launched: boolean): FrameStage {
  if (gameRunning && state.headset) return "playing";
  if (state.headset) return "found";
  if (state.steamvr) return "waiting";
  return launched ? "starting" : "done";
}

/** A game that does both remembers the last choice; VR-only games always go to the headset. */
export function vrChoice(only: boolean, saved: "vr" | "tv" | undefined): "vr" | "tv" {
  return only ? "vr" : saved ?? "vr";
}

/** "24 min", "1 h 5 min": time in the headset. */
export function playedFor(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
}
