// Core 3.0.0 (board M3Jarvis): Jarvis over a game. Holding Select over a game calls him (Rust's Home reader, home_keys.rs and
// guide.rs, sends "core-jarvis-talk"), but his panel lives in Core's main window, which sits behind the game. So while a talk that
// started over a game runs, this mirrors the voice panel's state (VoicePanel.tsx's useTalk) to Rust, which shows it in a small
// window at the top left over the game (control/hud.rs, Hud.tsx) and hides it when the panel closes or Core is in front.
import { isTauri } from "../../../api";
import { hudJarvis, type JarvisView } from "./api";
import { showsOverGame } from "./model";

let watching = false;
let stop: (() => void) | undefined;

const log = (line: string) => { void import("../../../api").then(({ api }) => api.log("info", `[core:jarvis] ${line}`)).catch(() => {}); };

async function mirror() {
  const { useTalk } = await import("../../controls/VoicePanel");
  stop?.();
  let sent = "";
  const send = (state: { phase: string; words: string; answer: string; note?: string | null; from?: string }) => {
    const shown = showsOverGame(state.phase);
    const view: JarvisView = { phase: shown ? state.phase : "idle", words: state.words, answer: state.answer, note: state.note ?? null, from: state.from ?? null };
    const key = JSON.stringify(view);
    if (key === sent) return;
    sent = key;
    hudJarvis(view).catch((error) => log(`panel over the game not shown: ${String(error)}`));
    if (!shown && state.phase === "idle") { stop?.(); stop = undefined; }
  };
  send(useTalk.getState());
  stop = useTalk.subscribe(send);
}

/** Once, from Core Control's start-up in the main window. */
export function watchJarvisOverGame() {
  if (watching || !isTauri) return;
  watching = true;
  void import("@tauri-apps/api/event").then(({ listen }) => listen<{ phase: string; from?: string }>("core-jarvis-talk", ({ payload }) => {
    // Rust only calls him from a held Select over a game, or Home + Select: both may be over a game, and Rust decides whether a
    // game is in front before it shows anything.
    if (payload.phase === "start") void mirror();
  }));
}
