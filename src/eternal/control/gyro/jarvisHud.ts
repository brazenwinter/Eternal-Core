// Core 3.0.0 (board M3Jarvis): Jarvis over a game. Holding Select over a game calls him (Rust's Home reader, home_keys.rs and
// guide.rs, sends "core-jarvis-talk"), but his panel lives in Core's main window, which sits behind the game. So while a talk that
// started over a game runs, this mirrors the voice panel's state (VoicePanel.tsx's useTalk) to Rust, which shows it in a small
// window at the top left over the game (control/hud.rs, Hud.tsx) and hides it when the panel closes or Core is in front.
// Core 3.2.0 (M32Party, M32Reply): the window also carries "Friends can't hear you" under him while he talks in a Discord call, the
// "Friends can hear you" card after, and a spoken reply waiting for Home then A (`extra`, party/hudView.ts). It stays up while either
// is showing, even once the panel itself has closed.
import { isTauri } from "../../../api";
import { hudJarvis, type JarvisView } from "./api";
import { showsOverGame } from "./model";

let watching = false;
let stop: (() => void) | undefined;

const log = (line: string) => { void import("../../../api").then(({ api }) => api.log("info", `[core:jarvis] ${line}`)).catch(() => {}); };

let busy = false;
let waiting: JarvisView | null = null;
async function drain() {
  busy = true;
  try {
    while (waiting) {
      const view = waiting;
      waiting = null;
      await hudJarvis(view).catch((error) => log(`panel over the game not shown: ${String(error)}`));
    }
  } finally { busy = false; }
}

async function mirror() {
  const [{ useTalk }, { useParty }, { useReply }, { hudExtra }] = await Promise.all([import("../../controls/VoicePanel"),
    import("../../party/party"), import("../../party/reply"), import("../../party/hudView")]);
  stop?.();
  let sent = "";
  const send = () => {
    const state = useTalk.getState();
    const shown = showsOverGame(state.phase);
    // 3.2.0 (voice): the close matches as one line ("1 Ember Reach · 2 Emberfall"), and the follow-up's ring.
    const note = state.phase === "choose" && state.choices?.length ? state.choices.map((choice, index) => `${index + 1} ${choice.name}`).join(" · ") : state.note ?? null;
    // 3.2.0 (party): the party line, the "Friends can hear you" card or a spoken reply keep the window up after the panel closes.
    const extra = hudExtra(useParty.getState(), useReply.getState(), shown);
    const phase = shown ? state.phase : extra ? extra.kind : "idle";
    const view: JarvisView = { phase, words: state.words, answer: state.answer, note, from: state.from ?? null,
      ringAt: shown && state.follow ? state.follow.at ?? 0 : null, burst: shown && !!state.follow?.burst, extra };
    const key = JSON.stringify(view);
    if (key === sent) return;
    sent = key;
    // Core 3.4.0 (code check 33): one call at a time, in order; a view that changes meanwhile goes next (the newest only).
    waiting = view;
    if (!busy) void drain();
    if (phase === "idle") { stop?.(); stop = undefined; }
  };
  send();
  const offs = [useTalk.subscribe(send), useParty.subscribe(send), useReply.subscribe(send)];
  stop = () => offs.forEach((off) => off());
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
