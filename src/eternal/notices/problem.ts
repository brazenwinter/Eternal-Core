// Core 3.0.0 (review M1/M6, quality bar item 6): one shared way to say something went wrong.
//
//   reportProblem({ what, why, action, error, area, gameId })
//
// - what   what happened, in a few plain words ("Settings weren't saved"). Required.
// - why    why, as far as Core knows ("Windows didn't let Core write its settings file"). Optional: without it the
//          notice says Core didn't get a reason and the details are in its log. Never pass raw error text here.
// - action the one fix: { label: "Try again", run: () => save() }. Shown on the notice's second line; A on the notice in
//          Activities runs it while Core stays open (after a restart the label stays, the button does nothing).
// - error  the raw error. It goes to aster.log only, scrubbed (no address queries, tokens, keys or cookies); never shown.
// - area   the log line's area, `[core:<area>]` (default "notice").
// - gameId the game it's about, if any (Activities shows its art).
//
// Every problem is written to aster.log (so a tour log shows what he saw) and kept in Activities (brand "problem",
// listed in shell/notices.ts CORE_KEPT_BRANDS) instead of a 3.8 s banner that's gone for good. The banner itself stays
// up for 6 s, long enough to read two short sentences on a TV.
//
//   reportProblem({ what: t("Settings weren't saved"), why: t("Windows didn't let Core write its settings file"),
//     action: { label: t("Try again"), run: retry }, error });
//
// `settingNotSaved(thing, retry, error, area)` is the one shape for a setting that didn't save (it replaced nine copies of
// "Could not save settings" in Core's own code).
//
// Also here: `warnQuietly(area, what, error)`, for a failure that needs no notice but must not vanish (a log line only),
// to put in place of `.catch(() => {})` wherever the miss hides a real failure.
import { t } from "../../i18n";
import { notify, type Notice } from "../../notifications";
import { coreLog } from "../downloads/log";
import { actionLine, problemLogLine, problemText, scrubDetail, type ProblemWords } from "./problemRules";

export type ProblemAction = { label: string; run: () => unknown };
export type Problem = { what: string; why?: string; action?: ProblemAction; error?: unknown; area?: string; gameId?: string };

/** The notices' brand: kept in Activities whatever the System category's "keep in history" says. */
export const PROBLEM_BRAND = "problem";
const SHOWN_MS = 6000;

/** The fixes of this run, by notice detail and text (a notice's id is made inside notify()). */
const actions = new Map<string, () => unknown>();
const actionKey = (text: string, detail: string | undefined) => `${text}\u0000${detail ?? ""}`;

/** Tells him what went wrong, why, and the one thing to do; logs it; keeps it in Activities. */
export function reportProblem(problem: Problem): void {
  const words: ProblemWords = { what: problem.what, why: problem.why, actionLabel: problem.action?.label };
  coreLog("warn", problemLogLine(problem.area ?? "notice", words, problem.error));
  const text = problemText(words);
  const detail = actionLine(problem.action?.label);
  if (problem.action && detail) {
    actions.set(actionKey(text, detail), problem.action.run);
    if (actions.size > 40) actions.delete(actions.keys().next().value!);
  }
  notify(text, "warn", "system", false, { brand: PROBLEM_BRAND, detail, duration: SHOWN_MS, ...(problem.gameId ? { gameId: problem.gameId } : {}) });
}

/** Activities' hook: A on a problem notice runs its fix (true), if this run of Core still has it. */
export function runProblemAction(notice: Pick<Notice, "text" | "media">): boolean {
  if (notice.media?.brand !== PROBLEM_BRAND) return false;
  const run = actions.get(actionKey(notice.text, notice.media.detail));
  if (!run) return false;
  void Promise.resolve().then(run).catch((error) => coreLog("warn", `[core:notice] the fix "${notice.media?.detail ?? ""}" failed: ${scrubDetail(error)}`));
  return true;
}

/** A change he made that didn't reach Core's settings file: "The change to {thing} wasn't saved", with Try again. */
export function settingNotSaved(thing: string, retry: () => unknown, error?: unknown, area = "settings"): void {
  reportProblem({ area, what: t("The change to {thing} wasn't saved", { thing }), why: t("Core couldn't write its settings file just now"),
    action: { label: t("Try again"), run: retry }, error });
}

/** A failure that needs no notice but must not vanish: one warning line in aster.log. */
export function warnQuietly(area: string, what: string, error?: unknown): void {
  const tag = /^[a-z][a-z0-9-]{0,23}$/.test(area) ? area : "notice";
  const raw = error === undefined ? "" : scrubDetail(error);
  coreLog("warn", `[core:${tag}] ${what}${raw ? `: ${raw}` : ""}`);
}

/** For `.catch(quiet("area", "what failed"))`: the same, as a ready catch handler. */
export const quiet = (area: string, what: string) => (error: unknown) => warnQuietly(area, what, error);
