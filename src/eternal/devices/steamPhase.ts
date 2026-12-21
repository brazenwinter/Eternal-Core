// Core 2.0.0 ("Waiting for Steam is unacceptable", 1.4.0 tour): the step a Steam download Core started is at, in
// Core's own words, for the row in the Library, the game page and Activities. A leaf (only i18n), so util.ts's
// `installLabel` can ask it with one line.
import { t } from "../../i18n";

export type SteamPhase = { phase: "starting" | "disk" | "queued" | "needs_you"; ahead?: number };

const phases = new Map<string, SteamPhase>();

export function setSteamPhase(id: string, phase: SteamPhase | null) {
  if (phase) phases.set(id, phase);
  else phases.delete(id);
}

export function steamPhase(id: string): SteamPhase | undefined {
  return phases.get(id);
}

/** Core's words for a waiting Steam row, or undefined to keep Aster's. */
export function steamPhaseLabel(id: string): string | undefined {
  const step = phases.get(id);
  if (!step) return id.startsWith("steam:") ? t("Starting download") : undefined;
  switch (step.phase) {
    case "starting": return t("Starting download");
    case "disk": return t("Preparing disk space");
    case "queued": return step.ahead ? t("Queued in Steam · {count} ahead", { count: step.ahead }) : t("Queued in Steam");
    case "needs_you": return t("Answer in Steam");
  }
}
