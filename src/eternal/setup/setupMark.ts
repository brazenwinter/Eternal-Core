// Core 2.4.0: "Setup is finished" lives in the settings file (settings.aster.eternal.setupDone), not only in the main
// window's page storage. In 2.3.0 signing out of Steam cleared that storage, and the next start opened first-run Setup
// on a fully set-up PC (22 Dec tour). Page storage (aster.setupDone) stays as a cache for the moment before settings load.
//
// The rule: if the settings say set up, Setup never opens. A settings file that is plainly an existing install's (his
// guides done, or Core's own block filled in) counts as set up too, so the PCs that lost the mark in 2.3.0 don't see
// Setup again; either way the mark is written into the settings once.
import type { Settings } from "../../types";

/** Enough of Core's own block to tell an installed Core from first-run settings (first-run has none, Setup a few). Rust uses the same rule (settings_recovery.rs). */
const CONFIGURED_ETERNAL_KEYS = 8;

type Aster = { completedGuides?: unknown; eternal?: Record<string, unknown> & { setupDone?: unknown } } | undefined;
const asterOf = (settings: Settings | null | undefined) => (settings as { aster?: Aster } | null | undefined)?.aster;

export function settingsSaySetUp(settings: Settings | null | undefined): boolean {
  return asterOf(settings)?.eternal?.setupDone === true;
}

/** Settings that can only come from a PC that went through Setup before. */
export function looksConfigured(settings: Settings | null | undefined): boolean {
  const aster = asterOf(settings);
  if (!aster) return false;
  if (Array.isArray(aster.completedGuides) && aster.completedGuides.length > 0) return true;
  const eternal = aster.eternal && typeof aster.eternal === "object" ? Object.keys(aster.eternal) : [];
  return eternal.length >= CONFIGURED_ETERNAL_KEYS;
}

export type SetupDecision = {
  /** Setup is finished: it stays closed. */
  done: boolean;
  /** The mark isn't in the settings yet and should be written there once. */
  writeMark: boolean;
  /** Why, for the log line. */
  reason: "settings" | "page storage" | "configured settings" | "storage unavailable" | "first run";
};

/**
 * Whether first-run Setup is finished. `pageMark` is the old page-storage mark (null when storage can't be read).
 * `settings` is null until they load: then only the page mark can answer.
 */
export function decideSetup(settings: Settings | null | undefined, pageMark: boolean | null): SetupDecision {
  if (settingsSaySetUp(settings)) return { done: true, writeMark: false, reason: "settings" };
  const loaded = !!settings;
  if (pageMark === true) return { done: true, writeMark: loaded, reason: "page storage" };
  if (loaded && looksConfigured(settings)) return { done: true, writeMark: true, reason: "configured settings" };
  if (pageMark === null) return { done: true, writeMark: false, reason: "storage unavailable" };
  return { done: false, writeMark: false, reason: "first run" };
}
