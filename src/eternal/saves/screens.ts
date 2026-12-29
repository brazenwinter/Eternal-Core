// Core 3.1.0, the save screens' state and the calls behind them (boards M31Saves, M31Travel, M31TwoSaves, M31Handhelds,
// M31Pair). One store: the page that's open (a game's saves, every game's save, the handhelds, connecting to RomM), the
// question on screen, and the launch screen's "getting your save" line. Mounted once by SaveScreens.tsx.
import { reportTitle } from "../adult/adult"; // Core 3.5.0 (drawing 61): notices never name an adult game
import { create } from "zustand";
import { isTauri } from "../../api";
import { errorText, t } from "../../i18n";
import { notify } from "../../notifications";
import { toast, useStore } from "../../store";
import type { Game } from "../../types";
import { core } from "../coreApi";
import { coreLog } from "../downloads/log";
import type { SaveAnswer, SavePick } from "./saveWords";

export type Entry = { key: string; at: number; from: string; kind: string; played: number | null; size: number | null; inUse: boolean; place: "server" | "kept" | "local" };
export type Holder = { name: string; kind: string; current: boolean };
export type History = { id: string; title: string; inUse: Entry | null; onServer: boolean; holders: Holder[]; entries: Entry[]; problem: string | null;
  syncing: boolean; notSynced: string | null };
export type GameRow = { id: string; title: string; from: string | null; at: number; state: string };
export type Recent = { romId: number; title: string; at: number };
export type Handheld = { id: string; name: string; short: string; kind: string; platform: string; client: string; lastSeen: number | null;
  created: number | null; syncEnabled: boolean; lastSave: number | null; toPickUp: number; syncsGames: boolean; recent: Recent[]; thisMonth: number; toChoose: number };
export type Handhelds = { list: Handheld[]; problem: string | null; configured: boolean };
export type WentBack = { state: "done" | "local" | "failed"; line: string; answer: SaveAnswer | null };
export type Started = { supported: boolean; userCode: string; url: string | null; address: string; expiresAt: number };
export type Polled = { state: "waiting" | "done" | "denied" | "expired" | "none" | "failed"; pair: { paired: boolean; passwordStored: boolean } | null; line: string | null };
export type Progress = { id: string; stage: "fetching" | "arrived" | "stopped"; from: string | null; kind: string | null; at: number | null; pcAt: number | null };

export type Page =
  | { kind: "game"; game: Game }
  | { kind: "all" }
  | { kind: "handhelds"; open?: string }
  | { kind: "pair" };

/** A question on screen (board M31TwoSaves; M31Travel's suspended game). */
export type Asked = { answer: SaveAnswer; screen: "two" | "first" | "suspended"; resolve: (pick: SavePick | "check") => void };
/** The launch screen's line while a save comes down (board M31Travel). */
export type Travel = { id: string; title: string; stage: Progress["stage"]; from: string | null; kind: string | null; at: number | null; game: Game | null };

type State = {
  page: Page | null;
  /** Where to go back to when this page closes (a game's page opened from every game's list goes back to the list). */
  back: Page | null;
  asked: Asked | null;
  travel: Travel | null;
  history: Record<string, History | undefined>;
  overview: GameRow[] | null;
  handhelds: Handhelds | null;
  loading: string | null;
};

export const useSaveScreens = create<State>(() => ({ page: null, back: null, asked: null, travel: null, history: {}, overview: null, handhelds: null, loading: null }));

const log = (line: string) => coreLog("info", `[core:saves] ${line}`);
export const nowSeconds = () => Math.floor(Date.now() / 1000);

// ---- Pages ----

export function openSavesFor(game: Game) {
  const from = useSaveScreens.getState().page;
  useStore.setState({ gameMenu: null });
  useSaveScreens.setState({ page: { kind: "game", game }, back: from?.kind === "all" ? from : null });
  void loadHistory(game.id);
}
export function openAllSaves() { useSaveScreens.setState({ page: { kind: "all" }, back: null }); void loadOverview(); }
export function openHandhelds(open?: string) { useSaveScreens.setState({ page: { kind: "handhelds", open }, back: null }); void loadHandhelds(); }
export function openPair() { useSaveScreens.setState({ page: { kind: "pair" }, back: null }); }
export function closeSavePage() {
  const { back } = useSaveScreens.getState();
  useSaveScreens.setState({ page: back, back: null });
  if (back?.kind === "all") void loadOverview();
}

export async function loadHistory(id: string) {
  if (!isTauri) return;
  useSaveScreens.setState({ loading: `history:${id}` });
  try {
    const history = await core<History>("saves_history", { id });
    useSaveScreens.setState((state) => ({ history: { ...state.history, [id]: history } }));
  } catch (error) {
    log(`the saves of ${id} couldn't be read: ${errorText(error)}`);
  } finally {
    useSaveScreens.setState({ loading: null });
  }
}

export async function loadOverview() {
  if (!isTauri) { useSaveScreens.setState({ overview: [] }); return; }
  // Core 3.4.0 (code check note): one failed refresh keeps the list he was looking at instead of "Nothing has travelled yet".
  try { useSaveScreens.setState({ overview: await core<GameRow[]>("saves_overview") }); }
  catch (error) {
    log(`the saves list couldn't be read: ${errorText(error)}`);
    if (!useSaveScreens.getState().overview) useSaveScreens.setState({ overview: [] });
  }
}

export async function loadHandhelds() {
  if (!isTauri) { useSaveScreens.setState({ handhelds: { list: [], problem: null, configured: false } }); return; }
  useSaveScreens.setState({ loading: "handhelds" });
  try { useSaveScreens.setState({ handhelds: await core<Handhelds>("handhelds_list") }); }
  catch (error) { log(`the handhelds couldn't be read: ${errorText(error)}`); useSaveScreens.setState({ handhelds: { list: [], problem: t("Your server isn't answering"), configured: true } }); }
  finally { useSaveScreens.setState({ loading: null }); }
}

// ---- Going back ----

/** Hold A on a save: never while the game is open or suspended (its emulator would write over it). */
export async function goBackTo(game: Game, entry: Entry, suspended: boolean): Promise<WentBack | null> {
  if (entry.inUse) { toast(t("That one is already the save in use."), "info"); return null; }
  if (suspended || useStore.getState().running.some((running) => running.id === game.id)) {
    toast(t("Close {game} first, then go back to an earlier save.", { game: game.name }), "info");
    return null;
  }
  log(`${game.name}: going back to the save from ${entry.from} (${entry.key.startsWith("k:") ? "a kept copy" : "on RomM"})`);
  const went = await core<WentBack>("saves_go_back", { id: game.id, key: entry.key, from: entry.from, at: entry.at }).catch((error) =>
    ({ state: "failed", line: errorText(error), answer: null } as WentBack));
  if (went.state === "failed") notify(t("Nothing changed: {why}.", { why: went.line }), "warn", "system", false, { brand: "saves", detail: reportTitle(game), gameId: game.id });
  else notify(t("Back to the save from {from}", { from: entry.from }), "good", "system", false, { brand: "saves", detail: `${went.line} · ${reportTitle(game)}`, gameId: game.id });
  void loadHistory(game.id);
  return went;
}

// ---- Questions on screen ----

export function askOnScreen(answer: SaveAnswer, screen: Asked["screen"]): Promise<SavePick | "check"> {
  // Core 3.4.0 (code check note): a second question never leaves the first one's launch waiting for good; the first gets
  // its "change nothing" answer.
  const previous = useSaveScreens.getState().asked;
  if (previous) previous.resolve(previous.answer.question === "newer-than-suspended" ? "resume" : "later");
  return new Promise((resolve) => {
    useSaveScreens.setState({ asked: { answer, screen, resolve: (pick) => { useSaveScreens.setState({ asked: null }); resolve(pick); } } });
  });
}

// ---- The launch screen ----

export function showTravel(game: Game, progress: Progress) {
  const travel = useSaveScreens.getState().travel;
  if (progress.stage === "fetching" || travel?.id === game.id) {
    useSaveScreens.setState({ travel: { id: game.id, title: game.name, stage: progress.stage, from: progress.from, kind: progress.kind, at: progress.at, game } });
  }
}

export function endTravel(id: string): Promise<void> {
  const travel = useSaveScreens.getState().travel;
  if (travel?.id !== id) return Promise.resolve();
  // "Ready" shows for a moment, then the launch goes on.
  useSaveScreens.setState({ travel: { ...travel, stage: travel.stage === "stopped" ? "stopped" : "arrived" } });
  return new Promise((resolve) => window.setTimeout(() => { useSaveScreens.setState({ travel: null }); resolve(); }, 700));
}

// ---- Notices under the clock ----

/** Which handheld will pick a game's save up, by the handhelds Core last read ("Ready on the Thor"). */
export function readyWhere(title: string): string {
  const list = useSaveScreens.getState().handhelds?.list ?? [];
  const holder = list.find((device) => device.recent.some((recent) => recent.title === title));
  if (holder) return holder.kind === "thor" || holder.kind === "portal" ? t("Ready on the {device}", { device: holder.short }) : t("Ready on {device}", { device: holder.short });
  return t("Ready for your handhelds");
}

/** Board M31Travel, "You stop, or suspend it": the save went up. Core 3.5.0 (his 3.4.0 tour, item 4: "just if something
 *  went wrong"): said in the log only; a save that didn't go up still speaks (api.ts settle, reportProblem). */
export function sentNotice(answer: SaveAnswer) {
  coreLog("info", `[core:saves] ${answer.title || answer.id}: save sent to your server (${readyWhere(answer.title)})`);
}

/** Board M31Travel, "If your server is off": he still plays; the save waits here and goes up later. */
export function offlineNotice(game: Game) {
  notify(t("Your server isn't answering"), "info", "system", false,
    { brand: "saves", detail: t("Playing from this TV's save. Core sends the new one when your server is back."), gameId: game.id });
}

// ---- Connecting to RomM (board M31Pair) ----

export async function pairStart(address: string): Promise<Started> { return core<Started>("romm_pair_start", { address }); }
export async function pairPoll(address: string): Promise<Polled> { return core<Polled>("romm_pair_poll", { address }); }
export function pairCancel() { if (isTauri) void core("romm_pair_cancel").catch(() => {}); }
