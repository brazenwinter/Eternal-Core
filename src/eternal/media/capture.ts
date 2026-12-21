// Core 1.4.0, the capture button (board T14MediaButton). Press: a screenshot. Hold half a second: a clip
// starts; press again to stop. Rust reads the button on every SDL pad, over games too
// (src-tauri/src/eternal/capture.rs); this side shows the toast and the REC pill while Core is in front, keeps
// Rust told of the settings and the running game's name, and offers the Control Center's Capture item
// (`captureNow`) for pads without a capture button. Above a game, the overlay window shows the same toast.
//
// 2.1.0 (T20Media): the REC chip shows at once with its timer; a press stops the clip and the chip says it's saving
// straight away, then turns into the saved clip with its picture ("Clip saved · 1:24"), in the same corner. A clip that
// came out blank says so (Rust puts the file in the Recycle Bin).
import { create } from "zustand";
import { isTauri } from "../../api";
import { t } from "../../i18n";
import { gamesRunning, toast, useStore } from "../../store";
import { core } from "../coreApi";
import { eternalSettings, setEternal } from "../settings";

export type CaptureEvent = {
  kind: "shot" | "recording" | "saving" | "clip" | "failed";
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
};

export const useCapture = create<CaptureState>(() => ({ toast: null, recordingSince: null, saving: null, saved: 0 }));
let serial = 0;
const TOAST_MS = 4200;

/** Applies one event from Rust to the state (main window and the overlay share this). */
export function applyCaptureEvent(event: CaptureEvent) {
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
  catch (error) { toast(String(error), "warn"); }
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

let configured = "";
function configure() {
  const prefs = eternalSettings();
  const next = { enabled: prefs.captureButton, folder: prefs.captureFolder || null, game: runningGameName() };
  const key = JSON.stringify(next);
  if (key === configured) return;
  configured = key;
  void core("capture_configure", next).catch(() => {});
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
    // Game Bar heard the Xbox pad's Share too: say once, calmly, where its capture can be turned off.
    if (payload.gameBarToo && !gameBarOffered && !eternalSettings().captureGameBarAsked) {
      gameBarOffered = true;
      void setEternal({ captureGameBarAsked: true });
      window.setTimeout(() => toast(t("Game Bar heard that too. Settings › Controllers › Capture can turn its captures off."), "info"), TOAST_MS + 400);
    }
  }, { target: "main" })).catch(() => {});
}
