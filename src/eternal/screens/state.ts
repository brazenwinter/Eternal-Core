// Core 3.3.0 (board T25Screen): the screen for Core and his games. Rust owns the trial (screen_choice.rs): it moves Core and
// takes it back after 15 seconds by itself, because this page may be on a screen he can't see. Here: what is on, the two
// Settings rows, and saving a kept choice.
import { useEffect, useRef } from "react";
import { create } from "zustand";
import { isTauri } from "../../api";
import { patchAster } from "../../aster";
import { errorText, t } from "../../i18n";
import { toast, useStore } from "../../store";
import { core } from "../coreApi";
import { coreMarksOn } from "../shell/marks";
import { WINDOWS_MAIN, coreScreen, keptPatch, screenNames, type ScreenStatus } from "./rules.ts";
import { lowerScreenRows } from "./LowerScreen";
import { refreshSecond, useSecond } from "./second"; // Core 3.3.0 (S1): Two-screen games, under the picture

type Trying = { display: string; until: number };
export const useScreens = create<{ status: ScreenStatus | null; trying: Trying | null; busy: boolean }>(() => ({ status: null, trying: null, busy: false }));

const run = async <T,>(work: () => Promise<T>): Promise<T | undefined> => {
  useScreens.setState({ busy: true });
  try { return await work(); }
  catch (error) { toast(t(errorText(error)), "warn"); return undefined; }
  finally { useScreens.setState({ busy: false }); }
};

export async function refreshScreens() {
  if (!isTauri) return;
  const status = await core<ScreenStatus>("core_screens").catch(() => null);
  if (status) useScreens.setState({ status });
}

/** Moves Core there for 15 seconds; KeepScreen.tsx asks. */
export async function tryScreen(display: string) {
  const { busy, trying } = useScreens.getState();
  if (busy || trying) return;
  const status = await run(() => core<ScreenStatus>("core_screen_try", { display }));
  if (status) useScreens.setState({ status, trying: status.trying == null ? null : { display, until: performance.now() + status.trying } });
}

/** "Go back", or nobody answered (Rust is back already then, and this only tidies up). */
export async function screenBack() {
  // 3.4.0 (N1405): not while "Keep it" saves; the keep ends the trial itself, kept or not.
  const { trying, busy } = useScreens.getState();
  if (!trying || busy) return;
  useScreens.setState({ trying: null });
  const status = await run(() => core<ScreenStatus>("core_screen_done", { kept: false }));
  if (status) useScreens.setState({ status });
}

/** "Keep it": the clock stops, the choice is saved, then Rust lets go of the trial. A choice that can't be saved goes back. */
export async function screenKeep() {
  const { trying, busy } = useScreens.getState();
  if (!trying || busy) return;
  await run(async () => {
    const inTime = await core<boolean>("core_screen_keep");
    let saved = false;
    try {
      if (inTime) {
        await patchAster(keptPatch(trying.display, useStore.getState().settings?.aster?.outputMainInGaming));
        saved = true;
      }
    } finally {
      const status = await core<ScreenStatus>("core_screen_done", { kept: saved }).catch(() => null);
      useScreens.setState({ trying: null, ...(status ? { status } : {}) });
    }
  });
}

type Monitor = { value: string; options: { id: string }[]; select: (id: string) => void } | undefined;

/** Settings.tsx, once: keeps the list fresh while Video shows, and points Aster's resolution, refresh rate and HDR rows at
 *  Core's screen (Aster picks that with a row of its own, which Core leaves out: one screen, one place to choose it). */
export function useCoreScreens(active: boolean, display: { monitor: Monitor; busy: boolean; pending: boolean }) {
  const status = useScreens((state) => state.status);
  useScreens((state) => state.trying);
  useSecond((state) => state.layout); // S1: the Two-screen games rows follow the monitor coming and going
  const asked = useRef("");
  useEffect(() => {
    if (!isTauri) return;
    let live = true;
    let off = () => {};
    void import("@tauri-apps/api/event").then(({ listen }) => listen<{ back?: boolean }>("core-screens", ({ payload }) => {
      if (payload?.back) useScreens.setState({ trying: null });
      void refreshScreens();
    })).then((stop) => { if (live) off = stop; else stop(); }, () => {});
    return () => { live = false; off(); };
  }, []);
  useEffect(() => {
    if (!active || !isTauri) return;
    void refreshScreens();
    void refreshSecond();
    const again = () => void refreshScreens();
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [active]);
  const wanted = status ? coreScreen(status)?.id : undefined;
  const { monitor, busy, pending } = display;
  useEffect(() => {
    if (!active || !coreMarksOn() || !wanted || !monitor || busy || pending) return;
    if (monitor.value === wanted) { asked.current = ""; return; }
    // Once per screen: a list that is a moment behind must not start a loop.
    if (asked.current === wanted || !monitor.options.some(({ id }) => id === wanted)) return;
    asked.current = wanted;
    monitor.select(wanted);
  }, [active, wanted, monitor, busy, pending]);
}

type Row = { kind: "toggle"; id: string; label: string; detail?: string; value: boolean; set: (value: boolean) => void }
  | { kind: "button"; id: string; label: string; description: string; run: () => void;
      choices: { selected: string; options: { id: string; label: string }[]; choose: (value: string) => void; display?: string } }
  | { kind: "group"; label: string };

/** The two rows under the picture. With one screen on and nothing chosen there is nothing to choose, so neither shows. */
export function screenRows(): Row[] {
  const { status } = useScreens.getState();
  if (!status || (status.screens.length < 2 && !status.away)) return [];
  const prefs = useStore.getState().settings?.aster;
  const names = screenNames(status.screens);
  const chosen = status.chosen;
  return [
    { kind: "group", label: t("Screen") },
    { kind: "button", id: "display-output", label: t("Screen for Core and your games"), // Aster's own ids, so its icons fit
      description: status.away ? t("It's off or unplugged now. Core goes back to it once it returns") : t("Games open here too, even if they ask for another"),
      run: () => {}, choices: {
        selected: status.away ? "" : chosen ?? WINDOWS_MAIN,
        display: status.away ? t("Not on now") : chosen ? names.get(chosen) : t("Windows' main screen"),
        options: [...status.screens.map((screen) => ({ id: screen.id, label: names.get(screen.id) ?? screen.name })), { id: WINDOWS_MAIN, label: t("Windows' main screen") }],
        choose: (id) => { if (id !== (chosen ?? (status.away ? "" : WINDOWS_MAIN))) void tryScreen(id); },
      } },
    ...(chosen || status.away ? [{ kind: "toggle" as const, id: "display-output-main", label: t("Make it the main screen in Gaming Mode"),
      detail: t("Goes back to how it was when you leave"), value: prefs?.outputMainInGaming === true,
      set: (outputMainInGaming: boolean) => { void patchAster({ outputMainInGaming }).then(refreshScreens, (error) => toast(errorText(error), "warn")); } }] : []),
  ];
}

const ASTER_SCREEN_ROWS = new Set(["display-output", "display-output-main", "display-monitor"]);
/** Settings › Video in Core's look: the screen first, then what it shows; Aster's own three rows for it are this one. */
export function withScreenRows<R extends { kind: string; id?: string; label?: string }>(rows: R[]): R[] {
  const own = rows.filter((row) => !(row.id && ASTER_SCREEN_ROWS.has(row.id)));
  const picture = ["resolution", "refresh-rate", "hdr"].flatMap((id) => own.filter((row) => row.id === id))
    .map((row) => row.id === "resolution" ? { ...row, label: t("Resolution") } : row);
  const screen = screenRows() as unknown as R[];
  const heading = screen.length ? [] : picture.length ? [{ kind: "group", label: t("Screen") } as unknown as R] : [];
  const lower = lowerScreenRows() as unknown as R[];
  return [...screen, ...heading, ...picture, ...lower, ...own.filter((row) => !picture.some((other) => other.id === row.id))];
}
