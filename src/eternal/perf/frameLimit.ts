// Core 3.4.0 (board M34Frames; plan "Frame limit" and "Room for frame generation"): the frame limit for each game starts
// working. Until 3.3.0 the Game settings row only saved the choice and said it wasn't applied.
//
// How: Radeon Chill with its lowest and highest set to the same number, through Aster's own AMD controls (amd_controls.rs).
// AMD's Frame Rate Target Control works in full screen only, so Chill is the one to try; whether it holds in a borderless game
// is the first thing to prove on his PC. Through the driver, never inside the game: nothing is hooked and no key is sent, so
// games with anti-cheat are safe. Chill is put back as it was when the game closes (kept in settings too, so a restart of
// Core in between still puts it back). AMD's RSR turns Chill off, so the two never run together (the driver decides that).
//
// Room for Lossless Scaling (his own switch per game, off at first): with Lossless Scaling making frames for the game, Core
// starts from his limit (or the TV's rate shared out by the multiplier) and lowers it a few frames at a time while the card is
// full, then stops. Written from scratch: the project the idea came from gives no license for its code.
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../../api";
import { patchAster } from "../../aster";
import { gamesRunning, useStore } from "../../store";
import { coreLog } from "../downloads/log";
import { core } from "../coreApi";
import { eternalSettings } from "../settings";
import { coreGameSettings } from "../game/prefs";
import { nextHistory, chillPlan, chillRestore, roomStart, roomStep, type Chill, type ChillStep } from "./frameLimitRules";
import { create } from "zustand";

declare module "../../types" {
  interface AsterSettings {
    /** Core 3.4.0: Radeon Chill as it was before Core set a game's frame limit, until it is put back. */
    coreChillBefore?: Chill & { game: string };
  }
}

type Control = { id: string; value: boolean | number; range?: { min: number; max: number; step: number } | null };
type Status = { available: boolean; controls: Control[] };

/** What the tiles show: the limit in force now for the game in front, and whether room is still being looked for. */
export const useFrameLimitLive = create<{ game: string | null; limit: number | null; room: "off" | "looking" | "settled"; unavailable: boolean;
  /** Core 3.4.0 (board M34Motion3): the last limits held while room is looked for, oldest first, for the tile's line. */
  history: number[] }>(() => ({ game: null, limit: null, room: "off", unavailable: false, history: [] }));


const log = (...parts: unknown[]) => coreLog("info", "[core:framelimit]", ...parts);

function chillOf(status: Status): Chill | null {
  const get = (id: string) => status.controls.find((control) => control.id === id)?.value;
  const on = get("chill"), min = get("chill_min"), max = get("chill_max");
  if (typeof on !== "boolean" || typeof min !== "number" || typeof max !== "number") return null;
  return { on, min, max };
}

/** Chill's allowed range on this card (its lowest and highest frame rates). */
function rangeOf(status: Status): { min: number; max: number } | null {
  const range = status.controls.find((control) => control.id === "chill_max")?.range;
  return range ? { min: range.min, max: range.max } : null;
}

async function apply(steps: ChillStep[]): Promise<Status | null> {
  let last: Status | null = null;
  for (const step of steps) last = await invoke<Status>("amd_controls_set", { id: step.id, value: step.value });
  return last;
}

/** The game in front (playing, never suspended), newest first. */
const frontGame = () => {
  const state = useStore.getState();
  return gamesRunning(state).filter((entry) => entry.detected).sort((a, b) => b.startedAt - a.startedAt)[0]?.id ?? null;
};

/** Lossless Scaling makes frames for this game, and its mode. */
function losslessMode(game: string): string | null {
  if (!eternalSettings().losslessGames.includes(game)) return null;
  const mode = useStore.getState().settings?.aster?.coreLosslessChoices?.[game]?.framegen ?? "x2";
  return mode === "off" ? null : mode;
}

let active: { game: string; limit: number; room: boolean } | null = null;
let busy = false;
let again = false;
let roomTimer: number | undefined;
let gpu: (number | null)[] = [];

async function tvHz(): Promise<number> {
  const status = await core<{ screen?: { hz: number } | null }>("picture_status", { game: null }).catch(() => null);
  return status?.screen?.hz ?? 120;
}

/** What the limit for this game should be now (null: none). */
async function wanted(game: string): Promise<{ limit: number; room: boolean } | null> {
  const own = coreGameSettings(game);
  const mode = losslessMode(game);
  const room = !!own.frameRoom && !!mode;
  if (room) return { limit: roomStart(own.frameLimit, await tvHz(), mode!), room: true };
  if (own.frameLimit && own.frameLimit > 0) return { limit: own.frameLimit, room: false };
  return null;
}

async function putBack(why: string) {
  const before = useStore.getState().settings?.aster?.coreChillBefore;
  stopRoom();
  active = null;
  useFrameLimitLive.setState({ game: null, limit: null, room: "off", history: [] });
  if (!before) return;
  try {
    const status = await invoke<Status>("amd_controls_status");
    const now = chillOf(status);
    if (now) await apply(chillRestore(now, before));
    await patchAster({ coreChillBefore: undefined });
    log(`Chill put back for ${before.game} (${why}): ${before.on ? `on, ${before.min} to ${before.max}` : "off"}`);
  } catch (error) {
    coreLog("warn", "[core:framelimit] Chill couldn't be put back; Core tries again at the next game or start:", error);
  }
}

async function setLimit(game: string, limit: number, room: boolean) {
  const status = await invoke<Status>("amd_controls_status").catch(() => null);
  const now = status && chillOf(status);
  const range = status && rangeOf(status);
  if (!status?.available || !now) {
    useFrameLimitLive.setState({ unavailable: true });
    log(`${game}: AMD's Chill isn't offered on this PC, so the frame limit can't be applied`);
    return;
  }
  const clamped = range ? Math.max(range.min, Math.min(range.max, limit)) : limit;
  const saved = useStore.getState().settings?.aster?.coreChillBefore;
  if (!saved) await patchAster({ coreChillBefore: { ...now, game } });
  await apply(chillPlan(now, clamped));
  active = { game, limit: clamped, room };
  useFrameLimitLive.setState((now) => ({ game, limit: clamped, room: room ? "looking" : "off", unavailable: false,
    history: room ? nextHistory(now.game === game ? now.history : [], clamped) : [] }));
  log(`${game}: frame limit ${clamped} through Chill (lowest and highest the same)${room ? ", leaving room for Lossless Scaling" : ""}`);
  if (room) startRoom();
}

function stopRoom() { window.clearInterval(roomTimer); roomTimer = undefined; gpu = []; }

function startRoom() {
  stopRoom();
  roomTimer = window.setInterval(() => {
    if (!active?.room || busy) return;
    void invoke<{ gpu: number | null }>("system_monitor_sample", { includeProcesses: false }).then(async (sample) => {
      if (!active?.room) return;
      gpu = [...gpu, sample.gpu].slice(-12);
      const step = roomStep(gpu, active.limit);
      if (step.limit !== active.limit) {
        gpu = [];
        busy = true;
        try { await setLimit(active.game, step.limit, true); log(`${active?.game}: the card was full, limit lowered to ${step.limit}`); }
        finally { busy = false; if (again) { again = false; void sync(); } }
      } else if (step.settled) {
        log(`${active.game}: room found at ${active.limit}; Core stops lowering`);
        useFrameLimitLive.setState({ room: "settled" });
        stopRoom();
      }
    }, () => {});
  }, 5000);
}

async function sync(): Promise<void> {
  if (busy) { again = true; return; }
  busy = true;
  try {
    const game = frontGame();
    if (active && active.game !== game) await putBack(game ? "another game came forward" : "the game closed");
    if (!game) {
      if (useStore.getState().settings?.aster?.coreChillBefore) await putBack("nothing in front at start");
      return;
    }
    const want = await wanted(game);
    if (!want) { if (active) await putBack("the limit was taken off"); return; }
    if (active && active.game === game && active.room === want.room && (want.room || active.limit === want.limit)) return;
    await setLimit(game, want.limit, want.room);
  } catch (error) {
    coreLog("warn", "[core:framelimit] the frame limit couldn't be set:", error);
  } finally {
    busy = false;
    if (again) { again = false; void sync(); }
  }
}

/** Started once with Core's page (watchPerfOverlay): follows the game in front and its settings. */
export function watchFrameLimit() {
  if (!isTauri) return;
  let key = "";
  const check = () => {
    const game = frontGame();
    const own = game ? coreGameSettings(game) : null;
    const next = JSON.stringify([game, own?.frameLimit, own?.frameRoom, game && losslessMode(game)]);
    if (next === key) return;
    key = next;
    void sync();
  };
  useStore.subscribe(check);
  check();
}
