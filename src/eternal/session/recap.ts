// Core 2.2.0 (UI Tier 1): the session recap. When a game exits (`game-stopped` { id, seconds }, emitted by
// src-tauri/src/launcher.rs and read here in src/eternal/session/index.ts), one quiet notice says what was
// played and for how long, and how many sessions this week that makes.
//
// No upstream file is touched: src/store.ts keeps its own `game-stopped` handler, and this module subscribes
// through api.on in the same way src/eternal/achievements/data.ts does. The format logic is pure so
// node --experimental-strip-types --test can check it (recap.test.mjs).

/** A session as the recap card shows it. */
export type SessionRecap = {
  /** The game's display name, or null when the library doesn't know the id (an app, a tool, a stray). */
  name: string | null;
  /** Whole seconds the game ran, from the backend. */
  seconds: number;
  /** Sessions this week, counting this one; null when the caller doesn't keep a log. */
  week: number | null;
};

/** Below this a launch didn't really happen (a refused license, a dialog the user closed): no card. */
export const MIN_SECONDS = 5;

/** Days back to Monday 00:00 local, so "this week" starts where the user's calendar does. */
export function daysSinceMonday(now: Date): number {
  return (now.getDay() + 6) % 7;
}

/** Unix seconds of the start of this week (Monday 00:00, local time). */
export function weekStart(now: Date): number {
  const local = new Date(now.getTime());
  // Keep the date itself out of the constructor: a month boundary would overflow in Date(y, m, d - n) on some
  // engines; stepping the day back by a number keeps local midnight exactly.
  local.setDate(local.getDate() - daysSinceMonday(now));
  local.setHours(0, 0, 0, 0);
  return Math.floor(local.getTime() / 1000);
}

/** "1 hour 20 min" / "45 min" / "30 sec": compact, no decimals, the form a toast can hold. */
export function durationText(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0 sec";
  if (seconds < 60) return `${Math.round(seconds)} sec`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} hour${hours === 1 ? "" : "s"} ${rest} min` : `${hours} hour${hours === 1 ? "" : "s"}`;
}

/** One line for the notice: "Played 1 hour 20 min of Hades · 3 sessions this week". */
export function recapLine(recap: SessionRecap): string {
  const played = durationText(recap.seconds);
  const game = recap.name?.trim();
  const head = game ? `Played ${played} of ${game}` : `Played for ${played}`;
  return recap.week && recap.week > 0 ? `${head} · ${recap.week} session${recap.week === 1 ? "" : "s"} this week` : head;
}

/** Whether a `game-stopped` payload is worth a card: a real game, and a session that lasted. */
export function worthRecap(seconds: unknown, isGame: boolean): seconds is number {
  return isGame && typeof seconds === "number" && Number.isFinite(seconds) && seconds >= MIN_SECONDS;
}
