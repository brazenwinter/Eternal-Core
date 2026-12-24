// Core 3.1.0 (review A3, board Tour30Battery): Core's own battery chip per controller, and its notices at 15% and 5%.
// The pure part: what a chip shows and when a notice is due. BatteryChips.tsx draws them; batteryWatch.ts sends the notices.
// Only type imports, so node's test runner loads it as it is.
import type { ControllerBattery } from "../../padProfiles";

/** Amber under this (the board: "amber under 20%"). */
export const LOW_PERCENT = 20;
/** The two notices, highest first (the review: "a notice at 15% and 5%"). */
export const NOTICE_LEVELS = [15, 5] as const;
/** A pad back above this, or charging, may tell again on its next run down. */
export const REARM_PERCENT = 25;

export type ChipModel = {
  /** What the chip says after the player number: "58%", "Wired", "Charging", "Low"; empty when the charge can't be read. */
  text: string;
  /** 0..100 for the slim bar; null draws no bar (wired, or no reading). */
  fill: number | null;
  charging: boolean;
  low: boolean;
  wired: boolean;
};

const LEVEL_FILL = { empty: 5, low: 25, medium: 60, full: 100 } as const;
const LEVEL_WORD = { empty: "Empty", low: "Low", medium: "Half", full: "Full" } as const;

/** Pure: a chip for one battery reading. A wired pad says Wired with a plug, never a made-up number. */
export function chipFor(battery: ControllerBattery): ChipModel {
  switch (battery.kind) {
    case "wired": case "noBattery": return { text: "Wired", fill: null, charging: false, low: false, wired: true };
    case "charging": return { text: "Charging", fill: null, charging: true, low: false, wired: false };
    case "level": return { text: LEVEL_WORD[battery.level], fill: LEVEL_FILL[battery.level], charging: false,
      low: battery.level === "empty" || battery.level === "low", wired: false };
    case "percent": {
      if (!Number.isFinite(battery.percent) || battery.percent < 0) {
        return { text: battery.charging ? "Charging" : "", fill: null, charging: battery.charging, low: false, wired: false };
      }
      const percent = Math.max(0, Math.min(100, Math.floor(battery.percent)));
      return { text: `${percent}%`, fill: percent, charging: battery.charging, low: !battery.charging && percent < LOW_PERCENT, wired: false };
    }
    default: return { text: "", fill: null, charging: false, low: false, wired: false };
  }
}

/** A reader fed every battery reading per pad: it answers 15 or 5 once each per run down (a charge, or a reading back above
 *  REARM_PERCENT, starts a new run). A pad first seen at 4% says 5 only, never 15 straight after it. */
export function createNoticeTracker() {
  const told = new Map<number, Set<number>>();
  return (id: number, battery: ControllerBattery): number | undefined => {
    if (battery.kind === "charging" || battery.kind === "wired" || battery.kind === "noBattery") { told.delete(id); return undefined; }
    if (battery.kind !== "percent" || !Number.isFinite(battery.percent)) return undefined;
    const percent = Math.floor(battery.percent);
    if (battery.charging || percent >= REARM_PERCENT) { told.delete(id); return undefined; }
    const done = told.get(id) ?? new Set<number>();
    told.set(id, done);
    const due = NOTICE_LEVELS.filter((level) => percent <= level && !done.has(level));
    if (!due.length) return undefined;
    for (const level of NOTICE_LEVELS) if (percent <= level) done.add(level); // the lower one covers the higher
    return Math.min(...due);
  };
}

/** Pure: a notice's words, one of a few so it isn't the same line every time. `pick` 0..1. */
export function noticeLine(pad: string, percent: number, level: number, pick: number): string {
  const at15 = [`${pad} is at ${percent}%`, `${pad} is down to ${percent}%`, `${pad} is running low: ${percent}%`];
  const at5 = [`${pad} is nearly out: ${percent}%`, `${pad} has ${percent}% left`, `${pad} is at ${percent}%. Not long now`];
  const lines = level <= 5 ? at5 : at15;
  return lines[Math.min(lines.length - 1, Math.floor(Math.max(0, pick) * lines.length))];
}
