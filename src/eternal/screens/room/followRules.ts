// Core 4.0.0 (room slice, board M40Follow): the monitor follows what he's looking at on the TV. Pure (erasable types only),
// so followRules.test.mjs runs it. The main window gathers the facts (follow.ts); the monitor's Follow page draws the lines.
//
// "Whatever you're on up there, the rest of it is down here": length, achievements, the save and mods for a Library game;
// price, whether he owns it and friends for a Store game; length, end time and where he stopped for a film. A line Core has
// no data for is left out, never made up. It follows once he stops (80 ms after the last move), so fast scrolling never
// flickers, and the two screens never show the same thing (nothing is followed from the item's own page).

export const SETTLE_MS = 80;
/** The page contract: at most one update a second on a channel, and only when it changed. */
export const SEND_GAP_MS = 1000;

export type FollowIcon = "trophy" | "cloud" | "mods" | "tag" | "library" | "friends" | "clock";
export type FollowRow = { icon: FollowIcon; main: string; second: string | null };
export type FollowData = { key: string; kind: "game" | "store" | "film"; title: string; line: string | null; rows: FollowRow[]; tint: string | null };

export type GameFacts = {
  key: string; title: string; tint?: string | null; adult: boolean;
  playedMinutes: number;
  /** HowLongToBeat's main story hours; null: unknown. */
  hltbHours: number | null;
  achievements: { unlocked: number; total: number; last: string | null } | null;
  save: { when: string; where: string } | null;
  mods: { on: number; updates: number } | null;
};
export type StoreFacts = {
  key: string; title: string; tint?: string | null; adult: boolean;
  /** "Friday", "December 3" (already worded), when it came out lately; null otherwise. */
  outSince: string | null;
  hltbHours: number | null;
  best: { price: string; shop: string } | null;
  lowestSoFar: boolean;
  /** true / false when checked against his library (every store he uses); null when Core can't tell. */
  owned: boolean | null;
  friend: { name: string; hours: number } | null;
};
export type FilmFacts = {
  key: string; title: string; tint?: string | null;
  runtimeMinutes: number | null;
  /** Where he stopped, and the day (already worded). */
  stopped: { minutes: number; day: string } | null;
};
export type Focused = { kind: "game"; facts: GameFacts } | { kind: "store"; facts: StoreFacts } | { kind: "film"; facts: FilmFacts };

/** "19 h", "45 min", "1.5 h". */
export function hoursText(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  return hours < 10 && Math.round(hours * 10) % 10 !== 0 ? `${Math.round(hours * 10) / 10} h` : `${Math.round(hours)} h`;
}

/** "2 h 4 min", "58 min". */
export function lengthText(minutes: number): string {
  const whole = Math.max(0, Math.round(minutes));
  const h = Math.floor(whole / 60), m = whole % 60;
  return h ? (m ? `${h} h ${m} min` : `${h} h`) : `${m} min`;
}

/** "11:47 PM" or "23:47": when something this long ends, started now. */
export function clockAt(now: Date, plusMinutes: number, hour12: boolean): string {
  const at = new Date(now.getTime() + Math.round(plusMinutes) * 60_000);
  const h = at.getHours(), m = String(at.getMinutes()).padStart(2, "0");
  return hour12 ? `${h % 12 || 12}:${m} ${h < 12 ? "AM" : "PM"}` : `${String(h).padStart(2, "0")}:${m}`;
}

/** Pure: what the monitor draws for the item he rests on; null for nothing (an adult game, or nothing worth a page). */
export function followData(focus: Focused | null, now: Date, hour12: boolean): FollowData | null {
  if (!focus) return null;
  if (focus.kind === "game") {
    const f = focus.facts;
    if (f.adult) return null;
    const played = f.playedMinutes / 60;
    const line = f.hltbHours && f.hltbHours > 0
      ? played >= 0.5
        ? played < f.hltbHours ? `You're ${hoursText(played)} in, about ${hoursText(f.hltbHours - played)} to go` : `You're ${hoursText(played)} in, past the usual ${hoursText(f.hltbHours)}`
        : `About ${hoursText(f.hltbHours)} to beat`
      : played >= 0.5 ? `You're ${hoursText(played)} in` : null;
    const rows: FollowRow[] = [];
    if (f.achievements && f.achievements.total > 0) rows.push({ icon: "trophy", main: `${f.achievements.unlocked} of ${f.achievements.total} achievements`,
      second: f.achievements.last ? `Last: ${f.achievements.last}` : null });
    if (f.save) rows.push({ icon: "cloud", main: `Saved ${f.save.when}`, second: f.save.where });
    if (f.mods && f.mods.on > 0) rows.push({ icon: "mods", main: `${f.mods.on} ${f.mods.on === 1 ? "mod" : "mods"} on`,
      second: f.mods.updates ? (f.mods.updates === 1 ? "One has an update" : `${f.mods.updates} have updates`) : null });
    if (!line && !rows.length) return null;
    return { key: f.key, kind: "game", title: f.title, line, rows, tint: f.tint ?? null };
  }
  if (focus.kind === "store") {
    const f = focus.facts;
    if (f.adult) return null;
    const bits = [f.outSince ? `Out since ${f.outSince}` : null, f.hltbHours ? `${hoursText(f.hltbHours)} long` : null].filter(Boolean);
    const rows: FollowRow[] = [];
    if (f.best) rows.push({ icon: "tag", main: `${f.best.price} at ${f.best.shop}`, second: f.lowestSoFar ? "Its lowest price so far" : null });
    if (f.owned !== null) rows.push({ icon: "library", main: f.owned ? "You own it" : "You don't own it", second: "Checked in every store you use" });
    if (f.friend && f.friend.hours > 0) rows.push({ icon: "friends", main: `${f.friend.name} plays it`, second: `${hoursText(f.friend.hours)} this week` });
    const line = bits.length ? bits.join(", ") : null;
    if (!line && !rows.length) return null;
    return { key: f.key, kind: "store", title: f.title, line, rows, tint: f.tint ?? null };
  }
  const f = focus.facts;
  const line = f.runtimeMinutes && f.runtimeMinutes > 0
    ? f.stopped && f.stopped.minutes < f.runtimeMinutes
      ? `${lengthText(f.runtimeMinutes)}, so it ends at ${clockAt(now, f.runtimeMinutes - f.stopped.minutes, hour12)}`
      : `${lengthText(f.runtimeMinutes)}, so it ends at ${clockAt(now, f.runtimeMinutes, hour12)}`
    : null;
  const rows: FollowRow[] = f.stopped && f.stopped.minutes >= 1 ? [{ icon: "clock", main: `You stopped at ${lengthText(f.stopped.minutes)}`, second: `On ${f.stopped.day}` }] : [];
  if (!line && !rows.length) return null;
  return { key: f.key, kind: "film", title: f.title, line, rows, tint: f.tint ?? null };
}

/** Pure: whether the monitor follows at all now. No game runs, the monitor is there, and he's on a list (not the item's page,
 *  which already shows all of this on the TV). */
export function followShows(input: { monitor: boolean; gameRunning: boolean; where: "list" | "page" }): boolean {
  return input.monitor && !input.gameRunning && input.where === "list";
}

/** Pure: the settle rule. Something new shows only once he has rested on it SETTLE_MS. */
export function settled(lastMoveAt: number, now: number): boolean {
  return now - lastMoveAt >= SETTLE_MS;
}

/** Pure: when to send a page's data: now (null: don't), or the moment it may go (contract: once a second at most, only on a
 *  change). Returns the delay in ms, 0 for now, or null when nothing changed. */
export function sendDelay(lastSentKey: string | null, lastSentAt: number, nextKey: string | null, now: number): number | null {
  if (nextKey === lastSentKey) return null;
  return Math.max(0, lastSentAt + SEND_GAP_MS - now);
}

/** Pure: rows that fit above the strip at this scale (73: three to six things a page; bigger words mean fewer of them).
 *  Measured from the drawing at 1080p: the page starts 130 px down, the title and its line take 322 px, a row 166 px, and the
 *  bottom 96 px stay free for the strip. */
export function rowsThatFit(scale: number, wanted = 3): number {
  const room = 1080 - 96 - 130;
  const fit = Math.floor((room - 322 * scale) / (166 * scale));
  return Math.max(0, Math.min(wanted, fit));
}
