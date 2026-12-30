// Core 2.4.0 (2.3.0 tour, board T23Activities): Activities' rows show the real time ("3:01 AM"), the focused one adds how
// long ago; older rows sit under the day they happened ("Yesterday", "Sun, Dec 20") instead of "Earlier". His clock
// setting (12-hour, 24-hour or the system's) is kept. Pure, so the tests can run it.

export type ClockFormat = "system" | "12" | "24" | undefined;

const midnight = (at: number) => { const day = new Date(at); day.setHours(0, 0, 0, 0); return day.getTime(); };
const hourCycle = (format: ClockFormat) => format === "12" ? "h12" as const : format === "24" ? "h23" as const : undefined;

/** "3:01 AM" (or "03:01" on a 24-hour clock). */
export function clockTime(at: number, format: ClockFormat, locale?: string) {
  return new Date(at).toLocaleTimeString(locale ?? [], { hour: "numeric", minute: "2-digit", hourCycle: hourCycle(format) });
}

/** Whole days between the row's day and today (0 today, 1 yesterday). */
export function daysAgo(at: number, now: number) {
  return Math.round((midnight(now) - midnight(at)) / 86_400_000);
}

/** The heading a row falls under: "today", "yesterday" or the day itself ("day:2026-12-20"). */
export function dayKey(at: number, now: number) {
  const days = daysAgo(at, now);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  const day = new Date(at);
  return `day:${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
}

/** The heading's words for a key from dayKey: "Today", "Yesterday", "Sun, Dec 20" (the year when it isn't this one). */
export function dayLabel(key: string, now: number, locale?: string) {
  if (key === "today") return "Today";
  if (key === "yesterday") return "Yesterday";
  const [year, month, date] = key.slice(4).split("-").map(Number);
  const day = new Date(year, month - 1, date);
  return day.toLocaleDateString(locale ?? [], { weekday: "short", month: "short", day: "numeric",
    year: year === new Date(now).getFullYear() ? undefined : "numeric" });
}

/** The time at a row's right: its clock time, and for the focused row of today how long ago ("3:00 AM · 1 min ago").
 *  Core 4.0.0 (his 3.5.0 tour 4, "Still bugged"): `short` keeps it to the clock time even on the focused row, so the title
 *  keeps the room (the drop's rows are narrow: "11:18 PM · 12 min ago" left the focused title the least of it). */
export function rowWhen(at: number, now: number, options: { format: ClockFormat; focused?: boolean; short?: boolean; ago: (at: number) => string; locale?: string }) {
  const time = clockTime(at, options.format, options.locale);
  return options.focused && !options.short && daysAgo(at, now) === 0 ? `${time} · ${options.ago(at)}` : time;
}

/** The clock header's lines: "3:01 AM" and "Tuesday, December 22". */
export function headerLines(now: number, format: ClockFormat, locale?: string) {
  return {
    time: clockTime(now, format, locale),
    date: new Date(now).toLocaleDateString(locale ?? [], { weekday: "long", month: "long", day: "numeric" }),
  };
}

