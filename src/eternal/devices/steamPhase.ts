// Core 2.0.0 ("Waiting for Steam is unacceptable", 1.4.0 tour): the step a Steam download Core started is at, in
// Core's own words, for the row in the Library, the game page and Activities. A leaf (only i18n and pure rules), so
// util.ts's `installLabel` can ask it with one line.
// Core 2.1.0 (2.0.0 tour, "seamless"): "Queued in Steam · 2nd in line" only while Steam's own queue lists others ahead.
// Core 2.2.0 (his rule: Steam stays in the background): Steam never comes forward by itself. "Steam needs you · A to open
// Steam" only when a step is really his.
// Core 2.3.0 (2.2.0 tour): the row says why Steam holds it ("Waiting for Elden Ring to close", "Steam paused downloads",
// "Disk full", Steam's own error), each with A to retry.
// Core 2.4.0 (2.3.0 tour, "stuck on starting (this is getting ridiculous)"; plan item 6, board T23Downloads): the row
// always says what's happening, one line per step ("Asking Steam on this PC…", "Steam has it, waiting for it to start",
// "Waiting for Hades II to close · A closes it and starts", "Couldn't start: … · A to try again"), and a waiting step
// that hasn't changed for 20 seconds offers A to check why. 2.3.0's catch-all "Starting download…" is gone.
// Core 2.5.0 (2.4.0 tour: installs stuck on "installing"): "Installing" only while Steam really installs. Every byte down
// and Steam not on it reads "Downloaded, waiting for Steam"; a suspended game in the way reads "Waiting for <game> to
// close" with A closing it (his press) so the install finishes; a closed Steam says so.
import { language, locale, t } from "../../i18n";
import { isStale, rowPress, type RowPress, type StepPhase } from "../downloads/rules";

/** Why Steam holds a download (src-tauri/src/eternal/steam_remote.rs `Hold`). */
export type SteamHold = "game" | "paused" | "disk" | "error";
export type SteamPhase = {
  phase: StepPhase;
  ahead?: number;
  /** held: why. stopped: why Core couldn't start it. */
  reason?: string;
  /** held: the game in the way, or Steam's own words. blocked: the game's name. stopped: Steam's words. */
  detail?: string;
  /** blocked (2.5.0: and held by a suspended game): Core's id for the game in the way, so A can close it. */
  game?: string;
};

/** The row's bytes, where the words depend on them (2.5.0: everything down). */
type Bytes = { downloaded: number; total: number };
/** 2.5.0: every byte is down (Steam hasn't installed it yet). */
export function allDown(bytes: Bytes | undefined): boolean {
  return !!bytes && bytes.total > 0 && bytes.downloaded >= bytes.total;
}
type Stored = SteamPhase & { at: number };

const phases = new Map<string, Stored>();
/** When a Steam row with no step of Core's was first seen (Aster's follower says "pending"). */
const seen = new Map<string, number>();
let onStale: ((id: string) => void) | null = null;
const timers = new Map<string, number>();

/** The row redraws when a waiting step turns stale (steamInstall.ts touches it). */
export function whenStale(touch: (id: string) => void) { onStale = touch; }
/** Whether a Steam row with no step of Core's still waits for Steam (no bytes yet): only then does its A check why. */
let pendingRow: (id: string) => boolean = () => false;
export function whenPending(test: (id: string) => boolean) { pendingRow = test; }

function arm(id: string, delay: number) {
  const old = timers.get(id);
  if (old) clearTimeout(old);
  if (typeof setTimeout !== "function") return;
  timers.set(id, setTimeout(() => { timers.delete(id); onStale?.(id); }, delay + 50) as unknown as number);
}

export function setSteamPhase(id: string, phase: SteamPhase | null) {
  if (!phase) { phases.delete(id); seen.delete(id); return; }
  const before = phases.get(id);
  const same = before && before.phase === phase.phase && before.ahead === phase.ahead && before.reason === phase.reason && before.detail === phase.detail;
  const at = same ? before.at : Date.now();
  phases.set(id, { ...phase, at });
  if (!same) arm(id, 20_000);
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

/** A Steam row with no step of Core's: when it was first seen, so it too offers A to check why after 20 s. */
function firstSeen(id: string): number {
  let at = seen.get(id);
  if (at === undefined) { at = Date.now(); seen.set(id, at); arm(id, 20_000); }
  return at;
}

function stale(id: string): boolean {
  const step = phases.get(id);
  return isStale(step, Date.now(), step ? undefined : firstSeen(id));
}

/** Short words for the tile's mark ("2nd in line"), or undefined when the mark shows a percent. */
export function steamPhaseMark(id: string): string | undefined {
  const step = phases.get(id);
  if (!step) return undefined;
  switch (step.phase) {
    case "steam": case "starting": case "asking": case "accepted": case "app": case "disk": return t("Starting");
    case "taken": return t("Waiting");
    case "queued": return step.ahead ? t("{place} in line", { place: placeInLine(step.ahead + 1) }) : t("Waiting");
    case "needs_you": return t("Steam needs you");
    case "no_answer": case "stopped": return t("Retry");
    case "held": return holdMark(step.reason as SteamHold | undefined);
    case "restarting": return t("Restarting Steam");
    case "blocked": return t("Waiting");
    case "sign_in": return t("Sign in");
    case "downloaded": return t("Downloaded");
    case "steam_closed": return t("Steam closed");
    case "line": return t("Next");
    case "licence": return t("Read this");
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
export function steamHoldLabel(id: string, bytes?: Bytes): string | undefined {
  const step = phases.get(id);
  if (step?.phase === "steam_closed") return t("Steam is closed · A starts it quietly to finish");
  if (step?.phase !== "held") return undefined;
  switch (step.reason) {
    case "game":
      // 2.5.0: a suspended game Core knows: A closes it, on his press, and Steam finishes.
      if (step.game && step.detail) return allDown(bytes)
        ? t("Waiting for {game} to close · A closes it and finishes installing", { game: step.detail })
        : t("Waiting for {game} to close · A closes it and goes on", { game: step.detail });
      return step.detail
        ? t("Waiting for {game} to close · A to retry", { game: step.detail })
        : t("Waiting for a game to close · A to retry");
    case "paused": return t("Steam paused downloads · A to retry");
    case "disk": return t("Disk full · A to retry");
    default: return step.detail
      ? t("Steam stopped it: {reason} · A to retry", { reason: step.detail })
      : t("Steam stopped it · A to retry");
  }
}

/** 2.4.0: why Core couldn't start it, in plain words (steam_install.rs `Outcome::stopped`, steam_remote.rs `Fallback`). */
export function stoppedReason(reason: string | undefined, detail: string | undefined): string {
  switch (reason) {
    case "no_account": return t("Core isn't signed in to Steam");
    case "other_account": return t("Core is signed in to another Steam account");
    case "signed_out": return t("Core's Steam sign-in has signed out");
    case "no_pass": return t("Core's Steam sign-in gave no pass");
    case "refused": return t("Steam refused Core's sign-in");
    case "no_list": case "not_listed": return t("this PC isn't in Steam's list");
    case "not_taken": case "gave_up": case "no_record_from_steam": return t("Steam never took it");
    case "in_the_way": return detail ? t("{game} is still running", { game: detail }) : t("a game is still running");
    case "restart_failed": return t("Steam wouldn't restart");
    case "restart_no_take": return t("Steam didn't pick it up after a restart");
    case "no_record": return t("Core couldn't write its install record");
    case "no_steam": return t("Steam isn't installed");
    case "unreachable": return t("Steam didn't answer");
    case "busy": return t("the last try is still stopping");
    case "licence_declined": return t("you declined its agreement");
    case "licence_again": return t("Steam asked for the agreement again");
    case "steam_failed": case "failed": return detail ? t("Steam said {words}", { words: detail }) : t("Steam turned it down");
    default: return detail ?? t("Steam never took it");
  }
}

/** Core's words for a waiting Steam row, or undefined to keep Aster's. A waiting step that hasn't changed for 20 s
 *  ends "· A to check why". */
export function steamPhaseLabel(id: string, bytes?: Bytes): string | undefined {
  if (!id.startsWith("steam:")) return undefined;
  const step = phases.get(id);
  const check = stale(id);
  const waiting = (line: string) => check ? t("{line} · A to check why", { line }) : line;
  // 2.5.0: Steam's record says every byte is down and Steam isn't installing it yet.
  if (!step && allDown(bytes)) return waiting(t("Downloaded, waiting for Steam"));
  if (!step) return waiting(t("Steam has it, waiting for it to start"));
  switch (step.phase) {
    case "steam": return waiting(t("Starting Steam quietly…"));
    case "starting": return waiting(t("Checking Steam…"));
    case "asking": return waiting(t("Asking Steam on this PC…"));
    case "accepted": return waiting(t("Steam accepted it, waiting for this PC's Steam"));
    case "app": return waiting(t("Trying Steam's own queue…"));
    case "taken": return waiting(t("Steam has it, waiting for it to start"));
    case "disk": return waiting(t("Preparing disk space…"));
    case "queued": return step.ahead
      ? t("Queued in Steam · {place} in line", { place: placeInLine(step.ahead + 1) }) : waiting(t("Steam has it, waiting for it to start"));
    case "needs_you": return t("Steam needs you · A to open Steam");
    case "no_answer": return t("Steam didn't answer · A to try again");
    case "held": return steamHoldLabel(id, bytes);
    case "downloaded": return t("Downloaded, waiting for Steam · A asks it again");
    case "steam_closed": return steamHoldLabel(id, bytes);
    case "restarting": return waiting(t("Restarting Steam quietly to start this download"));
    case "blocked": return t("Waiting for {game} to close · A closes it and starts", { game: step.detail || t("a game") });
    case "stopped": return t("Couldn't start: {reason} · A to try again", { reason: stoppedReason(step.reason, step.detail) });
    case "sign_in": return t("Sign in to Steam in Settings · A");
    case "line": return t("Waits its turn in the queue");
    case "licence": return t("Its agreement is open in Core. Answer it to go on");
  }
}

/** 2.5.0: the A hint for "clear": a suspended game in the way of the install, or of the start. */
export function steamClearHint(id: string): string {
  return phases.get(id)?.phase === "held" ? "Close it and finish installing" : "Close it and start";
}

/** What A does on the row: Start now while queued, try again (held, stopped, no answer), 2.2.0: open Steam only when
 *  Steam asks, 2.3.0: Settings' sign-in, 2.4.0: close the game in the way (his press), or check why after 20 s. */
export function steamRowPress(id: string): RowPress | undefined {
  const step = phases.get(id);
  if (!step && !(id.startsWith("steam:") && pendingRow(id))) return undefined;
  return rowPress(step, Date.now(), step ? undefined : firstSeen(id));
}
