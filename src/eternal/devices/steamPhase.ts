// Core 2.0.0 ("Waiting for Steam is unacceptable", 1.4.0 tour): the step a Steam download Core started is at, in
// Core's own words, for the row in the Library, the game page and Activities. A leaf (only i18n), so util.ts's
// `installLabel` can ask it with one line.
// Core 2.1.0 (2.0.0 tour, "seamless"): Starting Steam… (only if it was closed), Starting download…, Answer in Steam
// (Steam's window is in front), "Queued in Steam · 2nd in line" only while Steam's own queue lists others ahead,
// and "Steam didn't answer · Retry". Once Steam is on it, Aster's follower gives the row Steam's own progress.
// Core 2.2.0 (his rule: Steam stays in the background): Steam never comes forward by itself. "Starting Steam…" while it
// starts (never "signed out"), and when a step is really his: "Steam needs you · A to open Steam", Steam only on A.
// Core 2.3.0 (2.2.0 tour, "high priority"): the row always says why it waits ("Waiting for Elden Ring to close", "Steam
// paused downloads", "Disk full", Steam's own error), each with A to retry; "Restarting Steam quietly…" before the last
// resort; and "Sign in to Steam in Settings" when Core's Steam sign-in is what's missing.
import { language, locale, t } from "../../i18n";

/** Why Steam holds a download (src-tauri/src/eternal/steam_remote.rs `Hold`). */
export type SteamHold = "game" | "paused" | "disk" | "error";
export type SteamPhase = {
  phase: "steam" | "starting" | "disk" | "queued" | "needs_you" | "no_answer" | "held" | "restarting" | "sign_in";
  ahead?: number;
  /** held: why. */
  reason?: SteamHold;
  /** held: the game in the way, or Steam's own words for an error. */
  detail?: string;
};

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
    case "needs_you": return t("Steam needs you");
    case "no_answer": return t("Retry");
    case "held": return holdMark(step.reason);
    case "restarting": return t("Restarting Steam");
    case "sign_in": return t("Sign in");
  }
}

function holdMark(reason: SteamHold | undefined): string {
  switch (reason) {
    case "game": return t("Waiting");
    case "paused": return t("Paused");
    case "disk": return t("Disk full");
    default: return t("Retry");
  }
}

/** 2.3.0: why Steam holds the download, in the row's words, or undefined when it doesn't. Read for a paused row too,
 *  so Steam's pause says why instead of "Install paused". */
export function steamHoldLabel(id: string): string | undefined {
  const step = phases.get(id);
  if (step?.phase !== "held") return undefined;
  switch (step.reason) {
    case "game": return step.detail
      ? t("Waiting for {game} to close · A to retry", { game: step.detail })
      : t("Waiting for a game to close · A to retry");
    case "paused": return t("Steam paused downloads · A to retry");
    case "disk": return t("Disk full · A to retry");
    default: return step.detail
      ? t("Steam stopped it: {reason} · A to retry", { reason: step.detail })
      : t("Steam stopped it · A to retry");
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
    case "needs_you": return t("Steam needs you · A to open Steam");
    case "no_answer": return t("Steam didn't answer · Retry");
    case "held": return steamHoldLabel(id);
    case "restarting": return t("Restarting Steam quietly to start this download");
    case "sign_in": return t("Sign in to Steam in Settings · A");
  }
}

/** Whether the row has a press of its own: Start now while queued, Retry after Steam didn't answer, 2.2.0: Open Steam
 *  when Steam needs him (the only press that brings Steam forward). 2.3.0: Retry while Steam holds it, and Sign in
 *  (Settings' own Steam sign-in) when Core's sign-in is what's missing. */
export function steamRowPress(id: string): "start" | "retry" | "open" | "sign_in" | undefined {
  const step = phases.get(id);
  if (step?.phase === "queued" && step.ahead) return "start";
  if (step?.phase === "no_answer" || step?.phase === "held") return "retry";
  if (step?.phase === "needs_you") return "open";
  if (step?.phase === "sign_in") return "sign_in";
  return undefined;
}
