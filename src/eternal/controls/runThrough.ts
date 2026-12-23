// Core 3.0.0 (M5, the review's "a controller run-through of every page before release"): a script presses its way through
// every page and fails where focus is lost, lands on nothing, or a button does nothing.
// Two halves. The plan and the judging are pure (./runThroughPlan.ts) and run in CI (runThrough.test.mjs), with a
// scan of every screen that binds buttons. The run itself needs a screen: Settings › System › "Controller run-through" opens
// each Orbit tab in turn and sends the presses through input.ts's own dispatch, as the keyboard does (a tap), then writes one line per press
// to the log, starting `[core:runthrough]`, and a summary. It never presses A (A can start a game, an app or a purchase) and
// never sends B where nothing opened (B on a tab goes Home); every sheet it opens it closes again with B.
import { create } from "zustand";
import { dispatch, type Action } from "../../input";
import { changed, judgeBack, judgePress, RUN_PRESSES, runThroughPlan, type Probe } from "./runThroughPlan";
import { t } from "../../i18n";
import { toast, useStore, type View } from "../../store";

// ---- The run (his PC) ------------------------------------------------------------------------------------------------------

export type RunProblem = { tab: string; press: string; what: string };
export const useRunThrough = create<{ running: boolean; at: string | null; problems: RunProblem[]; pages: number; finished: number | null }>(
  () => ({ running: false, at: null, problems: [], pages: 0, finished: null }));

const log = (line: string, level: "info" | "warn" = "info") => {
  void import("../../api").then(({ api }) => api.log(level, `[core:runthrough] ${line}`)).catch(() => {});
};
const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

let errors = 0;
function countErrors() {
  const bump = () => { errors++; };
  window.addEventListener("error", bump);
  window.addEventListener("unhandledrejection", bump);
  return () => { window.removeEventListener("error", bump); window.removeEventListener("unhandledrejection", bump); };
}

function describe(element: Element | null): string {
  if (!element) return "none";
  const html = element as HTMLElement;
  const name = html.getAttribute("aria-label") ?? html.dataset?.id ?? html.textContent?.trim().slice(0, 24) ?? "";
  return `${element.tagName.toLowerCase()}${html.className && typeof html.className === "string" ? `.${html.className.split(" ")[0]}` : ""}:${name}`;
}

function probe(): Probe {
  const state = useStore.getState();
  const active = document.activeElement;
  let focus: Probe["focus"] = "ok";
  if (!active || active === document.body || !active.isConnected) focus = "lost";
  else {
    const rect = active.getBoundingClientRect();
    if (rect.width * rect.height === 0) focus = "nothing";
    else if (rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth) focus = "offscreen";
  }
  const opened = document.querySelectorAll('dialog[open], [role="dialog"], [aria-modal="true"]').length;
  return { view: String(state.view), overlay: state.overlay ?? null, opened, focus, key: describe(active), errors };
}

/** Sends one press the way the keyboard does (a tap: holds answer as taps) and says whether a layer took it. */
async function press(action: Action): Promise<boolean> {
  const handled = !!dispatch(action, false, "interface");
  await wait(450);
  return handled;
}

/** Runs the whole thing from Settings and comes back there. */
export async function runControllerRunThrough(tabs: readonly View[]) {
  if (useRunThrough.getState().running) return;
  const plan = runThroughPlan(tabs.map(String));
  const problems: RunProblem[] = [];
  useRunThrough.setState({ running: true, problems: [], pages: plan.length, finished: null, at: null });
  toast(t("Running through every page with the controller. Hands off for about a minute."), "info");
  log(`start: ${plan.length} pages (${plan.join(", ")}); A is never pressed`);
  const stop = countErrors();
  const note = (tab: string, pressed: string, what: string) => { problems.push({ tab, press: pressed, what }); log(`${tab} ${pressed}: ${what}`, "warn"); };
  try {
    for (const tab of plan) {
      useRunThrough.setState({ at: tab });
      useStore.setState({ view: tab as View, overlay: null, detailsId: null, gameMenu: null });
      await wait(1200);
      const start = probe();
      log(`${tab}: open, focus ${start.focus} on ${start.key}`);
      if (start.focus !== "ok") note(tab, "open", `focus ${start.focus} when the page opened`);
      for (const step of RUN_PRESSES) {
        const before = probe();
        const handled = await press(step.press);
        const after = probe();
        const wrong = judgePress(step, handled, before, after);
        log(`${tab} ${step.press}: ${handled ? "taken" : "not taken"}, focus ${after.focus}${changed(before, after) ? `, now ${after.key}` : ", nothing moved"}`);
        if (wrong) note(tab, step.press, wrong);
        if (step.opens && changed(before, after) && after.view === before.view) {
          await press("b");
          const back = probe();
          const notBack = judgeBack(before, back);
          log(`${tab} ${step.press} then B: ${notBack ?? "closed"}`);
          if (notBack) note(tab, `${step.press}+b`, notBack);
        }
        // Anything that took the run off the page (a press that went somewhere): back to the page for the next press.
        if (probe().view !== tab) { note(tab, step.press, `went to ${probe().view}`); useStore.setState({ view: tab as View, overlay: null }); await wait(900); }
      }
    }
  } finally {
    stop();
    useStore.setState({ view: "settings" as View, overlay: null, detailsId: null, gameMenu: null });
    useRunThrough.setState({ running: false, at: null, problems, finished: Date.now() });
    log(`done: ${plan.length} pages, ${problems.length ? `${problems.length} problems` : "no problems"}`);
    toast(problems.length ? t("Run-through done: {n} things to look at (in the log)", { n: problems.length }) : t("Run-through done: every page answered."),
      problems.length ? "warn" : "good");
  }
}
