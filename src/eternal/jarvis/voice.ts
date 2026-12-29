// Core 2.3.0: Jarvis speaks with home's voice (the owner's answer, 22 Dec: "your home's voice, through Home Assistant",
// one Jarvis). Home's answer goes back to Home Assistant's own text-to-speech, with the engine, language and voice of
// the Assist pipeline that answers (Rust: home_assistant.rs `speak`), and Core plays the audio. Music pauses while he
// speaks and fades back after (the same hold a game's trailer uses). Without a voice at home, or with Settings ›
// Home Assistant › Jarvis speaks off, the answer stays text only: Windows' own voice is never used.
import { create } from "zustand";
import { api, isTauri } from "../../api";
import { claimGameThemePreview } from "../../gameThemePreviewAudio";
import { core } from "../coreApi";
import { eternalSettings } from "../settings";
import { haConfigured } from "../system/homeAssistant";

type Spoken = { mime: string; audio: string; ms: number };

/** Whether Jarvis is speaking right now (the hold-Y panel stays up and his mark speaks). */
export const useJarvisSpeaking = create<{ speaking: boolean }>(() => ({ speaking: false }));

const log = (message: string, level: "info" | "warn" = "info") => { try { api.log(level, `[core:jarvis] ${message}`); } catch { /* no log outside the app */ } };

let playing: { audio: HTMLAudioElement; url: string; lease: { release(): void } | null; done: () => void } | null = null;
let asked = 0;
let ducked = false;

/** Other apps' sound low while he speaks, back after (the ears part's `voice_duck`; a build without it just doesn't duck). */
function duck(on: boolean) {
  if (ducked === on || !isTauri) return;
  ducked = on;
  void core("voice_duck", { on }).catch(() => undefined);
}

/** Whether a home answer will be spoken at all (Home Assistant set up and the setting on). */
export function homeSpeaks(): boolean {
  return isTauri && haConfigured() && eternalSettings().jarvisVoice !== false;
}

function audioUrl(spoken: Spoken): string | null {
  if (!/^audio\/[a-z0-9.+-]{1,30}$/i.test(spoken.mime) || !spoken.audio) return null;
  try {
    const binary = atob(spoken.audio);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return URL.createObjectURL(new Blob([bytes], { type: spoken.mime }));
  } catch {
    return null;
  }
}

/** Stops what Jarvis is saying (B on the panel, a new question, music the player starts). */
export function stopSpeaking() {
  asked++;
  const current = playing;
  playing = null;
  if (!current) return;
  current.audio.pause();
  current.audio.removeAttribute("src");
  URL.revokeObjectURL(current.url);
  current.lease?.release();
  duck(false);
  useJarvisSpeaking.setState({ speaking: false });
  current.done();
}

/**
 * Says `text` in home's voice. Resolves once he has finished (or was stopped): true when something was said, false
 * when home has no voice, the setting is off, or it failed (the text is on screen either way).
 */
export async function speakHome(text: string): Promise<boolean> {
  stopSpeaking();
  if (!homeSpeaks() || !text.trim()) return false;
  const run = ++asked;
  let spoken: Spoken | null;
  try {
    spoken = await core<Spoken | null>("ha_speak", { address: eternalSettings().haUrl, text, agent: eternalSettings().haJarvis?.id || null });
  } catch (error) {
    log(`home's voice failed: ${String(error).slice(0, 120)}`, "warn");
    return false;
  }
  if (run !== asked) return false;
  if (!spoken) return false; // home has no text-to-speech: text only (Rust logged why)
  const url = audioUrl(spoken);
  if (!url) { log("home's audio couldn't be read", "warn"); return false; }
  const audio = new Audio(url);
  return new Promise<boolean>((finish) => {
    let started = false;
    playing = { audio, url, lease: null, done: () => finish(started) };
    useJarvisSpeaking.setState({ speaking: true });
    // Music pauses while he speaks and fades back after; music the player starts stops him.
    const lease = claimGameThemePreview(() => { if (playing?.audio === audio) stopSpeaking(); });
    playing.lease = lease;
    audio.addEventListener("ended", () => { if (playing?.audio === audio) stopSpeaking(); });
    audio.addEventListener("error", () => { if (playing?.audio === audio) { log("home's audio didn't play", "warn"); stopSpeaking(); } });
    // Don't keep him waiting on a slow pause: at most 1.2 s, then he speaks anyway.
    void Promise.race([lease.ready, new Promise((done) => window.setTimeout(done, 1200))]).then(() => {
      if (playing?.audio !== audio) return;
      duck(true);
      audio.play().then(() => { started = true; log(`speaking in home's voice (ready in ${spoken!.ms} ms)`); },
        (error) => { if (playing?.audio !== audio) return; log(`home's audio didn't play: ${String(error).slice(0, 80)}`, "warn"); stopSpeaking(); }); // a newer answer stopped it
    });
  });
}

/**
 * Core 2.5.0: one of Core's own lines, said in home's voice when home can be reached (text only otherwise, as before).
 * Resolves like speakHome. Logs that it spoke, never what.
 */
export function speakLine(text: string): Promise<boolean> {
  return speakHome(text);
}
