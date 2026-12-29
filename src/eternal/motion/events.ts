// Core 1.4.0: Canon Events (docs: Core Legacy's CORE-EVENTS.md, agreed 28 Nov; board T13Events, 20 Dec). Three
// tiers, Canon Events > Core Events > Events, each switched on or off in Settings › General. Events switch
// themselves on and off by date, change only touches (never layout, black or crimson) and go quiet while a game
// or video is in front.
//
// - Canon Events: the Christmas season (Dec 1 to 26: snow over the stars, a garland under Orbit, a snow cap on
//   the orb, a countdown and Holiday picks on Home) and Halloween (Oct; a countdown only until its look is
//   designed, as the spec asks).
// - Core Events: New Year, Thanksgiving, Valentine's Day, Juneteenth, Lunar New Year, the Fourth of July,
//   Spider-Man Day, the turns of the seasons, and release countdowns for games on your Steam wishlist.
// - Events: the standard holidays, named on the day.
// The owner's own "Variants" calendar isn't read yet (that needs its private link); birthdays come from there.
import { t } from "../../i18n";
import { eternalSettings } from "../settings";

export type Tier = "canon" | "core" | "events";
export type CanonEvent = {
  id: string;
  tier: Tier;
  name: string;
  /** The day the countdown counts to (local midnight). */
  day: Date;
  /** The days it's on (inclusive), for a season or a multi-day event. */
  from: Date;
  to: Date;
  /** Core's look for it, where one is designed. */
  look?: "christmas";
};

const at = (year: number, month: number, day: number) => new Date(year, month - 1, day);
/** The nth weekday (0 = Sunday) of a month; n = -1 for the last. */
function nth(year: number, month: number, weekday: number, n: number) {
  if (n > 0) {
    const first = at(year, month, 1);
    return at(year, month, 1 + ((weekday - first.getDay() + 7) % 7) + (n - 1) * 7);
  }
  const last = at(year, month + 1, 0);
  return at(year, month, last.getDate() - ((last.getDay() - weekday + 7) % 7));
}
/** Easter Sunday (the anonymous Gregorian computus). */
function easter(year: number) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return at(year, month, day);
}
/** Lunar New Year, from the published dates (the lunar calendar can't be computed simply). */
const LUNAR: Record<number, [number, number]> = { 2026: [2, 17], 2027: [2, 6], 2028: [1, 26], 2029: [2, 13], 2030: [2, 3], 2031: [1, 23], 2032: [2, 11] };

function one(id: string, tier: Tier, name: string, day: Date, look?: CanonEvent["look"]): CanonEvent {
  return { id, tier, name, day, from: day, to: day, look };
}

/** The built-in events of one year. */
function yearEvents(year: number): CanonEvent[] {
  const list: CanonEvent[] = [
    { id: `christmas-${year}`, tier: "canon", name: t("Christmas"), day: at(year, 12, 25), from: at(year, 12, 1), to: at(year, 12, 26), look: "christmas" },
    { id: `halloween-${year}`, tier: "canon", name: t("Halloween"), day: at(year, 10, 31), from: at(year, 10, 1), to: at(year, 10, 31) },
    { id: `new-year-${year}`, tier: "core", name: t("New Year"), day: at(year, 12, 31), from: at(year, 12, 31), to: at(year + 1, 1, 1) },
    { id: `thanksgiving-${year}`, tier: "core", name: t("Thanksgiving"), day: nth(year, 11, 4, 4),
      from: new Date(nth(year, 11, 4, 4).getTime() - 86_400_000), to: nth(year, 11, 4, 4) },
    one(`valentine-${year}`, "core", t("Valentine's Day"), at(year, 2, 14)),
    one(`juneteenth-${year}`, "core", t("Juneteenth"), at(year, 6, 19)),
    one(`july4-${year}`, "core", t("the Fourth of July"), at(year, 7, 4)),
    one(`spider-man-day-${year}`, "core", t("Spider-Man Day"), at(year, 8, 1)),
    one(`spring-${year}`, "core", t("the first day of spring"), at(year, 3, 20)),
    one(`summer-${year}`, "core", t("the first day of summer"), at(year, 6, 21)),
    one(`autumn-${year}`, "core", t("the first day of autumn"), at(year, 9, 22)),
    one(`mlk-${year}`, "events", t("Martin Luther King Jr. Day"), nth(year, 1, 1, 3)),
    one(`presidents-${year}`, "events", t("Presidents' Day"), nth(year, 2, 1, 3)),
    one(`st-patrick-${year}`, "events", t("St Patrick's Day"), at(year, 3, 17)),
    one(`easter-${year}`, "events", t("Easter"), easter(year)),
    one(`may-the-4th-${year}`, "events", t("May the 4th"), at(year, 5, 4)),
    one(`mothers-${year}`, "events", t("Mother's Day"), nth(year, 5, 0, 2)),
    one(`memorial-${year}`, "events", t("Memorial Day"), nth(year, 5, 1, -1)),
    one(`fathers-${year}`, "events", t("Father's Day"), nth(year, 6, 0, 3)),
    one(`labor-${year}`, "events", t("Labor Day"), nth(year, 9, 1, 1)),
    one(`veterans-${year}`, "events", t("Veterans Day"), at(year, 11, 11)),
  ];
  const lunar = LUNAR[year];
  if (lunar) list.push(one(`lunar-${year}`, "core", t("Lunar New Year"), at(year, lunar[0], lunar[1])));
  return list;
}

const DAY = 86_400_000;
const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
export const daysUntil = (day: Date, now = new Date()) => Math.round((midnight(day).getTime() - midnight(now).getTime()) / DAY);

/** Release countdowns: games on the Steam wishlist coming out in the next two weeks (set by canon.tsx). */
let releases: CanonEvent[] = [];
export function setReleaseEvents(list: { id: string; name: string; releaseDate?: string | null }[]) {
  releases = list.flatMap((game) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(game.releaseDate ?? "");
    if (!match) return [];
    const day = at(Number(match[1]), Number(match[2]), Number(match[3]));
    const left = daysUntil(day);
    return left >= 0 && left <= 14 ? [one(`release-${game.id}`, "core", game.name, day)] : [];
  });
}

/** Core 3.4.0 (board M33Coming, X › Count down to it): games he asked to count down to that aren't on his wishlist,
 *  shown the same way, for their last two weeks. */
let extraReleases: CanonEvent[] = [];
export function setExtraReleaseEvents(list: { id: string; name: string; day: number }[]) {
  extraReleases = list.flatMap((game) => {
    const day = midnight(new Date(game.day));
    const left = daysUntil(day);
    return left >= 0 && left <= 14 && !releases.some((event) => event.id === `release-${game.id}`) ? [one(`release-${game.id}`, "core", game.name, day)] : [];
  });
}

function enabledTiers(): Tier[] {
  const prefs = eternalSettings();
  return prefs.canonEvents ? prefs.canonTiers : [];
}

/** Everything on today, and what's coming, for the tiers switched on. */
export function canonNow(now = new Date()) {
  const tiers = enabledTiers();
  const year = now.getFullYear();
  const all = [...yearEvents(year - 1), ...yearEvents(year), ...yearEvents(year + 1), ...releases, ...extraReleases].filter((event) => tiers.includes(event.tier));
  const today = midnight(now).getTime();
  const on = all.filter((event) => midnight(event.from).getTime() <= today && today <= midnight(event.to).getTime());
  // Christmas Eve and Day always win the look (the spec's overlap rule 3); otherwise the biggest tier on.
  const look = on.find((event) => event.look)?.look;
  // Countdowns: the season's own day while it's on, and Canon or Core events in the next two weeks; stacked, two at most.
  const counting = all.filter((event) => {
    const left = daysUntil(event.day, now);
    if (event.tier === "events") return left === 0;
    if (left < 0) return false;
    if (event.tier === "canon") return on.includes(event) || left <= 14;
    return left <= 14;
  }).sort((a, b) => a.day.getTime() - b.day.getTime());
  const seen = new Set<string>();
  const countdowns = counting.filter((event) => !seen.has(event.name) && !!seen.add(event.name)).slice(0, 2);
  return { on, look, countdowns };
}

/** "Christmas in 5 days", "Christmas tomorrow", "Merry Christmas". */
export function countdownText(event: CanonEvent, now = new Date()): string {
  const left = daysUntil(event.day, now);
  if (left === 0) {
    if (event.look === "christmas") return t("Merry Christmas");
    if (event.id.startsWith("release-")) return t("{name} is out today", { name: event.name });
    if (event.id.startsWith("new-year")) return t("New Year's Eve");
    return t("Happy {name}", { name: event.name });
  }
  if (left === 1) return t("{name} tomorrow", { name: event.name });
  return t("{name} in {n} days", { name: event.name, n: left });
}

/** Short for the stacked second countdown: "New Year in 11". */
export function countdownShort(event: CanonEvent, now = new Date()): string {
  const left = daysUntil(event.day, now);
  return left <= 1 ? countdownText(event, now) : t("{name} in {n}", { name: event.name, n: left });
}
