// Core 1.4.0, the capture button (board T14MediaButton). Press: a screenshot. Hold half a second: a clip
// starts; press again to stop. Rust reads the button on every SDL pad, over games too
// (src-tauri/src/eternal/capture.rs); this side shows the toast and the REC pill while Core is in front, keeps
// Rust told of the settings and the running game's name, and offers the Control Center's Capture item
// (`captureNow`) for pads without a capture button. Above a game, the overlay window shows the same toast.
//
// 2.1.0 (T20Media): the REC chip shows at once with its timer; a press stops the clip and the chip says it's saving
// straight away, then turns into the saved clip with its picture ("Clip saved · 1:24"), in the same corner. A clip that
// came out blank says so (Rust puts the file in the Recycle Bin).
// 2.5.0 (2.4.0 tour, "screenshot/video indication is poor"): a screenshot cues at once (Rust's "shutter": a white flash
// round the screen's edge and a shutter sound, in the overlay window that captures leave out), then the saved card hangs
// under the clock like every notice, with a large picture; the REC pill and its timer hang under the clock, not on it.
import { create } from "zustand";
import { isTauri } from "../../api";
import { errorText, t } from "../../i18n";
import { notify, removeNotification } from "../../notifications";
import { addNoticeRows } from "../activities/noticeRows";
import { gamesRunning, toast, useStore } from "../../store";
import { core } from "../coreApi";
import { eternalSettings, setEternal } from "../settings";
import { reportProblem } from "../notices/problem";
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed
import { capturePageLabel } from "./capturePage"; // Core 3.2.0 (C5)

export type CaptureEvent = {
  kind: "shot" | "recording" | "saving" | "clip" | "failed" | "shutter";
  path?: string | null;
  game?: string | null;
  seconds?: number | null;
  startedAt?: number | null;
  overGame: boolean;
  message?: string | null;
  gameBarToo?: boolean;
};

type CaptureState = {
  /** The toast on screen (a screenshot or a clip saved, or what went wrong). */
  toast: (CaptureEvent & { id: number }) | null;
  /** While a clip records: when it started (ms since 1970). */
  recordingSince: number | null;
  /** 2.1.0: a stopped clip being written: its length in seconds. */
  saving: number | null;
  /** Bumped when a capture is saved, for the Media page and widget to read again. */
  saved: number;
  /** 2.5.0: bumped at a screenshot's press: the overlay window flashes the screen's edge; the window in front plays the
   *  shutter (the overlay over a game, Core's page otherwise). */
  shutter: number;
  shutterOverGame: boolean;
};

export const useCapture = create<CaptureState>(() => ({ toast: null, recordingSince: null, saving: null, saved: 0, shutter: 0, shutterOverGame: false }));
let serial = 0;
const TOAST_MS = 4200;

/** Applies one event from Rust to the state (main window and the overlay share this). */
export function applyCaptureEvent(event: CaptureEvent) {
  if (event.kind === "shutter") {
    // A cue that arrives late (the page was still loading) would flash after the fact: only a fresh one shows.
    if (!event.startedAt || Date.now() - event.startedAt < 1500) {
      useCapture.setState((state) => ({ shutter: state.shutter + 1, shutterOverGame: event.overGame }));
    }
    return;
  }
  if (event.kind === "recording") {
    useCapture.setState({ recordingSince: event.startedAt ?? Date.now(), saving: null });
    return;
  }
  if (event.kind === "saving") {
    useCapture.setState({ recordingSince: null, saving: event.seconds ?? 0 });
    return;
  }
  const id = ++serial;
  useCapture.setState((state) => ({
    toast: { ...event, id },
    recordingSince: event.kind === "clip" || event.kind === "failed" ? null : state.recordingSince,
    saving: event.kind === "clip" || event.kind === "failed" ? null : state.saving,
    saved: event.kind === "failed" ? state.saved : state.saved + 1,
  }));
  window.setTimeout(() => { if (useCapture.getState().toast?.id === id) useCapture.setState({ toast: null }); }, TOAST_MS);
  // Core 3.4.0 (code check N1350): a screenshot that failed, or the last-30-seconds clip, during his own recording would
  // take the REC pill away while it still records: ask Rust whether a clip is still running and keep the pill if so.
  if (isTauri && (event.kind === "clip" || event.kind === "failed")) {
    void core<{ recordingSince: number | null }>("capture_status").then((status) => {
      if (status.recordingSince) useCapture.setState({ recordingSince: status.recordingSince, saving: null });
    }).catch(() => {});
  }
}

/** "0:42", "12:05", "1:02:10". */
export function clipTime(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

/** The Control Center's Capture item (pads without a capture button). A screenshot waits a moment, so the
 *  panel has left the screen; "clip" starts a clip, or stops the one recording. */
export async function captureNow(kind: "screenshot" | "clip" = "screenshot") {
  if (!isTauri) return;
  try { await core("capture_now", { kind: kind === "clip" ? "clip" : "shot", delayMs: kind === "clip" ? 450 : 650 }); }
  catch (error) {
    reportProblem({ area: "capture", what: kind === "clip" ? t("The clip didn't start or stop") : t("The screenshot wasn't taken"),
      action: { label: t("Try again"), run: () => captureNow(kind) }, error });
  }
}

/** A capture button read in the browser (a pad SDL doesn't see): its press and release (input.ts). */
export function captureButtonFromPage(down: boolean) {
  if (isTauri) void core("capture_button", { down }).catch(() => {});
}

function runningGameName(): string | null {
  const state = useStore.getState();
  const running = gamesRunning(state)[0];
  return running ? state.games.find((game) => game.id === running.id)?.name ?? null : null;
}

/** 3.2.0 (C5): what Core shows, to name a screenshot of Core itself (the game whose page is open, else the page). */
function corePage(): string {
  const state = useStore.getState();
  const details = state.detailsId ? state.games.find((game) => game.id === state.detailsId)?.name ?? null : null;
  return capturePageLabel({ game: details, overlay: state.overlay, view: state.view });
}

let configured = "";
function configure() {
  const prefs = eternalSettings();
  const next = { enabled: prefs.captureButton, folder: prefs.captureFolder || null, game: runningGameName(), page: corePage() };
  const key = JSON.stringify(next);
  if (key === configured) return;
  configured = key;
  void core("capture_configure", next).catch(quiet("capture", "the capture settings didn't reach Rust"));
}

let gameBarOffered = false;
/** Main window only (src/eternal/media/index.ts). */
export function watchCapture() {
  if (!isTauri) return;
  configure();
  useStore.subscribe(configure);
  void core<{ recordingSince: number | null }>("capture_status").then((status) => {
    if (status.recordingSince) useCapture.setState({ recordingSince: status.recordingSince });
  }).catch(() => {});
  void import("@tauri-apps/api/event").then(({ listen }) => listen<CaptureEvent>("core-capture", ({ payload }) => {
    applyCaptureEvent(payload);
    // Game Bar heard the Xbox pad's Share too. Core 2.4.0: offered once, as a notice in Activities whose X sheet turns Game
    // Bar's captures off (Settings › Controllers › Capture can turn them back on).
    if (payload.gameBarToo && !gameBarOffered && !eternalSettings().captureGameBarAsked) {
      gameBarOffered = true;
      void setEternal({ captureGameBarAsked: true });
      window.setTimeout(() => notify(t("Game Bar heard that too, so there are two captures. X turns its captures off."), "info", "system", false,
        { eventId: GAME_BAR_OFFER, detail: t("Game Bar's captures") }), TOAST_MS + 400);
    }
  }, { target: "main" })).catch(() => {});
}

// Core 2.4.0: the Game Bar notice's X option (src/eternal/activities/noticeRows.ts).
const GAME_BAR_OFFER = "core-capture-gamebar-offer";
addNoticeRows((notice) => notice.media?.eventId !== GAME_BAR_OFFER ? [] : [{
  id: "gamebar-off", label: t("Turn off Game Bar's captures"), detail: t("One press, one capture. Settings › Controllers can undo it."),
  run: () => void core("capture_game_bar_set", { on: false }).then(() => {
    console.info("[core:pads] Game Bar's captures turned off from the Activities notice");
    removeNotification(notice.id);
    toast(t("Game Bar's captures are off. The capture button is Core's now."));
    return import("./settingsRows").then(({ refreshCaptureStatus }) => refreshCaptureStatus());
  }).catch((error) => toast(errorText(error), "warn")),
}]);
