// Core 4.0.0 (play slice, board M40Gauges, loop "Forza's gauges" in M40Motion2): what the gauges page draws from the numbers
// Rust sends straight to the monitor (src-tauri/src/eternal/forza.rs, channel "core-dock-gauges"). Pure, with only erasable
// types (gaugesModel.test.mjs); the page is screens/dock/pages/Gauges.tsx. Forza's game decides on its own port, so the
// "Turn on Data Out" step is drawn from the same channel ("waiting") until the first numbers arrive.

/** The shape forza.rs sends (camelCase), or null when the gauges go. */
export type GaugesData = {
  state: "driving" | "waiting";
  mph: number;
  gear: string;
  /** Idle to the limit, 0 to 1. */
  revs: number;
  lap: number | null;
  position: number | null;
  /** Seconds. */
  bestLap: number | null;
  /** Fahrenheit: front left, front right, rear left, rear right. */
  tires: [number, number, number, number];
  port: number;
};

/** The revs bar: 30 segments, white to 19, amber to 26, red for the last four (the drawing's zones). */
export const SEGMENTS = 30;
export const AMBER_FROM = 20;
export const RED_FROM = 27;

export type SegmentTone = "white" | "amber" | "red" | "off";

/** How many segments are lit for the revs. */
export function litSegments(revs: number): number {
  return Math.max(0, Math.min(SEGMENTS, Math.round((Number.isFinite(revs) ? revs : 0) * SEGMENTS)));
}

/** Each segment's tone (1-based zones as drawn). */
export function segmentTones(revs: number): SegmentTone[] {
  const lit = litSegments(revs);
  return Array.from({ length: SEGMENTS }, (_, index) => {
    const n = index + 1;
    if (n > lit) return "off";
    return n >= RED_FROM ? "red" : n >= AMBER_FROM ? "amber" : "white";
  });
}

/** "Time to shift": the bar has reached red, and the gear turns red with it. */
export function timeToShift(revs: number): boolean { return litSegments(revs) >= RED_FROM; }

/** A tire's state from its temperature (Fahrenheit): green within the usual range, amber cold or warm, red very hot. */
export type TireTone = "ok" | "warm" | "hot";
export function tireTone(fahrenheit: number): TireTone {
  if (!Number.isFinite(fahrenheit) || fahrenheit <= 0) return "ok";
  if (fahrenheit >= 260) return "hot";
  if (fahrenheit < 140 || fahrenheit > 220) return "warm";
  return "ok";
}

/** "1st", "2nd", "3rd", "4th", "11th", "22nd". */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
}

/** "1:42.6" from seconds. */
export function lapTime(seconds: number): string {
  const tenths = Math.round(seconds * 10);
  const minutes = Math.floor(tenths / 600);
  const rest = (tenths - minutes * 600) / 10;
  const text = rest.toFixed(1);
  return `${minutes}:${rest < 10 ? `0${text}` : text}`;
}

/** "Lap 3". Forza's Data Out doesn't say how many laps a race has, so "of 5" can't be shown. */
export function lapText(lap: number | null): string | null { return lap != null && lap > 0 ? `Lap ${lap}` : null; }

/** Whether the gauges page shows at all: only with numbers or the one step to wait on. */
export function gaugesShow(data: GaugesData | null | undefined): boolean { return !!data && (data.state === "driving" || data.state === "waiting"); }
