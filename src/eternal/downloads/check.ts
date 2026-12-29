// Core 2.4.0 (2.3.0 tour, "downloads don't work, stuck on starting (this is getting ridiculous)"; plan item 1, board
// T23Downloads): the Downloads check's state, opened from Settings › Gaming Mode › Steam (for the last Steam download
// Core tried) or from X › Check why on a stuck row (for that game). It reads only (src-tauri/src/eternal/steam_check.rs)
// until he presses Try Remote Downloads, Try Steam's queue or Try quiet restart. Nothing here imports the store
// statically (the store imports steamInstall.ts, which opens this).
import { create } from "zustand";
import { coreLog } from "./log";

export type CheckLine = { key: string; ok: boolean | null; label: string; detail: string };
export type CheckReport = { lines: CheckLine[]; remoteReady: boolean; queueReady: boolean; blocker?: string | null; blockerId?: string | null };
export type Route = "remote" | "queue" | "restart";
export type Tried = { route: Route; line: string; downloading: boolean };
export type CheckTarget = { id: string; name: string };

type CheckState = {
  open: boolean;
  target: CheckTarget | null;
  report: CheckReport | null;
  checking: boolean;
  trying: Route | null;
  tried: (Tried & { at: number }) | null;
  at: number | null;
};

export const useDownloadsCheck = create<CheckState>(() => ({
  open: false, target: null, report: null, checking: false, trying: null, tried: null, at: null,
}));

/** The last Steam game Core tried to download (steamInstall.ts), for the check opened from Settings. */
let lastTarget: CheckTarget | null = null;
export function noteDownloadTarget(target: CheckTarget) { lastTarget = target; }

/** The route's name, for the page and the row's words. */
export const ROUTE_NAME: Record<Route, string> = { remote: "Remote Downloads", queue: "Steam's queue", restart: "Quiet restart" };

async function invokeCore<T>(command: string, args: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(`plugin:eternal|${command}`, args);
}

/** Opens the check for a game (X › Check why), or the last one Core tried (Settings), and runs it. */
export function openDownloadsCheck(target?: CheckTarget) {
  const chosen = target ?? lastTarget;
  if (chosen) lastTarget = chosen;
  const keep = useDownloadsCheck.getState();
  const same = keep.target?.id === chosen?.id;
  useDownloadsCheck.setState({ open: true, target: chosen ?? null, report: same ? keep.report : null, tried: same ? keep.tried : null });
  void runCheck();
}

export function closeDownloadsCheck() { useDownloadsCheck.setState({ open: false }); }

/** Every step, read again. Read only. */
// Core 3.4.0 (code check N0365): results are written only while the check is still for the same game; when another
// game's "Check why" opened meanwhile, its own check runs once this one ends.
const sameTarget = (id: string | undefined) => useDownloadsCheck.getState().target?.id === id;

export async function runCheck() {
  const { target, checking } = useDownloadsCheck.getState();
  if (checking) return;
  useDownloadsCheck.setState({ checking: true });
  try {
    const report = await invokeCore<CheckReport>("steam_download_check", { id: target?.id ?? null, name: target?.name ?? null });
    coreLog("info", "[core:downloads] check", target?.id ?? "no game", report.lines.map((line) => `${line.ok === true ? "✓" : line.ok === false ? "✗" : "·"} ${line.label}`).join(" | "));
    if (sameTarget(target?.id)) useDownloadsCheck.setState({ report, at: Date.now() });
  } catch (error) {
    coreLog("warn", "[core:downloads] check failed", error);
    if (sameTarget(target?.id)) useDownloadsCheck.setState({ report: { lines: [{ key: "error", ok: false, label: "Downloads check", detail: "Core couldn't run the check just now" }], remoteReady: false, queueReady: false }, at: Date.now() });
  } finally {
    useDownloadsCheck.setState({ checking: false });
  }
  const now = useDownloadsCheck.getState();
  if (!sameTarget(target?.id) && now.open && !now.report) void runCheck();
}

export async function tryRoute(route: Route, beforeTry?: (target: CheckTarget) => Promise<void> | void) {
  const { target, trying } = useDownloadsCheck.getState();
  if (!target || trying) return;
  useDownloadsCheck.setState({ trying: route });
  try {
    await beforeTry?.(target);
    const tried = await invokeCore<Tried>("steam_download_try", { id: target.id, name: target.name, route });
    coreLog("info", "[core:downloads] try", route, target.id, tried.line);
    if (sameTarget(target.id)) useDownloadsCheck.setState({ tried: { ...tried, at: Date.now() } });
  } catch (error) {
    coreLog("warn", "[core:downloads] try", route, error);
    if (sameTarget(target.id)) useDownloadsCheck.setState({ tried: { route, line: "Core couldn't run it just now", downloading: false, at: Date.now() } });
  } finally {
    useDownloadsCheck.setState({ trying: null });
  }
  void runCheck();
}

/** The only line that may call downloads working (the review's rule). */
export const DOWNLOADING_LINE = "Steam is downloading it";
