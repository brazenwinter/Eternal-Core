// Core 3.2.0: the listening engine's hooks for the rest of Core (the voice slice owns the engine; the party and anywhere
// slices call these). One request at a time, the same Rust engine as hold Y (voice.rs): Core's own ears when downloaded,
// Windows' service otherwise; the TV quiets while the mic is open. What he says is handed to the caller only, in memory:
// nothing here logs or keeps it.
//
// - listenOnce({ source, auto }): one request that ends by itself ("follow": 4 s for him to start, then until he stops;
//   "dictate": until he stops talking). Resolves with the words, or with why there were none ("silence" when nobody spoke:
//   never take silence as a yes).
// - stopNow(): ends the current request sooner (A on the Speak key), keeping what was heard.
// - cancelNow(): ends it and throws the words away.
// - onListeningChange(listener): told true when Core's mic opens for Jarvis or dictation, false when it closes (the party
//   slice mutes him on Discord meanwhile). Returns the function that stops telling it.
// - isListening(): whether the mic is open now.
// Rust has the same two for Rust code: `voice::on_listening` and `voice::listening_now`.
import { cancelListening, startListening, stopListening, useVoice, type ListenAuto, type ListenSource } from "../search/voice";
import type { VoiceReason } from "../search/voiceState";

export type Heard = { text: string; reason: VoiceReason | null };
export type ListenOptions = {
  source: ListenSource;
  auto: ListenAuto;
  /** The words so far, while he talks (Windows' service as he speaks; Core's own ears at each pause). */
  onWords?: (words: string) => void;
  /** His voice began. */
  onSpeaking?: () => void;
};

/** One request that ends by itself. A request already listening isn't interrupted: this resolves at once as cancelled. */
export function listenOnce(options: ListenOptions): Promise<Heard> {
  if (useVoice.getState().listening) return Promise.resolve({ text: "", reason: "cancelled" });
  return new Promise<Heard>((resolve) => {
    let settled = false;
    let started = false;
    const finish = (heard: Heard) => {
      if (settled) return;
      settled = true;
      stop();
      resolve(heard);
    };
    const stop = useVoice.subscribe((state, previous) => {
      if (state.listening) started = true;
      if (state.speaking && !previous.speaking) options.onSpeaking?.();
      if (state.words !== previous.words && state.words) options.onWords?.(state.words);
      // Ended without words (silence, no mic, cancelled…): the "done" event carried the reason.
      if (started && previous.listening && !state.listening) {
        window.setTimeout(() => finish({ text: "", reason: useVoice.getState().reason ?? (useVoice.getState().error ? "engine" : "silence") }), 0);
      }
    });
    void startListening((text) => finish({ text, reason: null }), options.source, options.auto).then(() => {
      // It never started (outside the app, muted, no mic): voice.ts set the error.
      if (!useVoice.getState().listening && !settled && !started) finish({ text: "", reason: useVoice.getState().reason ?? "engine" });
    });
  });
}

/** Ends the current request sooner, keeping what was heard (A on the Speak key). */
export function stopNow() { stopListening(); }

/** Ends the current request and throws the words away. */
export function cancelNow() { cancelListening(); }

/** Whether Core's mic is open (for Jarvis, a follow-up or dictation). */
export function isListening(): boolean { return useVoice.getState().listening; }

/** Told true when Core's mic opens, false when it closes. Returns the function that stops telling it. */
export function onListeningChange(listener: (open: boolean) => void): () => void {
  return useVoice.subscribe((state, previous) => { if (state.listening !== previous.listening) listener(state.listening); });
}
