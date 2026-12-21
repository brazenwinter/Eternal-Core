// Core 1.3.0: pressing Download on a Steam game no longer throws Steam's Install window on screen.
// With Gaming Mode › Steam › "Let Core run Steam updates" on, Core starts the download through Steam in
// the background (src-tauri/src/eternal/steam_install.rs) and its progress shows in Activities; with it
// off, Core says so in one line and leaves Steam where it is. A step that is the player's own (a licence
// agreement, a CD key) brings Steam's window up for them, and Aster's own follower takes it from there.
import { isTauri } from "../../api";
import { t } from "../../i18n";
import { notify } from "../../notifications";
import type { Game } from "../../types";
import { setSteamPhase, steamPhase } from "./steamPhase";


// Several ways of saying each thing, taken in turn, so the same line doesn't come back every time.
const SAY = {
  started: ["Downloading {name} through Steam. Progress is in Activities.", "{name} is on its way down. Activities has the progress.",
    "Steam's fetching {name}. I'll keep an eye on it in Activities."],
  queued: ["Steam has {name} in its queue. The row stays until it starts.", "{name} is queued in Steam. I'll follow it from here."],
  off: ["I can't start {name} while Steam keeps me out. Turn on Let Core run Steam updates in Settings › Gaming Mode › Steam.",
    "Steam downloads need Let Core run Steam updates (Settings › Gaming Mode › Steam). Then {name} is one press away."],
  unreachable: ["Steam hasn't opened its door to me yet. Restart Steam from Settings › Gaming Mode › Steam, then try {name} again.",
    "Steam isn't answering me just now. A restart of Steam usually sorts it; then try {name} again."],
  needs_you: ["Steam wants your answer before {name} downloads. Its window is up.", "{name} needs a yes from you in Steam's window first."],
  failed: ["Steam couldn't start {name}{detail}.", "Steam turned {name} down{detail}."],
  gave_up: ["Steam still hasn't started {name}. It stays in Steam's queue, and shows here once Steam gets to it.",
    "{name} is still waiting its turn in Steam. I'll pick it up when Steam starts it."],
  unsupported: ["This Steam won't let me start {name} quietly. Restart Steam from Settings › Gaming Mode › Steam, then try again.",
    "Steam isn't taking quiet downloads right now. A restart of Steam (Settings › Gaming Mode › Steam) should fix it for {name}."],
} as const;
const turn: Record<string, number> = {};

function say(kind: keyof typeof SAY, name: string, detail = "", tone: "info" | "warn" = "info") {
  const lines = SAY[kind];
  const index = (turn[kind] = ((turn[kind] ?? -1) + 1) % lines.length);
  notify(t(lines[index], { name, detail }), tone, "installs");
}

type Step = { id: string; phase: string; ahead?: number; detail?: string };
const names = new Map<string, string>();
let listening: Promise<void> | null = null;

/** Touches the row so the Library and the game page redraw its words; drops it when the download ended. */
async function touchRow(id: string, drop: boolean) {
  const store = await import("../../store");
  if (drop) return store.dropInstall(id);
  store.useStore.setState((state) => {
    const row = state.installs[id];
    return row && row.state === "pending" ? { installs: { ...state.installs, [id]: { ...row } } } : {};
  });
}

/** 2.0.0: each step of a download Core started (src-tauri/src/eternal/steam_install.rs, `core-steam-install`). */
function listen(): Promise<void> {
  listening ??= import("@tauri-apps/api/event").then(({ listen }) => listen<Step>("core-steam-install", ({ payload }) => {
    const { id, phase } = payload;
    const name = names.get(id) ?? "";
    console.info("[core] steam install step", id, phase);
    switch (phase) {
      case "starting": case "disk": case "needs_you": case "queued":
        if (phase === "needs_you") say("needs_you", name);
        if (phase === "queued" && steamPhase(id)?.phase !== "queued") say("queued", name);
        setSteamPhase(id, { phase, ahead: payload.ahead });
        return void touchRow(id, false);
      case "started":
        // Aster's follower now reports the download itself; the row's words become Steam's progress.
        setSteamPhase(id, null);
        say("started", name);
        return void touchRow(id, false);
      case "gave_up":
        setSteamPhase(id, null);
        say("gave_up", name);
        return void touchRow(id, true);
      default:
        setSteamPhase(id, null);
        if (phase in SAY) say(phase as keyof typeof SAY, name, payload.detail ? `: ${payload.detail}` : "", phase === "failed" ? "warn" : "info");
        else say("unreachable", name);
        return void touchRow(id, true);
    }
  })).then(() => undefined, (error) => { listening = null; throw error; });
  return listening;
}

/**
 * Core's way for a Steam game that isn't installed. Answers "started" when Core took the download (the row stays
 * and follows it), "stop" when it can't (the caller drops the row), or null to go on Aster's way (only outside the
 * app, or for a game that isn't Steam's). 1.4.0: a Steam download never falls back to Aster's install, which brought
 * Steam's own window up. 2.0.0 (1.4.0 tour): Core no longer waits on Steam (up to three minutes, "Waiting for
 * Steam"): it starts the download in its own task and returns at once; the row keeps Core's words for each step:
 * Starting download, Preparing disk space, Queued in Steam, Answer in Steam.
 */
export async function coreSteamInstall(game: Game): Promise<"started" | "stop" | null> {
  if (!isTauri || game.source !== "steam" || game.installed) return null;
  let answer: string;
  try {
    // invoke directly: coreApi.ts reads the store, and store.ts calls this.
    const { invoke } = await import("@tauri-apps/api/core");
    await listen();
    names.set(game.id, game.name);
    setSteamPhase(game.id, { phase: "starting" });
    answer = await invoke<string>("plugin:eternal|steam_install_begin", { id: game.id, name: game.name });
  } catch (error) {
    // 1.4.0: never Aster's install, which brings Steam's own window up ("Waiting for Steam").
    console.warn("[core] steam install", error);
    setSteamPhase(game.id, null);
    say("unreachable", game.name);
    return "stop";
  }
  console.info("[core] steam install", game.id, answer);
  if (answer === "accepted") return "started";
  setSteamPhase(game.id, null);
  say(answer === "off" ? "off" : "failed", game.name);
  return "stop";
}

/** 2.0.0: a row still waiting on Steam (not yet followed) goes when its download is cancelled. */
export function steamRowWaiting(id: string): boolean {
  return !!steamPhase(id);
}

const CANCEL = {
  ok: ["{name} is out of Steam's queue.", "Taken {name} off Steam's list. Nothing more comes down."],
  off: ["I can't reach Steam's queue while Let Core run Steam updates is off (Settings › Gaming Mode › Steam)."],
  other: ["Steam wouldn't let go of {name} just now. Try Cancel again in a moment.", "Steam kept {name} in its queue. One more try usually does it."],
} as const;
const cancelTurn: Record<string, number> = {};
function sayCancel(kind: keyof typeof CANCEL, name: string) {
  const lines = CANCEL[kind];
  const index = (cancelTurn[kind] = ((cancelTurn[kind] ?? -1) + 1) % lines.length);
  notify(t(lines[index], { name }), kind === "ok" ? "info" : "warn", "installs");
}

/**
 * 1.4.0 (Vonn's tour: "Can't cancel download"): Cancel on a downloading Steam game takes it out of Steam's own
 * queue through Steam's connection, as Steam's Downloads page does, and Core stops following it. Never opens Steam.
 */
export async function coreSteamCancel(game: Game): Promise<void> {
  let state = "unreachable";
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    state = await invoke<string>("plugin:eternal|steam_download_cancel", { id: game.id });
  } catch (error) {
    console.warn("[core] steam cancel", error);
  }
  console.info("[core] steam cancel", game.id, state);
  if (state === "ok" && steamPhase(game.id)) { setSteamPhase(game.id, null); void touchRow(game.id, true); }
  sayCancel(state === "ok" ? "ok" : state === "off" ? "off" : "other", game.name);
}
