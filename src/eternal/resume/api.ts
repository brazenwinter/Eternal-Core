// Core 2.1.0: Quick Resume, the frontend contract (Rust: src-tauri/src/eternal/resume.rs). The Control Center's widgets
// (Quick Resume, Now Playing, Close game) read and act through this file only:
//
//   useSuspendedGames()            the suspended games, newest first: { id, title, suspendedAt (ms), memoryBytes }
//   resumeGame(id)                 resumes it through Warp's "Resuming" screen and brings it to the front
//   suspendGame(id)                suspends a running game; rejects with an Error whose message is the one plain reason
//   closeGame(id, { fully })       fully: closes it (a suspended game is let go first, so it can save). Not fully: suspends
//                                  it when it may be, else closes it fully and says why (unless `quiet`). Resolves to
//                                  { suspended, reason? }
//   canSuspend(id) / useCanSuspend(id)   { ok, reason? }, synchronous, from a store Rust's events keep fresh
//   setNeverSuspend(id, on) / useNeverSuspend(id)   the game's "Never suspend"
//   isSuspended(id) / useIsSuspended(id), forceCloseGame(id), useQuickResumeFree() (commit free, bytes)
//
// Game ids are the library's own ids. A suspended game stays in Aster's running list (its processes are alive) but
// store.ts's `gamesRunning` leaves it out (parked.ts), so Home, the update offer and the pad treat it as not playing.
import { create } from "zustand";
import { api, isTauri } from "../../api";
import { errorText, t } from "../../i18n";
import { notify } from "../../notifications";
import { closeRunning, gameById, switchTo, useStore } from "../../store";
import { core } from "../coreApi";
import { eternalSettings, setEternal, useEternal } from "../settings";
import { isTool } from "../utilities";
import { setParked } from "./parked";
import { isEmulatedGame } from "../../views/libraryView"; // Core 3.3.0: an emulated game writes its save as it closes
import { beginQuietClose, closedLogLine, endQuietClose, LEAVE_MS } from "./quietClose";

export interface SuspendedGame {
  id: string;
  title: string;
  /** Unix ms. */
  suspendedAt: number;
  /** What it holds in RAM and the page file, measured when it was suspended. */
  memoryBytes: number;
}

export interface SuspendVerdict { ok: boolean; reason?: string }

type Snapshot = { suspended: SuspendedGame[]; verdicts: Record<string, SuspendVerdict>; freeBytes: number; lost: string[] };
type Phase = {
  id: string; title: string; reason?: string; sleep?: boolean;
  phase: "suspended" | "resuming" | "resumed" | "failed" | "closing" | "closed" | "ended" | "made-room" | "kept" | "running";
};

interface ResumeState {
  suspended: SuspendedGame[];
  verdicts: Record<string, SuspendVerdict>;
  freeBytes: number;
  /** The game Warp's "Resuming" screen is showing, while it resumes. */
  resuming: { id: string; title: string; suspendedAt: number | null; run: number } | null;
  /** How the last resume ended (Warp lifts on it). */
  ended: { run: number; ok: boolean } | null;
}

export const useResume = create<ResumeState>(() => ({ suspended: [], verdicts: {}, freeBytes: 0, resuming: null, ended: null }));

const EMPTY: SuspendedGame[] = [];

// ---- Reading ----------------------------------------------------------------------------------------------------

export function useSuspendedGames(): SuspendedGame[] {
  watchResume();
  return useResume((state) => state.suspended ?? EMPTY);
}

export function suspendedGames(): SuspendedGame[] { return useResume.getState().suspended; }

export function isSuspended(id: string): boolean { return useResume.getState().suspended.some((game) => game.id === id); }

export function useIsSuspended(id: string | null | undefined): boolean {
  watchResume();
  return useResume((state) => !!id && state.suspended.some((game) => game.id === id));
}

/** Commit Windows can still hand out (RAM and page file), for "11.4 GB held · 18 GB free". */
export function useQuickResumeFree(): number { return useResume((state) => state.freeBytes); }

export function useNeverSuspend(id: string | null | undefined): boolean {
  const list = useEternal("neverSuspend");
  return !!id && list.includes(id);
}

function verdictFor(id: string, verdicts: Record<string, SuspendVerdict>, suspended: SuspendedGame[]): SuspendVerdict {
  if (!isTauri) return { ok: false, reason: t("Quick Resume needs the app.") };
  const prefs = eternalSettings();
  if (!prefs.quickResume) return { ok: false, reason: t("Quick Resume is off in Settings.") };
  const game = gameById(id);
  if (prefs.neverSuspend.includes(id)) return { ok: false, reason: t("You set {game} to never suspend.", { game: game?.name ?? t("this game") }) };
  if (game && isTool(game)) return { ok: false, reason: t("That's a tool, not a game.") };
  if (suspended.some((entry) => entry.id === id)) return { ok: false, reason: t("It's already suspended.") };
  const known = verdicts[id];
  if (known) return known;
  const running = useStore.getState().running.some((entry) => entry.id === id && entry.detected);
  return { ok: false, reason: running ? t("Core is still checking this game.") : t("It isn't running.") };
}

/** Whether a running game may be suspended now, and if not, one plain reason. Synchronous: Rust re-checks every
 *  running game every 3 seconds and on each change, and the settings are read here at once. */
export function canSuspend(id: string): SuspendVerdict {
  watchResume();
  const state = useResume.getState();
  return verdictFor(id, state.verdicts, state.suspended);
}

export function useCanSuspend(id: string | null | undefined): SuspendVerdict {
  watchResume();
  const verdicts = useResume((state) => state.verdicts);
  const suspended = useResume((state) => state.suspended);
  useEternal("neverSuspend");
  useEternal("quickResume");
  useStore((state) => state.running);
  return id ? verdictFor(id, verdicts, suspended) : { ok: false };
}

/** "12 min ago", "2 h ago", "yesterday", "Dec 18": how long a game has been suspended, as the widget says it. */
export function agoText(at: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 1) return t("just now");
  if (minutes < 60) return t("{n} min ago", { n: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t("{n} h ago", { n: hours });
  if (hours < 48) return t("yesterday");
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// ---- Acting -----------------------------------------------------------------------------------------------------

/** Runs `then` once the next frame is drawn (or after 150 ms when the page isn't drawing). */
function afterPaint(then: () => void) {
  let done = false;
  const run = () => { if (!done) { done = true; then(); } };
  requestAnimationFrame(() => requestAnimationFrame(run));
  window.setTimeout(run, 150);
}

let runs = 0;
function showResuming(id: string, title?: string) {
  const entry = useResume.getState().suspended.find((game) => game.id === id);
  const current = useResume.getState().resuming;
  if (current?.id === id) return current.run;
  const run = ++runs;
  useResume.setState({ resuming: { id, title: title ?? entry?.title ?? gameById(id)?.name ?? "", suspendedAt: entry?.suspendedAt ?? null, run }, ended: null });
  return run;
}

function endResuming(id: string, ok: boolean) {
  const current = useResume.getState().resuming;
  if (current?.id === id) useResume.setState({ ended: { run: current.run, ok } });
}

/** Resumes a suspended game: Warp's "Resuming" screen comes up first, then the game is let go and brought forward. */
export async function resumeGame(id: string): Promise<void> {
  if (!isTauri) return;
  if (!isSuspended(id)) {
    // Not suspended (any more): just back into it, as the taskbar would.
    return switchTo(id);
  }
  if (!(await import("../saves/api").then((saves) => saves.savesBeforeResume(id)).catch(() => true))) return; // Core 3.1.0: RomM's newer save asks first
  showResuming(id);
  await new Promise<void>((resolve) => afterPaint(resolve));
  try {
    await core("resume_resume", { id });
    endResuming(id, true);
  } catch (error) {
    endResuming(id, false);
    notify(errorText(error), "warn");
  }
}

/** Suspends a running game. Rejects with the one plain reason when Core won't. */
export async function suspendGame(id: string): Promise<SuspendedGame> {
  const verdict = canSuspend(id);
  if (!verdict.ok && verdict.reason !== t("Core is still checking this game.")) throw new Error(verdict.reason ?? t("Core won't suspend it."));
  try {
    return await core<SuspendedGame>("resume_suspend", { id });
  } catch (error) {
    throw new Error(errorText(error));
  }
}

/** Closes a game. `fully: false` suspends it when it may be suspended, otherwise closes it fully and says why (a notice,
 *  unless `quiet`). A suspended game closing fully is let go first, so it hears the request to close and can save. */
/** 3.4.0 (code check 30): games being suspended now; a second Close during that waits for nothing and closes nothing. */
const suspending = new Set<string>();

export async function closeGame(id: string, options: { fully: boolean; quiet?: boolean }): Promise<{ suspended: boolean; reason?: string }> {
  let reason: string | undefined;
  // 3.4.0 (code check 30): Close on a game that is (being) suspended leaves it suspended. Only Close fully ends it; a second
  // tap during the suspend used to be refused as "already suspended" and then end the game without saving.
  if (!options.fully && (suspending.has(id) || isTauri && isSuspended(id))) return { suspended: true };
  if (!options.fully && isTauri && !isSuspended(id)) {
    let verdict = useResume.getState().verdicts[id] ? canSuspend(id) : null;
    if (!verdict) verdict = await core<SuspendVerdict>("resume_check", { id }).catch(() => ({ ok: false, reason: t("Core couldn't check it.") }));
    // The settings' own reasons (Never suspend, Quick Resume off) come first.
    const local = verdictFor(id, { [id]: verdict }, useResume.getState().suspended);
    if (local.ok) {
      suspending.add(id);
      try {
        await suspendGame(id);
        return { suspended: true };
      } catch (error) {
        if (isSuspended(id)) return { suspended: true }; // it went in after all (another request's)
        reason = errorText(error);
      } finally { suspending.delete(id); }
    } else {
      reason = local.reason;
    }
    if (reason && !options.quiet) {
      const game = gameById(id)?.name ?? t("The game");
      notify(t("{game} can't be suspended, so it's closing fully. {reason}", { game, reason }), "info");
    }
  }
  if (isSuspended(id)) {
    await closeSuspended(id);
    return { suspended: false, reason };
  }
  await closeRunning(id);
  return { suspended: false, reason };
}

/** Core 2.5.0 (2.4.0 tour: "no warp if closing suspended game, a different notification would work better"): a
 *  suspended game closing fully. No Warp (nothing of it is on screen); its card dims and slides out first; then it is
 *  closed; then one notice under the clock with its cover: "<Game> closed · 4.7 GB freed", and the log line.
 *  Core 3.3.0 (his 3.2.0 tour I3, his default on the question): Close fully ends it at once, frozen as it is, without
 *  waking it. Waking it first let it draw a bright frame through the Control Center before it ended, and the label
 *  already says what wasn't saved is lost.
 *  An emulated game still closes the 3.2.0 way (`endsFrozen`): it's let go off screen (quiet_close.rs) and asked to close.
 *  RetroArch writes the game's own save only as it closes, so ending it frozen lost a save made inside the game, and
 *  "Save before closing an emulator" couldn't save. */
async function closeSuspended(id: string) {
  const entry = useResume.getState().suspended.find((game) => game.id === id);
  const name = gameById(id)?.name ?? entry?.title ?? t("The game");
  const bytes = entry?.memoryBytes ?? 0;
  beginQuietClose(id);
  const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!reduced) await new Promise((done) => setTimeout(done, LEAVE_MS));
  let forced = false;
  let refused = false; // Core 3.4.0 (code check 36): the close itself said no (it's suspended again or still running)
  try {
    if (endsFrozen(gameById(id))) {
      await core("resume_force_close", { id });
      forced = true;
      api.log("info", `[core:close] ${name}: Close fully ended it at once, without waking it`);
      await goneFromRunning(id, FORCE_GONE_MS);
    } else {
      api.log("info", `[core:close] ${name}: an emulated game, so it wakes off screen to write its save, then closes`);
      refused = (await closeRunning(id)) === false;
    }
  } catch (error) {
    // It couldn't be ended frozen (it ended meanwhile, or Windows refused): the usual close, which says why if it fails.
    api.log("warn", `[core:close] ${name}: couldn't end it frozen (${errorText(error)}); closing it the usual way`);
    refused = (await closeRunning(id)) === false;
  } finally {
    // The close failed only when the game is suspended again, or still running and no longer closing (closeRunning said why).
    const state = useStore.getState();
    const failed = !forced && (refused || isSuspended(id) || state.running.some((game) => game.id === id) && !state.closing.includes(id));
    if (failed) endQuietClose(id);
    else {
      // Core 3.5.0 (his 3.4.0 tour, item 4): the "closed" notice is gone; the log line keeps what was freed. "Suspended"
      // still speaks, since that one tells him where the game went.
      api.log("info", closedLogLine(name, bytes));
      // The Warp check reads the mark while the store's closing list holds the game: it goes once that is over.
      setTimeout(() => endQuietClose(id), 25_000);
    }
  }
}

/** Whether Close fully may end this suspended game frozen as it is. Never an emulated one: its save may still be unwritten. */
const endsFrozen = (game: Parameters<typeof isEmulatedGame>[0] | null) => !!game && !isEmulatedGame(game); // one Core doesn't know wakes too: a save can't be got back

/** 3.3.0 (I3): how long Close fully waits for Core's list of running games to drop a game it ended frozen. */
const FORCE_GONE_MS = 3000;

/** Resolves once the store's running list no longer holds the game, or after `limit` ms. */
function goneFromRunning(id: string, limit: number): Promise<void> {
  return new Promise((done) => {
    const started = Date.now();
    const look = () => {
      if (!useStore.getState().running.some((game) => game.id === id) || Date.now() - started > limit) { done(); return; }
      setTimeout(look, 100);
    };
    look();
  });
}

/** Ends a suspended game at once, frozen as it is (nothing saved): for one that won't close. False when Windows refused. */
export async function forceCloseGame(id: string): Promise<boolean> {
  try { await core("resume_force_close", { id }); return true; }
  catch (error) { notify(errorText(error), "warn"); return false; }
}

/** The game's "Never suspend". Rust reads the same setting before every suspend. */
export function setNeverSuspend(id: string, on: boolean): Promise<void> {
  const list = eternalSettings().neverSuspend.filter((entry) => entry !== id);
  return setEternal({ neverSuspend: on ? [...list, id] : list });
}

// ---- Rust's events ----------------------------------------------------------------------------------------------

/** One of a few ways to say each thing, so the same line doesn't come back word for word. */
function pick(lines: string[]): string { return lines[Math.floor(Math.random() * lines.length)]; }

function apply(snapshot: Snapshot) {
  const suspended = [...(snapshot.suspended ?? [])].sort((a, b) => b.suspendedAt - a.suspendedAt);
  useResume.setState({ suspended, verdicts: snapshot.verdicts ?? {}, freeBytes: snapshot.freeBytes ?? 0 });
  // Aster's own selectors (gamesRunning) read parked.ts: a new running list makes them look again.
  if (setParked(suspended)) useStore.setState((state) => ({ running: [...state.running] }));
}

/** A Close game that suspended instead: Warp's early black cover (build/2.1-warp's `beginWarpClose`, where a caller put
 *  it up before the panel closed) lifts again. Read loosely, so this works with or without that export. */
function liftWarpClose(id: string) {
  void import("../motion/warp").then((warp) => {
    const cancel = (warp as unknown as { cancelWarpClose?: (id: string) => void }).cancelWarpClose;
    if (typeof cancel === "function") cancel(id);
  }, () => {});
}

function onPhase(phase: Phase) {
  const game = phase.title || gameById(phase.id)?.name || t("The game");
  switch (phase.phase) {
    case "resuming": showResuming(phase.id, phase.title); break;
    case "resumed": endResuming(phase.id, true); break;
    case "failed": endResuming(phase.id, false); break;
    case "suspended":
      liftWarpClose(phase.id);
      if (!phase.sleep) notify(pick([
        t("Suspended {game}. Quick Resume has it, right where you left off.", { game }),
        t("{game} is suspended. Back in seconds from Quick Resume.", { game }),
        t("{game} is on hold in Quick Resume.", { game }),
      ]), "info");
      break;
    case "ended": notify(t("{game} ended while it was suspended.", { game }), "info"); break;
    case "made-room": notify(t("Closed {game} to make room. It had a moment to save first.", { game }), "info"); break;
    case "kept": notify(t("{game} wouldn't close, so it stays suspended.", { game }), "warn"); break;
    // Core 3.4.0 (code check 36): it wouldn't close and couldn't be suspended again: said as it is.
    case "running": notify(t("{game} wouldn't close and couldn't be suspended again, so it's still running.", { game }), "warn"); break;
  }
}

let watching = false;

/** Starts once, in Core's main window only (never in an overlay window). Also started by the hooks above. */
export function watchResume() {
  if (watching || !isTauri || typeof window === "undefined" || new URLSearchParams(location.search).get("overlay")) return;
  watching = true;
  void import("@tauri-apps/api/event").then(({ listen }) => {
    void listen<Snapshot>("core-resume", ({ payload }) => apply(payload));
    void listen<Phase>("core-resume-phase", ({ payload }) => onPhase(payload));
  });
  void core<Snapshot>("resume_state").then((snapshot) => {
    apply(snapshot);
    const lost = snapshot.lost ?? [];
    if (lost.length) {
      const games = lost.length === 1 ? lost[0] : t("{count} suspended games", { count: lost.length });
      notify(t("Windows restarted, so {games} couldn't stay suspended.", { games }), "info");
    }
  }, () => {});
}
