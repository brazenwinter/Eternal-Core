// Core 1.3.0: pressing Download on a Steam game no longer throws Steam's Install window on screen.
// With Gaming Mode › Steam › "Let Core run Steam updates" on, Core starts the download through Steam in
// the background (src-tauri/src/eternal/steam_install.rs) and its progress shows in Activities; with it
// off, Core says so in one line and leaves Steam where it is. A step that is the player's own (a licence
// agreement, a CD key) brings Steam's window up for them, and Aster's own follower takes it from there.
import { isTauri } from "../../api";
import { t } from "../../i18n";
import { notify } from "../../notifications";
import type { Game } from "../../types";
import { setSteamPhase, steamPhase, steamRowPress } from "./steamPhase";


// Several ways of saying each thing, taken in turn, so the same line doesn't come back every time.
// 2.1.0 (2.0.0 tour: two Alan Wake notices at once): no notice while things go to plan. The row says each step; a
// notice comes only when Steam needs him, when it didn't answer or turned the game down, and Aster's own
// "Download complete" at the end. Each kind is said once per download.
const SAY = {
  off: ["I can't start {name} while Steam keeps me out. Turn on Let Core run Steam updates in Settings › Gaming Mode › Steam.",
    "Steam downloads need Let Core run Steam updates (Settings › Gaming Mode › Steam). Then {name} is one press away."],
  unreachable: ["Steam didn't answer for {name}. Press its row to try again.", "No word from Steam about {name}. One more press on its row usually does it."],
  needs_you: ["Steam wants your answer before {name} downloads. Its window is in front.", "{name} needs a word from you in Steam's window first."],
  failed: ["Steam couldn't start {name}{detail}.", "Steam turned {name} down{detail}."],
  gave_up: ["Steam never took {name}. Press Download to try again.", "{name} didn't make it into Steam's downloads. Another press should do it."],
  unsupported: ["This Steam won't let me start {name} quietly. Restart Steam from Settings › Gaming Mode › Steam, then try again.",
    "Steam isn't taking quiet downloads right now. A restart of Steam (Settings › Gaming Mode › Steam) should fix it for {name}."],
} as const;
const turn: Record<string, number> = {};
/** What was said for each download, so a kind is never said twice for the same one. */
const said = new Map<string, Set<string>>();

function say(kind: keyof typeof SAY, id: string, name: string, detail = "", tone: "info" | "warn" = "info") {
  const done = said.get(id) ?? new Set<string>();
  if (done.has(kind)) return;
  done.add(kind);
  said.set(id, done);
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
    return row && (row.state === "pending" || row.state === "client") ? { installs: { ...state.installs, [id]: { ...row } } } : {};
  });
}

/** 2.0.0: each step of a download Core started (src-tauri/src/eternal/steam_install.rs, `core-steam-install`). */
function listen(): Promise<void> {
  listening ??= import("@tauri-apps/api/event").then(({ listen }) => listen<Step>("core-steam-install", ({ payload }) => {
    const { id, phase } = payload;
    const name = names.get(id) ?? "";
    console.info("[core] steam install step", id, phase, payload.ahead ?? "");
    switch (phase) {
      case "steam": case "starting": case "disk": case "needs_you":
        if (phase === "needs_you") say("needs_you", id, name);
        setSteamPhase(id, { phase });
        return void touchRow(id, false);
      case "queued":
        // Only ever sent while Steam's own queue lists others ahead of it.
        setSteamPhase(id, payload.ahead ? { phase, ahead: payload.ahead } : null);
        return void touchRow(id, false);
      case "started": case "running":
        // Steam is on it: Aster's follower reports the download itself, in Steam's own figures.
        if (steamPhase(id)?.phase !== "queued" || phase === "running") setSteamPhase(id, null);
        return void touchRow(id, false);
      case "unreachable":
        // The row stays, saying so, and a press on it tries again.
        setSteamPhase(id, { phase: "no_answer" });
        say("unreachable", id, name, "", "warn");
        return void touchRow(id, false);
      case "gave_up":
        setSteamPhase(id, null);
        say("gave_up", id, name);
        said.delete(id);
        return void touchRow(id, true);
      default:
        setSteamPhase(id, null);
        if (phase in SAY) say(phase as keyof typeof SAY, id, name, payload.detail ? `: ${payload.detail}` : "", phase === "failed" ? "warn" : "info");
        else say("unreachable", id, name, "", "warn");
        said.delete(id);
        return void touchRow(id, true);
    }
  })).then(() => undefined, (error) => { listening = null; throw error; });
  return listening;
}

async function begin(game: Game): Promise<string> {
  // invoke directly: coreApi.ts reads the store, and store.ts calls this.
  const { invoke } = await import("@tauri-apps/api/core");
  await listen();
  names.set(game.id, game.name);
  setSteamPhase(game.id, { phase: "starting" });
  return invoke<string>("plugin:eternal|steam_install_begin", { id: game.id, name: game.name });
}

/**
 * Core's way for a Steam game that isn't installed. Answers "started" when Core took the download (the row stays
 * and follows it), "stop" when it can't (the caller drops the row), or null to go on Aster's way (only outside the
 * app, or for a game that isn't Steam's). 1.4.0: a Steam download never falls back to Aster's install, which brought
 * Steam's own window up. 2.0.0 (1.4.0 tour): Core no longer waits on Steam: it starts the download in its own task
 * and returns at once; the row keeps Core's words for each step. 2.1.0: see steamPhase.ts for the words.
 */
export async function coreSteamInstall(game: Game): Promise<"started" | "stop" | null> {
  if (!isTauri || game.source !== "steam" || game.installed) return null;
  said.delete(game.id);
  let answer: string;
  try {
    answer = await begin(game);
  } catch (error) {
    // 1.4.0: never Aster's install, which brings Steam's own window up ("Waiting for Steam").
    console.warn("[core] steam install", error);
    setSteamPhase(game.id, null);
    say("unreachable", game.id, game.name, "", "warn");
    said.delete(game.id);
    return "stop";
  }
  console.info("[core] steam install", game.id, answer);
  if (answer === "accepted") return "started";
  setSteamPhase(game.id, null);
  say(answer === "off" ? "off" : "failed", game.id, game.name, "", "warn");
  said.delete(game.id);
  return "stop";
}

/**
 * 2.1.0: a press on a Steam row Core started (its Activities row, the game page's download tile). Queued behind
 * another download: Start now (Steam's own "download now" for it). Steam didn't answer: tries again. Answers whether
 * the press was the row's.
 */
export function coreSteamRowPress(game: Pick<Game, "id" | "name">): boolean {
  const press = steamRowPress(game.id);
  if (!press) return false;
  if (press === "start") {
    void import("../../store").then((store) => store.resumeSteamTransfer(game.id));
    return true;
  }
  said.delete(game.id);
  void begin(game as Game).then((answer) => {
    if (answer === "accepted") return;
    setSteamPhase(game.id, null);
    say(answer === "off" ? "off" : "failed", game.id, game.name, "", "warn");
    void touchRow(game.id, true);
  }, (error) => {
    console.warn("[core] steam install retry", error);
    setSteamPhase(game.id, { phase: "no_answer" });
    void touchRow(game.id, false);
  });
  void touchRow(game.id, false);
  return true;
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
