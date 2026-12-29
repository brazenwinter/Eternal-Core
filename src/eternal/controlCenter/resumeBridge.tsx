// Quick Resume as the Control Center sees it (Core 2.1.0). The engine (suspending a game's process, paging its memory
// out, waking it again) is build/2.1-resume's, in src/eternal/resume/api.ts, with this contract:
//
//   useSuspendedGames(): { id, title, suspendedAt, memoryBytes }[]
//   resumeGame(id)                       wake a suspended game and bring it to the front
//   suspendGame(id)                      suspend a running game
//   closeGame(id, { fully: boolean })    fully: true ends it (suspended or running); false suspends it when Core may,
//                                        else closes it fully with a notice; resolves { suspended, reason? }
//   canSuspend(id): { ok, reason? }      whether Core may suspend it (anti-cheat, online, admin…); may be a promise
//   setNeverSuspend(id, on)              a game that always closes fully
//
// That file may not exist on a branch without the engine, so it is loaded lazily through import.meta.glob (an empty
// match is simply no module); every caller here falls back to plain launch and close when it is missing.
import { useEffect, useState } from "react";
import { create } from "zustand";
import { errorText, t } from "../../i18n";
import { closeRunning, launchFromDetails, resumeGameWindow, toast, useStore } from "../../store";
import type { Game } from "../../types";
import { settingNotSaved } from "../notices/problem";

export type SuspendedGame = { id: string; title: string; suspendedAt: number; memoryBytes: number };
type Verdict = { ok: boolean; reason?: string };
type ResumeApi = {
  useSuspendedGames: () => SuspendedGame[];
  resumeGame: (id: string) => unknown;
  suspendGame: (id: string) => unknown;
  closeGame: (id: string, options: { fully: boolean }) => unknown;
  canSuspend: (id: string) => Verdict | Promise<Verdict>;
  setNeverSuspend: (id: string, on: boolean) => unknown;
  /** Optional, where the engine keeps the choice itself (build/2.1-resume does). */
  useNeverSuspend?: (id: string | null | undefined) => boolean;
  /** The engine's own suspended list, which is current even when no SuspendedFeed is mounted (3.4.0, N1258). */
  isSuspended?: (id: string) => boolean;
};

const modules = import.meta.glob("../resume/api.ts");
const loader = modules["../resume/api.ts"] as (() => Promise<Partial<ResumeApi>>) | undefined;

const useApi = create<{ api: ResumeApi | null; tried: boolean }>(() => ({ api: null, tried: false }));
/** Never suspend this game (a value button). Kept by the engine; mirrored here so the button shows it at once. */
const useNever = create<{ ids: Record<string, boolean> }>(() => ({ ids: {} }));
let loading: Promise<ResumeApi | null> | null = null;

function loadApi(): Promise<ResumeApi | null> {
  if (loading) return loading;
  loading = (loader ? loader() : Promise.resolve(null)).then((mod) => {
    const api = mod && typeof mod.resumeGame === "function" && typeof mod.useSuspendedGames === "function" ? mod as ResumeApi : null;
    useApi.setState({ api, tried: true });
    if (!api && loader) console.warn("[core] quick resume: src/eternal/resume/api.ts has no usable exports");
    return api;
  }, (error) => {
    console.warn("[core] quick resume: engine not loaded", error);
    useApi.setState({ api: null, tried: true });
    return null;
  });
  return loading;
}

/** The engine, once loaded (null when this build has none). */
export function useResumeApi(): ResumeApi | null {
  const api = useApi((state) => state.api);
  useEffect(() => { void loadApi(); }, []);
  return api;
}

/** Whether this build has Quick Resume's engine at all. */
export const resumeAvailable = () => !!loader;

// The engine's own hook can only be called once its module is here, so a small feeder component calls it and
// copies the list into a store everyone reads.
const useSuspendedStore = create<{ list: SuspendedGame[] }>(() => ({ list: [] }));
function Feeder({ hook }: { hook: () => SuspendedGame[] }) {
  const list = hook();
  useEffect(() => { useSuspendedStore.setState({ list: Array.isArray(list) ? list : [] }); }, [list]);
  return null;
}

function NeverFeeder({ hook, id }: { hook: (id: string) => boolean; id: string }) {
  const on = hook(id);
  useEffect(() => { useNever.setState((state) => state.ids[id] === on ? state : { ids: { ...state.ids, [id]: on } }); }, [id, on]);
  return null;
}

/** Mount where the suspended list is shown (the Quick Resume card, its extended view); `never` also follows that game's
 *  Never suspend choice from the engine. */
export function SuspendedFeed({ never }: { never?: string }) {
  const api = useResumeApi();
  if (!api) return null;
  return <>
    <Feeder hook={api.useSuspendedGames} />
    {never && api.useNeverSuspend && <NeverFeeder key={never} hook={api.useNeverSuspend} id={never} />}
  </>;
}

export const useSuspended = () => useSuspendedStore((state) => state.list);

/** A game's suspend verdict, read when shown (undefined while it's being asked). */
export function useCanSuspend(id: string | null | undefined): Verdict | undefined {
  const api = useResumeApi();
  const [verdict, setVerdict] = useState<Verdict | undefined>();
  useEffect(() => {
    setVerdict(undefined);
    if (!id) return;
    if (!api) { setVerdict({ ok: false, reason: loader ? undefined : t("Quick Resume isn't in this build") }); return; }
    // The engine's verdict changes as it checks the game (anti-cheat, online, memory), so it's read again every 1.5 s.
    let live = true;
    const read = () => void Promise.resolve().then(() => api.canSuspend(id)).then((next) => {
      if (!live) return;
      const value = next ?? { ok: false };
      setVerdict((before) => before && before.ok === value.ok && before.reason === value.reason ? before : value);
    }, () => { if (live) setVerdict({ ok: false }); });
    read();
    const timer = window.setInterval(read, 1500);
    return () => { live = false; window.clearInterval(timer); };
  }, [api, id]);
  return verdict;
}

/** Plays a game from the Control Center: wakes it when suspended, brings it forward when running, else starts it. */
export async function playOrResume(game: Game) {
  // 3.4.0 (N1258, N0341): a failed wake, switch or start says so; callers drop the promise with void.
  try {
    const state = useStore.getState();
    const api = await loadApi();
    const suspended = api?.isSuspended ? api.isSuspended(game.id) : useSuspendedStore.getState().list.some((entry) => entry.id === game.id);
    if (api && suspended) { await Promise.resolve(api.resumeGame(game.id)); return; }
    if (state.running.some((entry) => entry.id === game.id)) { await resumeGameWindow(game.id); return; }
    useStore.setState({ detailsId: game.id, selectedId: game.id });
    await launchFromDetails(game);
  } catch (error) {
    console.warn("[core:resume] play or resume failed", error);
    toast(t("{game} didn't come back: {reason}", { game: game.name, reason: errorText(error) }), "warn", "system", game.id);
  }
}

// build/2.1-warp's early close cover (src/eternal/motion/warp.tsx, cancelWarpClose): QuickMenu.tsx starts Warp's cover
// as Close game is pressed; when Quick Resume suspends the game instead, the cover has to come down again. Loaded lazily
// so this builds on a branch where warp.tsx has no cancelWarpClose yet.
const warpModules = import.meta.glob("../motion/warp.tsx");
function cancelWarpCover(id: string) {
  const load = warpModules["../motion/warp.tsx"] as (() => Promise<{ cancelWarpClose?: (id: string) => void }>) | undefined;
  if (load) void load().then((mod) => mod.cancelWarpClose?.(id)).catch(() => {});
}

/**
 * Close game (the Control Center's bottom row, Now Playing's button): suspends the game when Core may, else says
 * why and closes it fully. The engine's closeGame(id, { fully: false }) does exactly that (and says it itself: "X can't
 * be suspended, so it's closing fully" with the reason); without the engine it closes as before.
 */
export async function closeOrSuspend(game: Game) {
  const api = await loadApi();
  if (!api) { await closeRunning(game.id); return; }
  let result: unknown;
  try { result = await Promise.resolve(api.closeGame(game.id, { fully: false })); } catch (error) {
    console.warn("[core] quick resume: close failed, closing as before", error);
    await closeRunning(game.id);
    return;
  }
  if (result && typeof result === "object" && (result as { suspended?: boolean }).suspended) cancelWarpCover(game.id);
}

/** Suspend now (Now Playing's Suspend button). */
export async function suspendNow(game: Game) {
  const api = await loadApi();
  if (!api) { toast(t("Quick Resume isn't in this build"), "info"); return; }
  const verdict = await Promise.resolve(api.canSuspend(game.id)).catch(() => ({ ok: false } as Verdict));
  if (!verdict?.ok) {
    toast(verdict?.reason ? t("{game} can't be suspended: {reason}", { game: game.name, reason: verdict.reason })
      : t("{game} can't be suspended.", { game: game.name }), "info", "system", game.id);
    return;
  }
  try { await Promise.resolve(api.suspendGame(game.id)); } catch (error) {
    toast(error instanceof Error && error.message ? error.message : t("{game} can't be suspended.", { game: game.name }), "info", "system", game.id);
  }
}

/** Close fully, suspended or running (Quick Resume's Close game fully). */
export async function closeFully(game: Game) {
  try {
    const api = await loadApi();
    if (api) { await Promise.resolve(api.closeGame(game.id, { fully: true })); return; }
    await closeRunning(game.id);
  } catch (error) {
    // 3.4.0 (N1258): said, not only lost in a void promise.
    console.warn("[core:resume] close fully failed", error);
    toast(t("{game} didn't close: {reason}", { game: game.name, reason: errorText(error) }), "warn", "system", game.id);
  }
}

export const useNeverSuspend = (id: string) => useNever((state) => !!state.ids[id]);
export async function setNeverSuspend(id: string, on: boolean) {
  const api = await loadApi();
  useNever.setState((state) => ({ ids: { ...state.ids, [id]: on } }));
  if (api) await Promise.resolve(api.setNeverSuspend(id, on)).catch((error) => settingNotSaved(t("Never suspend"), () => setNeverSuspend(id, on), error, "resume"));
}
