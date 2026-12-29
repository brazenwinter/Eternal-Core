// After buying (Core 1.4.0, rebuilt in 2.5.0 for the 2.4.0 tour: "We need to perfect buying games").
//
// 2.5.0: Buy › Steam opens Core's own store window (src-tauri/src/eternal/store_window.rs). While it's open, and for
// 10 minutes after it closes, Core reads what the account owns from the store's own list every 10 s
// (dynamicstore/userdata, `store_owned_now`; games, DLC and bundles within seconds of paying). A read that fails or
// times out means "can't tell yet", never "closed" or "not owned"; only time ends a watch (storeRules.watchOver). When
// the purchase shows as owned, Core closes the window, finds the game in the library and starts its own silent download
// (startInstall → Core's Steam route), and Activities says "Bought · downloading". A bought DLC turns on in Steam
// (steam_dlc_switch) for a game he has. Steam's own Install link on the thank-you page does the same at once
// ("core-store-install"). Every step goes to aster.log as "[core] buy: …" (2.4.0's console lines never reached it).
//
// Shops in Edge and typed keys still end on Steam's "Activate a product"; once Steam has the key, the same watch sees it.
// Downloads started outside Core get their row too: Rust follows Steam's records every 15 seconds
// (src-tauri/src/eternal/library_watch.rs) and says "core-download-found"; a game the library doesn't have yet brings a
// rescan. The wishlist is read again whenever the store window closes (a Wishlist press there changes it).
import { isTauri } from "../../api";
import { t } from "../../i18n";
import { notify, type Notice } from "../../notifications";
import { gameById, gameNoticeMedia, rescan, startInstall, useStore } from "../../store";
import type { Game } from "../../types";
import { core } from "../coreApi";
import { coreLog } from "../downloads/log";
import { refreshWishlist } from "../wishlist";
import { OWNED_EVERY_MS, ownedPollGoes, watchOver } from "./storeRules";
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed

/** The notice's id prefix: Activities installs the game on A (when Core couldn't start it by itself). */
const NEW_GAME = "core-new-game:";
/** Core 3.4.0 (board M33Launch): a preload notice; A in Activities starts the preload the same way, silently (newgames/launchNight.ts). */
export const PRELOAD_EVENT = "core-preload:";

export type PurchaseKind = "game" | "dlc" | "bundle" | "key" | "shop";

type Purchase = {
  game: Game;
  kind: PurchaseKind;
  appid: number;
  /** A bundle's package id. */
  package?: number;
  /** A DLC's or bundle's game (its app id): its switch turns on, or the game downloads. */
  parent?: number;
  since: number;
  /** When Core's window (or the shop's) closed; null while it's open. */
  closedAt: number | null;
  checking: boolean;
};

const pending = new Map<string, Purchase>();
const finished = new Set<number>();
let timer: number | undefined;

const say = (line: string) => coreLog("info", `[core] buy: ${line}`);
const inLibrary = (id: string) => useStore.getState().games.some((game) => game.id === id && !game.hidden);
const keyOf = (entry: { appid: number; package?: number }) => entry.package ? `sub:${entry.package}` : `app:${entry.appid}`;

/** Starts watching a purchase made through one of Buy's routes (or a key being activated). */
export function watchForPurchase(game: Game, kind: PurchaseKind, extra: { package?: number; parent?: number } = {}) {
  const appid = game.steamAppId;
  if (!appid) return;
  if (kind === "game" && inLibrary(game.id) && !extra.package) return;
  const entry: Purchase = { game, kind, appid, package: extra.package, parent: extra.parent, since: Date.now(), closedAt: null, checking: false };
  pending.set(keyOf(entry), entry);
  finished.delete(extra.parent ?? appid);
  say(`watching ${kind} ${extra.package ? `package ${extra.package}` : `app ${appid}`}${extra.parent ? ` (for ${extra.parent})` : ""}`);
  tick();
}

/** Core has the screen back (the store window or a shop's window closed): check now, then keep checking 10 minutes. */
export function purchaseScreenBack() {
  if (!pending.size) return;
  const now = Date.now();
  for (const entry of pending.values()) if (entry.closedAt == null) entry.closedAt = now;
  void checkAll();
  tick();
}

// Core 3.1.0 (A8): whether the Store is on screen (StoreTab says so). Off the Store, once every buying window has
// closed, the 10 s check rests; the purchases stay watched and the check picks up again when the Store shows.
let storeShown = false;

export function storeShowing(on: boolean) {
  if (storeShown === on) return;
  storeShown = on;
  if (on && pending.size) {
    say(`the Store is showing again: checking ${pending.size} purchase(s) again`);
    void checkAll();
    tick();
  }
}

/** 3.4.0 (code check N1422): a buying window still open, or one closed less than two minutes ago (Steam takes a moment
 *  to list a purchase), keeps the 10 s check going even off the Store. */
const windowOpen = () => [...pending.values()].some((entry) => entry.closedAt == null || Date.now() - entry.closedAt < 2 * 60_000);

function tick() {
  if (timer !== undefined) return;
  timer = window.setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of pending) {
      if (watchOver(now, entry.since, entry.closedAt)) {
        pending.delete(key);
        say(`stopped watching app ${entry.appid} after ${Math.round((now - entry.since) / 1000)} s (not seen as owned)`);
      }
    }
    if (!pending.size) { window.clearInterval(timer); timer = undefined; return; }
    if (!ownedPollGoes(storeShown, windowOpen())) {
      window.clearInterval(timer); timer = undefined;
      say(`owned checks rest: the Store isn't showing (${pending.size} purchase(s) still watched)`);
      return;
    }
    void checkAll();
  }, OWNED_EVERY_MS);
}

type OwnedNow = { apps: number[]; packages: number[]; wishlist: number[] };

async function checkAll() {
  const entries = [...pending.values()].filter((entry) => !entry.checking);
  if (!entries.length) return;
  for (const entry of entries) entry.checking = true;
  try {
    const apps = [...new Set(entries.filter((entry) => !entry.package).map((entry) => entry.appid))];
    const packages = [...new Set(entries.flatMap((entry) => entry.package ? [entry.package] : []))];
    const owned = await core<OwnedNow | null>("store_owned_now", { apps, packages }).catch((error) => {
      say(`owned check failed (${String(error).slice(0, 80)}); trying again in 10 s`);
      return null;
    });
    if (!owned) return; // Can't tell: the watch goes on.
    for (const entry of entries) {
      const yes = entry.package ? owned.packages.includes(entry.package) : owned.apps.includes(entry.appid);
      if (yes) void bought(entry);
    }
  } finally {
    for (const entry of entries) entry.checking = false;
  }
}

/** Waits for a scan under way, then rescans if the game still isn't there. */
async function rescanFor(id: string) {
  for (let n = 0; n < 60 && useStore.getState().scanning; n++) await new Promise((done) => setTimeout(done, 500));
  if (!inLibrary(id)) await rescan(true);
  return inLibrary(id);
}

async function bought(entry: Purchase) {
  if (!pending.has(keyOf(entry))) return;
  pending.delete(keyOf(entry));
  say(`owned after ${Math.round((Date.now() - entry.since) / 1000)} s (${entry.kind} ${entry.package ? `package ${entry.package}` : `app ${entry.appid}`})`);
  // 3.4.0 (code check N1421): an earlier purchase showing as owned doesn't close the window he is paying in now: only
  // a purchase whose window is still open, with no newer one opened since, closes it.
  const newerOpen = [...pending.values()].some((other) => other.closedAt == null && other.since > entry.since);
  if (entry.closedAt == null && !newerOpen) void core("store_window_close", { why: "owned" }).catch(quiet("store", "the store window didn't close after the purchase"));
  // N1420: a DLC with its game (and no package) takes the DLC route whatever way it was bought (a shop's key too).
  if (entry.kind === "dlc" || (entry.parent && !entry.package)) return dlcBought(entry);
  // A bundle carries its game: download the game it was bought for.
  const appid = entry.parent ?? entry.appid;
  await download(entry.parent ? `steam:${entry.parent}` : entry.game.id, appid, entry.game.name);
}

async function dlcBought(entry: Purchase) {
  const parent = entry.parent ? gameById(`steam:${entry.parent}`) : null;
  if (!parent || !entry.parent) {
    say(`DLC ${entry.appid} owned; its game isn't in the library, nothing to switch on`);
    notify(t("Bought · {name}", { name: entry.game.name }), "good", "installs", false);
    return;
  }
  const state = await core<string>("steam_dlc_switch", { appid: entry.parent, dlc: entry.appid, enabled: true }).catch(() => "unreachable");
  say(`DLC ${entry.appid} of ${entry.parent} switched on: ${state}`);
  notify(state === "ok" ? t("Bought · {name} is on", { name: entry.game.name }) : t("Bought · {name}", { name: entry.game.name }), "good", "installs", false,
    { ...gameNoticeMedia(parent), detail: entry.game.name });
}

/** Finds the game in the library (a rescan when it's new) and starts Core's own silent download. */
async function download(id: string, appid: number, name: string) {
  if (finished.has(appid)) return;
  finished.add(appid);
  if (!(await rescanFor(id))) {
    // Steam's lists and the library disagree for a moment: one more look in 15 s, then the notice's A installs it.
    await new Promise((done) => setTimeout(done, 15_000));
    if (!(await rescanFor(id))) {
      say(`app ${appid} owned but not in the library yet; Activities offers Install`);
      notify({ key: "New in your library" }, "good", "installs", false, { detail: name, eventId: `${NEW_GAME}${id}` });
      finished.delete(appid); // N1425: Steam's Install can start it later
      return;
    }
  }
  const game = useStore.getState().games.find((entry) => entry.id === id)!;
  if (game.installed) { say(`app ${appid} is already installed`); return; }
  if (useStore.getState().installs[game.id]) { say(`app ${appid} is already downloading`); return; }
  say(`download started for app ${appid}`);
  notify(t("Bought · downloading"), "good", "installs", false, { ...gameNoticeMedia(game), detail: game.name });
  try { await startInstall(game); } catch (error) { finished.delete(appid); throw error; }
}

/** Steam's own Install on its thank-you page (store_window.rs catches it): the download starts now. */
function installAsked(appid: number) {
  const entry = [...pending.values()].find((item) => item.appid === appid || item.parent === appid);
  // 3.4.0 (code check N1424): a DLC's Install keeps its own route (it is switched on in its game), as when it shows owned.
  if (entry && entry.kind === "dlc") { void bought(entry); return; }
  // N1425: his explicit Install starts it again when nothing is downloading it now.
  if (!useStore.getState().installs[`steam:${appid}`]) finished.delete(appid);
  if (entry) {
    pending.delete(keyOf(entry));
    say(`owned after ${Math.round((Date.now() - entry.since) / 1000)} s (steam's install for app ${appid})`);
  } else say(`steam's install for app ${appid} (no Buy was watching it)`);
  const own = entry && entry.kind !== "dlc" && !entry.parent && entry.appid === appid ? entry.game : null;
  void download(own ? own.id : `steam:${appid}`, appid, own?.name ?? "");
}

/** A "New in your library" notice whose game can be installed now. */
function installable(notice: Notice): Game | null {
  const event = notice.media?.eventId ?? "";
  const id = event.startsWith(NEW_GAME) ? event.slice(NEW_GAME.length) : event.startsWith(PRELOAD_EVENT) ? event.slice(PRELOAD_EVENT.length) : null;
  const game = id ? gameById(id) : null;
  return game && !game.installed && !useStore.getState().installs[game.id] ? game : null;
}

/** Activities: the A button's word on a notice, when Core gives it one ("Install"). */
export function coreNoticeAction(notice: Notice): string | null {
  return installable(notice) ? (notice.media?.eventId?.startsWith(PRELOAD_EVENT) ? "Preload" : "Install") : null;
}

/** Activities: A on a notice. True when Core took it (the download starts and shows as a row). */
export function runCoreNotice(notice: Notice): boolean {
  const game = installable(notice);
  if (!game) return false;
  void startInstall(game);
  return true;
}

// ---- Downloads started outside Core, and Core getting the screen back -----------------------------------

let rescanAt = 0;
let started = false;
export function watchNewGames() {
  if (started || !isTauri) return;
  started = true;
  void (async () => {
    const { listen } = await import("@tauri-apps/api/event");
    await listen("core-buy-back", () => purchaseScreenBack());
    await listen<string>("core-store-window-closed", () => {
      purchaseScreenBack();
      // A Wishlist press in the window changes the wishlist: read it again so the page's button follows.
      void refreshWishlist();
    });
    await listen<number>("core-store-install", ({ payload }) => { if (typeof payload === "number" && payload > 0) installAsked(payload); });
    await listen<string>("core-download-found", ({ payload }) => {
      if (typeof payload !== "string" || inLibrary(payload)) return;
      // A game downloading before Core has it: one rescan, at most every 30 seconds.
      if (Date.now() - rescanAt < 30_000) return;
      rescanAt = Date.now();
      void rescanFor(payload);
    });
    // From now on Rust follows new Steam downloads every 15 seconds.
    await core<string[]>("steam_follow_downloads").catch((error) => say(`following downloads failed (${String(error).slice(0, 80)})`));
  })();
}
