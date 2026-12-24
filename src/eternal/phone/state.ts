// Core 3.2.0 (board M32Phone, "Send to your phone"): who asked for the panel and for what. Opened from the Media page's and
// the viewer's X sheet ("Media › X › Send to your phone"), and from the capture notice ("Home, then X to your phone", read
// in controls/shortcuts.ts through phoneTakesShortcut below). Rust serves the file (src-tauri/src/eternal/phone_send.rs).
import { create } from "zustand";
import { api, isTauri } from "../../api";
import { gamesRunning, useStore } from "../../store";
import { core } from "../coreApi";
import { takeShortcutWhileShown } from "../controls/shortcuts";
import { useCapture } from "../media/capture";
import { noticeTakesHomeX, type PhoneFile, type PhoneItem } from "./words";

export type PhoneStatus = {
  open: boolean;
  state: string;
  /** The QR code's address. Drawn, never logged. */
  url?: string | null;
  files: PhoneFile[];
  sent: number;
  total: number;
  expiresIn: number;
  asked: boolean;
  error?: string | null;
  network?: string | null;
};

export const phone = {
  start: (paths: string[]) => core<PhoneStatus>("phone_send_start", { paths }),
  status: () => core<PhoneStatus>("phone_send_status"),
  stop: () => core<void>("phone_send_stop"),
};

export type PhoneFrom = "media" | "viewer" | "notice";
export type PhoneRequest = {
  id: number;
  items: PhoneItem[];
  /** What "Several at once" offers (the list the panel was opened from). */
  pool: PhoneItem[];
  from: PhoneFrom;
  /** Opened over a game from the notice: the game to go back to when the panel closes. */
  returnTo?: string | null;
};

export const usePhoneSend = create<{ request: PhoneRequest | null }>(() => ({ request: null }));
let serial = 0;

export function logPhone(line: string) { if (isTauri) api.log("info", `[core:phone] ${line}`); }

export function openSendToPhone(items: PhoneItem[], options: { pool?: PhoneItem[]; from: PhoneFrom; returnTo?: string | null }) {
  if (!items.length) return;
  usePhoneSend.setState({ request: { id: ++serial, items, pool: options.pool ?? items, from: options.from, returnTo: options.returnTo ?? null } });
  logPhone(`panel opened from ${options.from} for ${items.length} capture(s)${options.returnTo ? ", over a game" : ""}`);
}

/** Closes the panel (Rust's page closes with it: "Close it and it's dead"); back to the game when it was opened over one. */
export function closeSendToPhone() {
  const request = usePhoneSend.getState().request;
  usePhoneSend.setState({ request: null });
  void (isTauri ? phone.stop() : Promise.resolve()).catch(() => {});
  if (request?.returnTo) {
    const id = request.returnTo;
    window.setTimeout(() => { void import("../../store").then(({ switchTo }) => switchTo(id)).catch(() => {}); }, 260);
  }
}

// ---- The capture notice's "Home, then X to your phone" ---------------------------------------------------------------------

/** How long the capture notice shows (capture.ts TOAST_MS); Home + X is the notice's for that long and a moment more. */
const NOTICE_MS = 4200;
type Notice = { at: number; shownMs: number; item: PhoneItem; overGame: boolean };
let lastNotice: Notice | null = null;

/** Each saved capture's notice (capture.ts's toast, in the main window, over a game too). */
function noteSavedCapture(event: { kind: string; path?: string | null; game?: string | null; seconds?: number | null; overGame: boolean }) {
  if ((event.kind !== "shot" && event.kind !== "clip") || !event.path) return;
  lastNotice = { at: Date.now(), shownMs: NOTICE_MS, overGame: event.overGame,
    item: { path: event.path, kind: event.kind === "clip" ? "clip" : "screenshot", game: event.game ?? null, seconds: event.seconds ?? null, at: Date.now() } };
}

/** Asked by controls/shortcuts.ts for every Home + button Rust reads (takeShortcutWhileShown). True when Home + X belongs to the capture notice right
 *  now: the panel opens for that capture (over a game, Core comes forward for it and goes back to the game after). */
export function phoneTakesShortcut(action: string, table: Readonly<Record<string, { action: string }>>, where: "core" | "game"): boolean {
  const notice = lastNotice;
  if (!notice || !noticeTakesHomeX(action, table, notice, Date.now())) return false;
  lastNotice = null;
  let returnTo: string | null = null;
  if (where === "game") {
    const running = [...gamesRunning(useStore.getState())].sort((a, b) => b.startedAt - a.startedAt)[0];
    returnTo = running?.id ?? null;
    void import("../../asterApi").then(({ invoke }) => invoke("guide_show_main")).catch(() => {});
  }
  logPhone(`Home + X within ${Math.round((Date.now() - notice.at) / 100) / 10} s of the capture notice: sending it`);
  openSendToPhone([notice.item], { from: "notice", returnTo });
  return true;
}

let watching = false;
/** Main window only (the layer in CoreViews starts it): follows the capture notices for Home + X. */
export function watchCaptureNotices() {
  if (watching) return;
  watching = true;
  takeShortcutWhileShown(phoneTakesShortcut);
  useCapture.subscribe((state, before) => { if (state.toast && state.toast !== before.toast) noteSavedCapture(state.toast); });
}
