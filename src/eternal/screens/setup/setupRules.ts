// Core 4.0.0 (room slice, board M40Setup): setting up the monitor in under a minute, all with the controller. Pure (erasable
// types only), so setupRules.test.mjs runs it. The steps on the TV are MonitorSetup.tsx; the monitor's half is the dock's
// "setup" page (dock/pages/Setup.tsx).

export type SetupStep = "where" | "size" | "rest";
export const SETUP_STEPS: readonly SetupStep[] = ["where", "size", "rest"];
export type MonitorSide = "below" | "left" | "right";
export const SIDES: readonly { id: MonitorSide; label: string }[] = [
  { id: "left", label: "On the left" }, { id: "below", label: "Below the TV" }, { id: "right", label: "On the right" }];

/** The smallest line any monitor page draws at 1080p (second lines are 42 to 54 px), and the floor nothing goes under. */
export const SMALLEST_LINE_PX = 42;
export const FLOOR_PX = 40;
/** The five places on the drawing's slider (dockScale). 1 is the drawn size; "Smaller" stops where the smallest line would
 *  go under 40 px ("Core keeps every line above the smallest size it draws"). */
export const DOCK_SCALES: readonly number[] = [0.96, 1, 1.15, 1.3, 1.45];
export const DEFAULT_SCALE = 1;

/** Pure: the nearest place on the slider for a stored scale (anything odd lands on the drawn size). */
export function scaleIndex(scale: number): number {
  if (!Number.isFinite(scale)) return DOCK_SCALES.indexOf(DEFAULT_SCALE);
  let best = 0;
  DOCK_SCALES.forEach((value, index) => { if (Math.abs(value - scale) < Math.abs(DOCK_SCALES[best] - scale)) best = index; });
  return best;
}

/** Pure: Left (-1) or Right (+1) on step 2. */
export function nextScale(scale: number, direction: -1 | 1): number {
  const index = Math.max(0, Math.min(DOCK_SCALES.length - 1, scaleIndex(scale) + direction));
  return DOCK_SCALES[index];
}

/** Pure: the scale as stored, held inside the slider (so nothing is ever drawn under the floor). */
export const safeScale = (scale: unknown) => DOCK_SCALES[scaleIndex(typeof scale === "number" ? scale : DEFAULT_SCALE)];

/** Pure: the slider's fill (0 to 1), as drawn (four gaps between five places). */
export const scaleFill = (scale: number) => scaleIndex(scale) / (DOCK_SCALES.length - 1);

/** Pure: the set-up shows by itself once, the first time Core sees a monitor (by its id). Never without a monitor. */
export function setupDue(monitorId: string | null, done: readonly string[]): boolean {
  return !!monitorId && !done.includes(monitorId);
}

/** Pure: step 3's three answers, worded as the drawing words them. */
export type RestAnswers = { brightness: boolean | null; hz: number | null; evening: boolean };
export function restRows(answers: RestAnswers): { id: string; main: string; second: string; value: string; good: boolean }[] {
  return [
    { id: "brightness", main: "Brightness", second: answers.brightness === false ? "Core lays a dark layer over its page instead" : "Core can change it over the cable",
      value: answers.brightness == null ? "Trying" : answers.brightness ? "Works" : "Doesn't", good: answers.brightness === true },
    { id: "smoothness", main: "Smoothness", second: "Tried 60 and 120 Hz", value: answers.hz == null ? "Trying" : `${Math.min(120, answers.hz)} Hz`, good: false },
    { id: "evening", main: "In the evening", second: "It dims together with the TV", value: answers.evening ? "On" : "Off", good: false },
  ];
}
