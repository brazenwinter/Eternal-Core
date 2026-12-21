// Core 2.0.0 ("Waiting for Steam is unacceptable", 1.4.0 tour): the step a Steam download Core started is at, in
// Core's own words, for the row in the Library, the game page and Activities. A leaf (only i18n), so util.ts's
// `installLabel` can ask it with one line.
// Core 2.1.0 (2.0.0 tour, "seamless"): Starting Steam… (only if it was closed), Starting download…, Answer in Steam
// (Steam's window is in front), "Queued in Steam · 2nd in line" only while Steam's own queue lists others ahead,
// and "Steam didn't answer · Retry". Once Steam is on it, Aster's follower gives the row Steam's own progress.
import { language, locale, t } from "../../i18n";

export type SteamPhase = { phase: "steam" | "starting" | "disk" | "queued" | "needs_you" | "no_answer"; ahead?: number };

const phases = new Map<string, SteamPhase>();

export function setSteamPhase(id: string, phase: SteamPhase | null) {
  if (phase) phases.set(id, phase);
  else phases.delete(id);
}

export function steamPhase(id: string): SteamPhase | undefined {
  return phases.get(id);
}

/** "2nd", "3rd": the place in Steam's line (English ordinals; other languages "2."). */
export function placeInLine(place: number): string {
  if (!language().startsWith("en")) return `${place.toLocaleString(locale())}.`;
  const suffix: Record<string, string> = { one: "st", two: "nd", few: "rd", other: "th" };
  return `${place}${suffix[new Intl.PluralRules("en-US", { type: "ordinal" }).select(place)] ?? "th"}`;
}

/** Short words for the tile's mark ("2nd in line"), or undefined when the mark shows a percent. */
export function steamPhaseMark(id: string): string | undefined {
  const step = phases.get(id);
  if (!step) return undefined;
  switch (step.phase) {
    case "steam": case "starting": case "disk": return t("Starting");
    case "queued": return step.ahead ? t("{place} in line", { place: placeInLine(step.ahead + 1) }) : t("Starting");
    case "needs_you": return t("Answer in Steam");
    case "no_answer": return t("Retry");
  }
}

/** Core's words for a waiting Steam row, or undefined to keep Aster's. */
export function steamPhaseLabel(id: string): string | undefined {
  const step = phases.get(id);
  if (!step) return id.startsWith("steam:") ? t("Starting download…") : undefined;
  switch (step.phase) {
    case "steam": return t("Starting Steam…");
    case "starting": return t("Starting download…");
    case "disk": return t("Preparing disk space…");
    case "queued": return step.ahead
      ? t("Queued in Steam · {place} in line", { place: placeInLine(step.ahead + 1) }) : t("Starting download…");
    case "needs_you": return t("Answer in Steam");
    case "no_answer": return t("Steam didn't answer · Retry");
  }
}

/** Whether the row has a press of its own: Start now while queued, Retry after Steam didn't answer. */
export function steamRowPress(id: string): "start" | "retry" | undefined {
  const step = phases.get(id);
  if (step?.phase === "queued" && step.ahead) return "start";
  if (step?.phase === "no_answer") return "retry";
  return undefined;
}
