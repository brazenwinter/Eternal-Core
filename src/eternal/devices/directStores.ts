// Core 3.3.0 (Aster 1.2's own downloads for Steam and Ubisoft, his 24 Dec answer): one switch per store, off at first, each
// tried on one game first, kept by the Rust side (src-tauri/src/eternal/direct_downloads.rs, direct_rules.rs). Every game a
// switch doesn't cover goes today's way: Core's quiet route through Steam's app, and Ubisoft Connect. They are the backup too:
// a direct download that fails or is refused goes on there, and Core says so in one line.
// Settings › Library › Direct downloads has the rows (directRows below); the pages are DirectPages.tsx.
// No import of store.ts, so store.ts can ask it.
import { create } from "zustand";
import { isTauri } from "../../api";
import { t } from "../../i18n";
import type { Game } from "../../types";
import { downloadNotice } from "../activities/downloadNotice";
import { APP, allows, connectTakesOver, OFF, storeLine, trialRow, waitsLine, type DirectStore, type StoreView } from "./directRules";

export type { DirectStore, StoreView };
type Direct = { steam: StoreView; ubisoft: StoreView; jobs: string[] };

export const useDirectStores = create<Direct>(() => ({ steam: OFF, ubisoft: OFF, jobs: [] }));

/** The page open over Settings: a store's sign-in, or the game to try. */
export type DirectPage = { kind: "steam" } | { kind: "ubisoft"; answer: (go: boolean) => void } | { kind: "pick"; store: DirectStore };
export const useDirectPage = create<{ page: DirectPage | null }>(() => ({ page: null }));
export const closeDirectPage = () => useDirectPage.setState({ page: null });

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(`plugin:eternal|${command}`, args);
}

export async function refreshDirect() {
  if (!isTauri) return;
  try { useDirectStores.setState(await call<Direct>("direct_downloads_state")); } catch { /* both stay as they were */ }
}

type Said = { kind: "state" } | { kind: "handed"; ids: string[] } | { kind: "waits"; ids: string[]; reason: string | null };

if (isTauri) {
  void refreshDirect();
  void import("@tauri-apps/api/event").then(({ listen }) => listen<Said>("core-direct", ({ payload }) => {
    if (payload.kind === "state") return void refreshDirect();
    void import("../../store").then(({ useStore }) => {
      for (const id of payload.ids) {
        const name = useStore.getState().games.find((game) => game.id === id)?.name ?? "Steam";
        if (payload.kind === "waits") { downloadNotice({ id, name }, waitsLine(payload.reason ?? "", t)); continue; }
        // Steam's app has it from here: the row starts over with Core's own steps for it (steamInstall.ts).
        forget(id);
        downloadNotice({ id, name }, takenOver("steam"));
        useStore.setState((state) => ({ installs: { ...state.installs, [id]: { id, state: "pending", percent: 0, downloaded: 0, total: 0 } } }));
        void import("./steamInstall").then(({ showSteamRow }) => showSteamRow({ id, name }));
      }
    });
  }), () => {});
}

const takenOver = (store: DirectStore) => t("The direct download didn't work, so {app} downloads it", { app: APP[store] });

/** Whether this game may be downloaded directly, from what the switches say. */
export const directAllows = (store: DirectStore, id: string): boolean => allows(useDirectStores.getState()[store], id);
/** Direct is the usual way for the store's games. */
export const directUsual = (view: StoreView): boolean => view.mode === "usual" && view.signedIn;
/** Core answers Steam's two different saves itself: with the direct sign-in and its switch on. Else Steam asks in its own window. */
export const steamSavesHere = (): boolean => { const { steam } = useDirectStores.getState(); return steam.mode !== "off" && steam.signedIn; };

/** This Steam game goes direct now: its switch allows it and Steam's QR session is there, for the account in use. */
export async function steamDirectReady(id: string): Promise<boolean> {
  if (!directAllows("steam", id)) return false;
  try {
    const status = await (await import("../../steamDownloads")).steamDownloadsStatus();
    return status.linked && status.sameAccount;
  } catch { return false; }
}

/** Installs handed to the direct route in this run (Steam's with the library picked for them). */
const direct = new Map<string, string | undefined>();
function forget(id: string) {
  direct.delete(id);
  if (useDirectStores.getState().jobs.includes(id)) useDirectStores.setState((state) => ({ jobs: state.jobs.filter((job) => job !== id) }));
}
export const steamDirectStarted = (id: string, location?: string) => void direct.set(id, location);
/** A Ubisoft install Core does itself. */
export const ubisoftDirectStarted = (id: string) => void direct.set(id, undefined);
export const steamDirectEnded = (id: string) => forget(id);
/** Also one that was under way before Core restarted (Rust's list, direct_jobs.rs). */
export const isSteamDirect = (id: string) => direct.has(id) || useDirectStores.getState().jobs.includes(id);

/** Errors Steam's app would only meet again: no room, or a game that isn't the account's any more. */
// Core 3.4.0: a cancel is his choice, never a reason to hand the game to Steam's app.
const SAME_FOR_STEAM = new Set(["steam.disk_full", "steam.license_revoked", "steam.game_unavailable", "steam.account_changed", "store.canceled"]);

/** A direct Steam install couldn't even begin: Steam's app takes it from here, on the drive he picked, and Core says so.
 *  Null when Steam would only meet the same, or it wasn't a direct one. Once per install (the id is forgotten). */
export function steamDirectBackup(game: Pick<Game, "id" | "name">, error: string, code?: string): { client: true; location?: string } | null {
  if (!game.id.startsWith("steam:") || !isSteamDirect(game.id)) return null;
  const location = direct.get(game.id);
  forget(game.id);
  if ((code && SAME_FOR_STEAM.has(code)) || /no longer shared|disk space|free space/i.test(error)) return null;
  downloadNotice(game, takenOver("steam"));
  return { client: true, location };
}

/** A direct Ubisoft install failed: whether Ubisoft Connect takes it from here. Says so in one line. */
export function ubisoftDirectBackup(game: Pick<Game, "id" | "name">, code?: string, error = ""): boolean {
  // Only Core's own install says "ubisoft." codes; Ubisoft Connect's own trouble must not hand it to Connect again.
  if (!(direct.delete(game.id) || code?.startsWith("ubisoft.")) || !connectTakesOver(code) || /disk space|free space|enough space/i.test(error)) return false;
  downloadNotice(game, takenOver("ubisoft"));
  return true;
}

/** Said before every Ubisoft sign-in, with a way to leave (board T25SteamSignIn): Ubisoft Connect can be signed out by it. */
export function ubisoftWarning(): Promise<boolean> {
  return new Promise((answer) => useDirectPage.setState({ page: { kind: "ubisoft", answer: (go) => { closeDirectPage(); answer(go); } } }));
}

export async function signInUbisoft(): Promise<boolean> {
  if (!await ubisoftWarning()) return false;
  await (await import("../../asterApi")).linkUbisoftAccount();
  await refreshDirect();
  void import("../../store").then((store) => store.rescan(true));
  return true;
}

/** The game to try is picked: its page opens with the install sheet. */
export async function tryDirect(store: DirectStore, game: Pick<Game, "id">) {
  useDirectStores.setState(await call<Direct>("direct_downloads_try", { store, id: game.id }));
  closeDirectPage();
  const { api } = await import("../../api");
  const { useStore } = await import("../../store");
  // The library says anew which games Core installs itself (Ubisoft's picked one is now).
  const games = await api.getLibrary(false).catch(() => null);
  useStore.setState({ ...(games ? { games } : {}), detailsId: game.id, installAsk: { id: game.id, anyway: true } });
}

async function turn(store: DirectStore, on: boolean) {
  if (on && !useDirectStores.getState()[store].signedIn) {
    // "Sign in first": the switch opens the sign-in; once in, it turns on by itself.
    if (store === "steam") return void useDirectPage.setState({ page: { kind: "steam" } });
    if (!await signInUbisoft()) return;
  }
  await turnedOn(store, on);
}

/** The switch itself; turned on with nothing tried yet, the list of games to try opens. */
export async function turnedOn(store: DirectStore, on: boolean) {
  const next = await call<Direct>("direct_downloads_set", { store, on });
  useDirectStores.setState(next);
  const { api } = await import("../../api");
  void api.getLibrary(false).then(async (games) => (await import("../../store")).useStore.setState({ games }), () => {});
  if (on && next[store].step === "pick") useDirectPage.setState({ page: { kind: "pick", store } });
}

/** Settings › Library › Direct downloads: a switch per store and, while one is trying, its next step. `failed` says why not. `ubisoft`:
 *  that store is switched on (storeSwitch.ts); off, its row isn't there. */
export function directRows(failed: (error: unknown) => void, ubisoft: boolean) {
  const now = useDirectStores.getState();
  const store = (id: DirectStore, label: string) => {
    const view = now[id];
    const next = trialRow(id, view, t);
    return [
      { kind: "toggle" as const, id: `core-direct-${id}`, label, value: view.mode !== "off", detail: `${storeLine(id, view, t)}. ${t("Core downloads the game itself instead of asking the store's app.")}`,
        set: (on: boolean) => { void turn(id, on).catch(failed); } },
      ...(next ? [{ kind: "button" as const, id: `core-direct-${id}-next`, label: next.label, value: next.value,
        detail: next.id === "usual" ? t("{app} stays the backup", { app: APP[id] }) : undefined,
        run: () => {
          if (next.id === "pick") return useDirectPage.setState({ page: { kind: "pick", store: id } });
          void call<Direct>("direct_downloads_usual", { store: id }).then((after) => useDirectStores.setState(after), failed);
        } }] : []),
    ];
  };
  return [
    { kind: "group" as const, label: t("Direct downloads") },
    ...store("steam", t("Steam games")),
    ...(ubisoft ? store("ubisoft", t("Ubisoft games")) : []),
  ];
}
