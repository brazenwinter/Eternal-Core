// Core 4.0.0 (room slice, boards M40Light and M40Night): dark for films, dimmer in the evening, night mode that goes off in
// the morning, and sleep once the downloads finish. Pure (erasable types only), so roomRules.test.mjs runs it.

// ——— The monitor's state for the dock's host (channel "core-dock-room") ———

export type RoomState = { dark: boolean; dimmed: boolean; overlay: number };
export const ROOM_CHANNEL = "core-dock-room";

/** Pure: dark during a film on the TV (it fades with the first picture), back on pause or stop; a page he kept stays, dimmed
 *  to its lowest; the switch (monitorFilmDark off) keeps today's film page; Home twice wakes it for this film. */
export function roomState(input: {
  /** A film plays full screen on the TV and its first picture is up. */
  filmOnTv: boolean; paused: boolean;
  /** monitorFilmDark: dark during films (on at first). */
  filmDark: boolean;
  /** He keeps a page there (the dock's X › Keep this page). */
  keptPage: boolean;
  /** Home twice woke it during this film. */
  woke: boolean;
  /** The evening's dark layer (0 when the monitor answers over the cable and Core sets its brightness). */
  overlay: number;
  /** Sleep after downloads: the monitor showed its card for 10 s and goes dark until the PC sleeps or a button cancels. */
  asleep?: boolean;
}): RoomState {
  if (input.asleep) return { dark: true, dimmed: false, overlay: 0 };
  const playing = input.filmOnTv && !input.paused;
  const overlay = Math.max(0, Math.min(0.85, Math.round(input.overlay * 100) / 100));
  if (!playing) return { dark: false, dimmed: false, overlay };
  if (input.keptPage) return { dark: false, dimmed: true, overlay };
  if (!input.filmDark || input.woke) return { dark: false, dimmed: false, overlay };
  return { dark: true, dimmed: false, overlay };
}

// ——— Brightness through the day ———

/** The curve the drawing shows across 9 AM to 3 AM, as [hours after 9 AM, percent]: full in the day, 30% from 9 PM
 *  ("Brightness tonight 30%" at 9:41 PM), lowest after 3 AM, back up by 9 AM. */
export const EVENING_CURVE: readonly (readonly [number, number])[] = [[0, 100], [6, 100], [9, 70], [12, 30], [14, 30], [15, 22], [18, 15], [22, 15], [24, 100]];

/** Pure: the evening's brightness (percent) at this time of day. */
export function eveningPercent(now: Date): number {
  const hours = ((now.getHours() + now.getMinutes() / 60 - 9) % 24 + 24) % 24;
  for (let i = 1; i < EVENING_CURVE.length; i++) {
    const [h1, p1] = EVENING_CURVE[i];
    const [h0, p0] = EVENING_CURVE[i - 1];
    if (hours <= h1) return Math.round(p0 + (p1 - p0) * ((hours - h0) / (h1 - h0)));
  }
  return 100;
}

/** Pure: the brightness to aim for. It follows the TV's picture where Core can read it (never brighter than the TV), and
 *  the evening always. 10% at the least, so the page stays readable. */
export function targetPercent(evening: number, tvBacklight: number | null): number {
  const tv = tvBacklight == null ? 100 : Math.max(10, Math.min(100, tvBacklight));
  return Math.max(10, Math.min(evening, tv));
}

/** Pure: one small step toward the target, so he never sees it change. */
export function stepToward(current: number, target: number, step = 1): number {
  if (Math.abs(target - current) <= step) return target;
  return current + Math.sign(target - current) * step;
}

/** Pure: a percent as the monitor's own value (0 to its maximum). */
export const toMonitorValue = (percent: number, max: number) => Math.round(Math.max(0, Math.min(100, percent)) / 100 * Math.max(1, max));

/** Pure: the dark layer over Core's own page when the monitor won't answer over the cable ("Same look, a little less dark"). */
export function overlayFor(percent: number): number {
  return Math.round(Math.max(0, Math.min(0.8, (100 - percent) / 100 * 0.8)) * 100) / 100;
}

/** The day turns at 9 AM, where the curve starts again. */
export const DAY_TURNS_AT = 9;
/** Pure: the day a moment belongs to ("2026-12-30"), turning at 9 AM, so his own setting wins until the next day. */
export function dayOf(at: number): string {
  const day = new Date(at - DAY_TURNS_AT * 3600_000);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
}
/** Pure: his own brightness (set on the monitor or the Screens card) still wins. */
export const ownSettingHolds = (setAt: number | null, now: number) => setAt != null && dayOf(setAt) === dayOf(now);

/** Pure: the brightness writer's pace (also kept in Rust): at most every 300 ms, never twice the same value. */
export const BRIGHTNESS_GAP_MS = 300;
export function mayWrite(last: { value: number; at: number } | null, value: number, now: number): boolean {
  if (!last) return true;
  return last.value !== value && now - last.at >= BRIGHTNESS_GAP_MS;
}

// ——— Night mode ———

/** Night mode turns itself off at this hour (his evenings run late: 9 AM, where the day's curve starts again). */
export const NIGHT_OFF_HOUR = 9;
/** Pure: when night mode, turned on now, goes off: the next 9 AM at least two hours away. */
export function nightOffAt(now: number): number {
  const at = new Date(now);
  at.setHours(NIGHT_OFF_HOUR, 0, 0, 0);
  while (at.getTime() - now < 2 * 3600_000) at.setDate(at.getDate() + 1);
  return at.getTime();
}
/** Pure: night mode is past its morning. */
export const nightOver = (on: boolean, offAt: number, now: number) => on && offAt > 0 && now >= offAt;

// ——— Sleep when downloads finish ———

export type DownloadLike = { id: string; title: string; kind: string; state: string; progress?: { done: number; total: number; unit: string }; speed?: number };
/** No progress for this long, and Core sleeps anyway (also kept in Rust). */
export const STALL_MS = 30 * 60_000;
/** The monitor shows what will happen for this long, then goes dark. */
export const SLEEP_CARD_MS = 10_000;
const WAITED_FOR = new Set(["install", "stremio", "batch"]);
/** Presses this soon after X on Sleep don't cancel it (the B that closes the Control Center right after). */
export const SLEEP_GRACE_MS = 1500;
/** The press that closed the Control Center lands at most this long before the panel is gone. */
export const CLOSE_PRESS_MS = 1000;

/** Pure: does the latest press cancel sleep after downloads? Not within the grace after it was set, and not the press that
 *  closed the Control Center; any later button still cancels. While the Control Center is still up, a fresh press waits up
 *  to CLOSE_PRESS_MS to see whether it was the one that closes it. */
export function pressCancelsSleep(armedAt: number, lastPressAt: number, centerClosedAt: number | null, centerOpen = false, now = lastPressAt + CLOSE_PRESS_MS + 1): boolean {
  if (lastPressAt <= armedAt + SLEEP_GRACE_MS) return false;
  if (centerOpen && now - lastPressAt <= CLOSE_PRESS_MS) return false;
  if (centerClosedAt != null && centerClosedAt >= armedAt && lastPressAt <= centerClosedAt && centerClosedAt - lastPressAt <= CLOSE_PRESS_MS) return false;
  return true;
}

/** Pure: what still has to finish (downloads and installs; never a theme, sound or backup job). */
export const pendingDownloads = <T extends DownloadLike>(rows: readonly T[]): T[] => rows.filter((row) => WAITED_FOR.has(row.kind));

/** Pure: a key that changes with any progress at all. */
export function progressKey(rows: readonly DownloadLike[]): string {
  return pendingDownloads(rows).map((row) => `${row.id}:${row.state}:${row.progress ? Math.floor(row.progress.done) : "-"}`).sort().join("|");
}

/** Pure: the sleep watch. It sleeps once everything is done, or after 30 minutes without progress; a press cancels it. */
export type SleepWatch = { armedAt: number; lastKey: string; lastProgressAt: number } | null;
export function sleepStep(watch: SleepWatch, rows: readonly DownloadLike[], now: number, pressedSince: boolean): { watch: SleepWatch; sleep: boolean; why: string | null } {
  if (!watch) return { watch, sleep: false, why: null };
  if (pressedSince) return { watch: null, sleep: false, why: "cancelled" };
  const pending = pendingDownloads(rows);
  if (!pending.length) return { watch: null, sleep: true, why: "done" };
  const key = progressKey(rows);
  const next = key !== watch.lastKey ? { ...watch, lastKey: key, lastProgressAt: now } : watch;
  if (now - next.lastProgressAt >= STALL_MS) return { watch: null, sleep: true, why: "stalled" };
  return { watch: next, sleep: false, why: null };
}

/** Pure: one line of the monitor's sleep card: the time left, or Waiting. */
export function timeLeftText(row: DownloadLike): string {
  const p = row.progress;
  if (row.state !== "running" || !p || p.unit !== "bytes" || !row.speed || row.speed <= 0 || p.total <= p.done) return "Waiting";
  const minutes = Math.max(1, Math.round((p.total - p.done) / row.speed / 60));
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
}

export function sleepTitle(count: number): string {
  return count === 1 ? "Sleeping after 1 download" : `Sleeping after ${count} downloads`;
}
