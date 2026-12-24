// Core 2.5.0: what the page knows about a held request, as a pure step from one "core-voice" event to the next (the
// contract with the panel; tested in voiceState.test.mjs). voice.ts owns the listener and the Rust commands.

export type VoicePhase = "idle" | "preparing" | "listening";
export type VoiceEngine = "core" | "windows";
export type VoiceReason = "silence" | "no_mic" | "mic_blocked" | "muted" | "network" | "engine" | "cancelled";

export type VoiceState = {
  listening: boolean;
  words: string;
  final: string;
  error: string | null;
  phase: VoicePhase;
  /** His voice's level, 0..1, about 15 times a second while listening. */
  level: number;
  /** The mic's name ("DualSense Wireless Controller"), when Windows gives one. */
  mic: string | null;
  engine: VoiceEngine | null;
  /** Why the last request ended without words; null when it had words. */
  reason: VoiceReason | null;
  /** A plain line for the panel ("DJI Mic 3 is connected but not sending sound"); never his words. */
  detail: string | null;
  /** Core 3.2.0: his voice began in a request that ends by itself (the ring round Jarvis's mark bursts). */
  speaking: boolean;
};

export type VoiceEvent =
  | { kind: "preparing"; mic?: string | null; turn?: number }
  | { kind: "ready"; mic?: string | null; engine?: VoiceEngine; turn?: number }
  | { kind: "level"; level: number; turn?: number }
  | { kind: "speaking"; turn?: number }
  | { kind: "words"; text: string; turn?: number }
  | { kind: "phrase"; text: string; turn?: number }
  | { kind: "done"; reason?: VoiceReason | null; detail?: string | null; engine?: VoiceEngine; text?: string; turn?: number };

const join = (...parts: string[]) => parts.filter(Boolean).join(" ");

/** The next state, and (on "done") the words to hand to the caller ("" when none). */
export function nextVoice(state: VoiceState, event: VoiceEvent): { state: Partial<VoiceState>; finished?: { text: string } } {
  switch (event.kind) {
    case "preparing":
      return { state: { phase: "preparing", listening: true, mic: event.mic ?? state.mic, level: 0, reason: null, detail: null, speaking: false } };
    case "ready":
      return { state: { phase: "listening", mic: event.mic ?? state.mic, engine: event.engine ?? state.engine } };
    case "level": {
      const level = Number.isFinite(event.level) ? Math.max(0, Math.min(1, event.level)) : 0;
      return { state: { level } };
    }
    case "speaking":
      return { state: { speaking: true } };
    case "words":
      return { state: { words: join(state.final, event.text) } };
    case "phrase": {
      const final = join(state.final, event.text);
      return { state: { final, words: final } };
    }
    case "done": {
      const text = (state.final || state.words).trim();
      const reason = event.reason ?? (text ? null : "silence");
      return {
        state: { listening: false, phase: "idle", level: 0, speaking: false, engine: event.engine ?? state.engine,
          reason: reason === "cancelled" ? "cancelled" : text ? null : reason, detail: text ? null : event.detail ?? null },
        finished: { text: reason === "cancelled" ? "" : text },
      };
    }
  }
}
