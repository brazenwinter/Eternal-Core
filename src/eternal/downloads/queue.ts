// Core 3.3.0 (board T25Queue): the one download queue on the page: Rust's line (src-tauri/src/eternal/download_queue.rs),
// and Aster's activity rows with their place in it, its words, and what X can do.
import { create } from "zustand";
import { gameById, pauseSteamTransfer, startInstall, toast, useStore } from "../../store";
import type { ActivityRow } from "../../activityRows";
import { api, isTauri } from "../../api";
import { errorText, t } from "../../i18n";
import { installLabel, size, SOURCE_NAME, speedText } from "../../util";
import { launcherInstallStatus } from "../../storeInstall";
import { coreSteamCancel } from "../devices/steamInstall";
import { steamPhase } from "../devices/steamPhase";
import { quiet } from "../notices/problem";
import { useResume } from "../resume/api";
import { setCoreGameSettings } from "../game/prefs";
import type { Source } from "../../types";
import { inOrder, placeOf, stagedWords, steamCanCancel, type Act, type Download, type LineRow, type Place, type Say, type StagedWhat } from "./queueRules";

type Staged = { id: string; what: StagedWhat };
type Snapshot = { line: LineRow[]; staged: Staged[] };
export const useDownloadLine = create<Snapshot>(() => ({ line: [], staged: [] }));
export const say: Say = { t, size, speed: speedText };

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(`plugin:eternal|${command}`, args);
}

/** Core 3.5.0 (his 3.4.0 tour, item 36): only the main window asks Rust for the line. A second window that loads this file
 *  (the monitor's dock, an overlay: each has `?overlay=` in its address) has no permission for Core's commands, by design,
 *  and asked at every start ("download_queue_state not allowed by ACL" in his log). It keeps the empty line. */
export const asksForTheLine = (search: string) => !new URLSearchParams(search).get("overlay");
const mainWindow = typeof location !== "undefined" && asksForTheLine(location.search);

let asking = 0;
function readLine() {
  if (!mainWindow) return;
  window.clearTimeout(asking);
  asking = window.setTimeout(() => void call<Snapshot>("download_queue_state").then((now) => useDownloadLine.setState(now), quiet("downloads", "the queue didn't answer")), 300);
}
if (isTauri && mainWindow) {
  void import("@tauri-apps/api/event").then(({ listen }) => listen<Snapshot>("core-download-queue", ({ payload }) => useDownloadLine.setState(payload)))
    .then(readLine, quiet("downloads", "the queue isn't heard"));
  // What went in, or was put aside until Steam is free, isn't a move of the line: read again when a transfer ends.
  api.on("install-progress", (payload) => {
    if (["done", "untracked", "canceled", "error"].includes((payload as { state: string }).state)) readLine();
  });
}

// Game settings › Check the files says when it last ran, and how it ended.
const noteCheck = (payload: unknown) => {
  const { id, ok, error } = payload as { id?: string; ok?: boolean; error?: string };
  if (!id || !gameById(id) || (!ok && error)) return; // it didn't run to its end
  void setCoreGameSettings(id, { filesChecked: { at: Date.now(), ok: ok === true } }).catch(quiet("downloads", "the check's day wasn't kept"));
};
if (isTauri) { api.on("steam-files-checked", noteCheck); api.on("ubisoft-files-checked", noteCheck); }

export function queueAct(id: string, action: Act) {
  void call<void>("download_queue_act", { id, action }).catch((error) => toast(errorText(error), "warn", "installs", id));
}

/** An activity row with its place in the queue. */
export type QueueRow = ActivityRow & { queue?: { place: Place; download: Download; bytes?: number; pause?: () => void } };

/** The game in the way of a download that waits for Steam to be free: running, or suspended in Quick Resume. */
function inTheWay(): string | undefined {
  const running = useStore.getState().running.find((entry) => entry.detected && gameById(entry.id)?.kind !== "app");
  return (running && gameById(running.id)?.name) ?? useResume.getState().suspended[0]?.title;
}

function decorate(row: ActivityRow, line: readonly LineRow[]): QueueRow {
  const id = row.id.slice("install:".length);
  const install = useStore.getState().installs[id];
  if (row.kind !== "install" || !row.id.startsWith("install:") || !install || row.state === "stopping") return row;
  const game = gameById(id);
  const source = (game?.source ?? id.split(":", 1)[0]) as Source;
  const steam = source === "steam";
  const place = placeOf(line, id, row.state);
  // A step the store or Core itself describes better than bytes do.
  const step = install.phase || install.state === "client" || row.idle || row.state !== "running" || (steam && steamPhase(id)) || row.secondary?.startsWith("Waiting for ")
    ? (game && launcherInstallStatus(game, install)) ?? row.secondary ?? installLabel(install) : undefined;
  const bytes = install.total > 0 ? install.total : !install.update && game?.sizeBytes ? game.sizeBytes : undefined;
  const download: Download = {
    store: SOURCE_NAME[source] ?? t("Store"), steam, place, done: install.downloaded, total: install.total, speed: row.speed,
    kind: install.content === "dlc" ? "dlc" : install.update ? "update" : undefined, size: game?.sizeBytes ?? undefined,
    step, why: install.state === "paused" && install.error ? errorText(install.error) : undefined,
  };
  const waits = place.section !== "now" && install.downloaded === 0;
  const confirmation = waits
    ? { title: t("Take {name} out of the queue?", { name: row.title }), description: t("Nothing has been downloaded yet.") }
    : { title: t("Cancel download?"), description: install.update ? t("{name} stays as it is now.", { name: row.title }) : t("What's here so far goes too. You can download it again any time.") };
  const cancel = steam ? (game && steamCanCancel(place, game.installed) ? { kind: "cancel" as const, run: () => coreSteamCancel(game), confirmation } : undefined)
    : row.action?.kind === "cancel" ? { ...row.action, confirmation: row.action.confirmation ?? confirmation } : row.action;
  const pause = place.acts.includes("pause") ? () => queueAct(id, "pause") : row.action?.kind === "pause" ? () => pauseSteamTransfer(id) : undefined;
  const resume = place.acts.includes("resume") ? () => queueAct(id, "resume")
    // One whose program is missing opens its page, where he picks it.
    : row.resume ?? (!steam && game?.managedInstall && !game.installed && install.state === "paused" && install.errorCode !== "store.program_missing" ? () => void startInstall(game, true) : undefined);
  return { ...row, resume, action: cancel, queue: { place, download, bytes, pause } };
}

/** The downloads waiting for Steam to be free to go in, each with what it waits for. */
function stagedRows(staged: readonly Staged[], rows: readonly ActivityRow[]): QueueRow[] {
  return staged.filter(({ id }) => !rows.some((row) => row.gameId === id && row.kind === "install")).flatMap(({ id, what }): QueueRow[] => {
    const game = gameById(id);
    if (!game) return [];
    const words = stagedWords(what, inTheWay(), t);
    const steam = game.source === "steam"; // else its store's own programs (Visual C++, DirectX)
    const place: Place = { section: "now", route: steam ? "steamLibrary" : "store", acts: [] };
    return [{ id: `core-staged:${id}`, kind: "install", state: "processing", title: game.name, gameId: id, icon: "install-start",
      image: game.art.squareCover?.[0] ?? game.art.cover[0], secondary: words, progress: { done: 1, total: 1, unit: "percent" },
      open: () => useStore.setState({ detailsId: id, overlay: null }),
      queue: { place, download: { store: SOURCE_NAME[game.source], steam, place, done: 0, total: 0, step: words } } }];
  });
}

/** Every activity, downloads first in the queue's order. */
export function useQueueRows(rows: readonly ActivityRow[]): QueueRow[] {
  const { line, staged } = useDownloadLine();
  useStore((state) => state.installs);
  useStore((state) => state.running);
  useResume((state) => state.suspended);
  const all = [...rows.map((row) => decorate(row, line)), ...stagedRows(staged, rows)];
  return inOrder(all, (row) => row.queue?.place);
}
