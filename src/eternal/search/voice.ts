// Hold Y to talk (Core 1.4.0, T14Search; Jarvis since 2.2.0). Core 2.5.0 (voice review, "Add all eight"): Rust listens
// with Core's own ears once he has downloaded them, or with Windows' service until then
// (src-tauri/src/eternal/voice.rs), and tells this page what happens through "core-voice" events:
//   preparing (the mic is opening: the panel says "One moment, sir."), ready (the mic is truly open; the panel ticks),
//   level (his voice, about 15 times a second), words / phrase (what was heard), done (with the real reason when no
//   words came: silence, no_mic, mic_blocked, muted, network, engine, cancelled).
// The contract with the panel (VoicePanel.tsx): useVoice keeps { listening, words, final, error } and adds
// { phase, level, mic, engine, reason, detail }; `done(text)` is called only when there are words.
// While the mic is open, Core's own music is held (the same hold Jarvis's voice and a game's trailer use) and Rust
// lowers every other app (duck.rs). His words stay on this page: nothing here logs or keeps them.
import { create } from "zustand";
import { isTauri } from "../../api";
import { claimGameThemePreview } from "../../gameThemePreviewAudio";
import { core } from "../coreApi";
import { nextVoice, type VoiceEvent, type VoiceState } from "./voiceState";
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed

export type { VoiceEngine, VoicePhase, VoiceReason, VoiceState } from "./voiceState";

export const useVoice = create<VoiceState>(() => ({
  listening: false, words: "", final: "", error: null,
  phase: "idle", level: 0, mic: null, engine: null, reason: null, detail: null,
}));

let unlisten: (() => void) | undefined;
let onDone: ((text: string) => void) | undefined;
/** The newest request seen; events of earlier ones are ignored. */
let turn = 0;
let hold: { release(): void } | null = null;

function releaseHold() {
  hold?.release();
  hold = null;
}

function apply(event: VoiceEvent) {
  if (typeof event.turn === "number") {
    if (event.turn < turn) return;
    turn = event.turn;
  }
  const { state, finished } = nextVoice(useVoice.getState(), event);
  useVoice.setState(state);
  if (!finished) return;
  releaseHold();
  const finish = onDone;
  onDone = undefined;
  if (finished.text) finish?.(finished.text);
}

async function listenOnce() {
  if (unlisten) return;
  const { listen } = await import("@tauri-apps/api/event");
  unlisten = await listen<VoiceEvent>("core-voice", ({ payload }) => apply(payload), { target: "main" });
}

/** Starts listening; `done` gets the words once he lets go (`stopListening`). `source` is only for Core's log. */
export async function startListening(done: (text: string) => void, source: "y" | "view" | "search" = "y") {
  if (!isTauri || useVoice.getState().listening) return;
  onDone = done;
  useVoice.setState({ listening: true, words: "", final: "", error: null, phase: "preparing", level: 0, reason: null, detail: null });
  // Core's own music waits while he speaks (other apps are lowered by Rust); nothing to do if something takes it over.
  releaseHold();
  hold = claimGameThemePreview(() => { hold = null; });
  await listenOnce();
  try {
    await core("voice_start", { source });
  } catch (error) {
    const message = String(error).replace(/^Error:\s*/, "");
    // The "done" event (with its reason) normally arrives first; this also covers a start that never reached Rust.
    if (useVoice.getState().listening) { onDone = undefined; releaseHold(); }
    useVoice.setState({ listening: false, phase: "idle", level: 0, error: message });
    window.setTimeout(() => useVoice.setState((now) => now.error === message ? { error: null } : {}), 6000);
  }
}

/** He let go: Rust keeps about 300 ms more, then recognises. Safe in every state, before "ready" too. */
export function stopListening() {
  if (!useVoice.getState().listening) return;
  void core("voice_stop").catch(quiet("voice", "listening didn't stop"));
}

/** Stops and throws the words away. */
export function cancelListening() {
  onDone = undefined;
  if (useVoice.getState().listening) void core("voice_cancel").catch(quiet("voice", "listening wasn't cancelled"));
  releaseHold();
  useVoice.setState({ listening: false, words: "", final: "", phase: "idle", level: 0 });
}

/** Core's own ears: the model's state (Rust's voice_model_state). */
export type VoiceModelState = {
  state: "none" | "downloading" | "verifying" | "ready" | "failed";
  bytesDone: number;
  bytesTotal: number;
  sizeMb: number;
  reason: string | null;
};

export const voiceModelState = () => core<VoiceModelState>("voice_model_state");
/** Only ever from his press of Download on Core's first-time card. */
export const downloadVoiceModel = () => core<void>("voice_model_download");
export const cancelVoiceModel = () => core<void>("voice_model_cancel");
/** Jarvis is answering aloud: other apps stay low meanwhile (Rust's duck.rs, reason "speaking"). */
export const duckForSpeaking = (on: boolean) => core<void>("voice_duck", { on }).catch(quiet("voice", "other apps' sound didn't change for Jarvis"));
