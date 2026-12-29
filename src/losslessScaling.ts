import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useSyncExternalStore } from "react";
import { isTauri } from "./api";
import type { RadeonScale } from "./components/amdControls";
import { errorText, t } from "./i18n";
import { frameChoice, leaving, type FrameChoice } from "./losslessFrames";
import { toast, useStore } from "./store";

type Profile = {
  title: string; frameGeneration: string; mode: string; olderMode: string; multiplier: number; target: number; flowScale: number;
  performance: boolean; scaling: string; sharpness: number; drawFps: boolean; autoScale: boolean; sync: string;
};
type Status = { installed: boolean; supported: boolean; id: string | null; game: string | null; on: boolean; worked: string | null;
  problem: string | null; profile: Profile };
type Field = Exclude<keyof Profile, "title">;

type Base = { id: string; label: string };
export type LosslessControl = Base & (
  | { kind: "toggle"; checked: boolean; set: (value: boolean) => void }
  | { kind: "choice"; value: string; options: { id: string; label: string }[]; select: (id: string) => void }
  | { kind: "level"; value: number; scale: RadeonScale; set: (value: number) => void; adjust: (direction: -1 | 1) => void });

/** The game being played, whichever it is: what the widget is about. Any other key is a game's id: its page in Properties. */
const PLAYING = "";
// One state for the widget and a game's page: they never show different values.
const states = new Map<string, Status>();
let turn = 0;
const reading = new Map<string, Promise<void>>();
let writing: Promise<void> | undefined;
const waiting = new Map<string, { id: string; field: Field; value: Profile[Field] }>();
const viewers = new Set<() => void>();
// What each game goes back to when its frame generation leaves "off", and the values of its own the widget has stepped away from.
const technologies = new Map<string, string>();
const owned = new Map<string, number | undefined>();
let switching: Promise<void> = Promise.resolve();
const subscribe = (viewer: () => void) => { viewers.add(viewer); return () => { viewers.delete(viewer); }; };
/** Without a game the settings are the ones of every game that has none of its own: they answer to "". */
const profileOf = (id: string) => [...states.values()].find((state) => (state.id ?? "") === id)?.profile;

function publish(key: string, next: Status) {
  states.set(key, next);
  // The same game seen from the other side.
  for (const [other, known] of states) {
    if (other !== key && next.id && known.id === next.id) states.set(other, { ...next, problem: known.problem });
  }
  viewers.forEach((viewer) => viewer());
}

function refresh(key: string): Promise<void> {
  if (!isTauri) return Promise.resolve();
  const under = reading.get(key);
  if (under) return under;
  const read = (async () => {
    for (;;) {
      // What is still being written is not in the file yet.
      while (writing) await writing;
      const asked = turn;
      const next = await invoke<Status>("lossless_scaling_status", { id: key || null }).catch(() => undefined);
      // A change made meanwhile makes this answer old.
      if (next && asked !== turn) continue;
      if (next) publish(key, next);
      return;
    }
  })().finally(() => { reading.delete(key); });
  reading.set(key, read);
  return read;
}

// Aster's own side turned it on or off, or has just taken the game: the game ended, or it could not stay on it.
if (isTauri) void listen<string | null>("aster-lossless-scaling", ({ payload }) => {
  if (payload) toast(errorText(payload), "warn");
  if (states.size) { ++turn; for (const key of [...states.keys()]) void refresh(key); }
}).catch(() => {});

// A game that starts or ends changes whose settings the widget shows, and whether it can be switched on.
if (isTauri) useStore.subscribe((state, before) => {
  if (state.running === before.running || !viewers.size || !states.has(PLAYING)) return;
  const playing = (running: typeof state.running) => running.filter(({ detected }) => detected).map(({ id }) => id).join("\n");
  if (playing(state.running) === playing(before.running)) return;
  ++turn;
  void refresh(PLAYING);
});

async function ask(key: string, command: string, args: Record<string, unknown>) {
  const mine = ++turn;
  try {
    const next = await invoke<Status>(command, args);
    // A value still waiting to be written is not in this answer yet.
    if (mine === turn && !waiting.size) publish(key, next);
  } catch (error) {
    toast(errorText(error), "warn");
    ++turn;
    void refresh(key);
  }
}

const set = (id: string, field: Field, value: Profile[Field]) => setAll(id, { [field]: value });

/** Settings that change together are seen together. */
function setAll(id: string, change: Partial<Profile>) {
  const now = profileOf(id);
  const fields = (Object.keys(change) as Field[]).filter((field) => now && now[field] !== change[field]);
  if (!fields.length) return;
  if (now && change.frameGeneration === "Off") technologies.set(id, now.frameGeneration);
  ++turn;
  for (const [key, state] of states) if ((state.id ?? "") === id) states.set(key, { ...state, profile: { ...state.profile, ...change } });
  viewers.forEach((viewer) => viewer());
  // A slider changes many times a second: only the latest value of each setting is written.
  for (const field of fields) waiting.set(id + "\n" + field, { id, field, value: change[field]! });
  write();
}

function write() {
  if (writing) return;
  writing = (async () => {
    try {
      for (const [key, change] of waiting) {
        waiting.delete(key);
        await ask(change.id, "lossless_scaling_set", change);
      }
    } finally { writing = undefined; }
  })();
}

function useStatus(key: string, active: boolean) {
  const now = useSyncExternalStore(subscribe, () => states.get(key));
  useEffect(() => { if (active) void refresh(key); }, [key, active]);
  return now;
}

const unsupported = () => t("This version of Lossless Scaling is not supported yet.");

/** Whether the person has Lossless Scaling on this PC, and a version Aster can use. */
export function useLosslessScaling(active: boolean) {
  const now = useStatus(PLAYING, active);
  return { installed: !!now?.installed, supported: !!now?.installed && now.supported,
    // Why it let go of the game: the notice came while the game covered Aster.
    note: !now?.installed ? "" : !now.supported ? unsupported() : now.problem ? t(now.problem) : "" };
}

/** The widget's page: the settings of the game being played, or the default ones. Starting with a game is a game's own choice. */
export function useLosslessControls(active: boolean): LosslessControl[] {
  const now = useStatus(PLAYING, active);
  if (!now?.installed || !now.supported) return [];
  return controlsOf(now.id ?? "", now.profile).filter(({ id }) => now.id || id !== "lossless:auto");
}


/** The frames of the widget: always there to be chosen, on only while there is a game. */
export function useLosslessFrames(active: boolean): FrameChoice & { id: string | null; game: string | null; on: boolean; canSwitch: boolean;
  setOn: (on: boolean) => void; move: (to: number) => void } | null {
  const now = useStatus(PLAYING, active);
  if (!now?.installed || !now.supported) return null;
  const id = now.id ?? "";
  const ownKey = id + "\n" + now.profile.mode;
  const choice = frameChoice(now.profile, technologies.get(id), owned.get(ownKey));
  return { ...choice, id: now.id, game: now.game, on: now.on, canSwitch: !!now.id,
    setOn: (on) => {
      const current = states.get(PLAYING);
      if (!id || current?.id !== id) return;
      publish(PLAYING, { ...current, on, worked: null, problem: null });
      // An answer on its way is old already. One at a time: an «off» that overtook the «on» before it would be undone by it.
      ++turn;
      switching = switching.then(() => ask(PLAYING, "lossless_scaling_scale", { on }));
    },
    move: (to) => {
      if (to === choice.at) return;
      owned.set(ownKey, leaving(now.profile, owned.get(ownKey)));
      setAll(id, choice.steps[to]?.change ?? {});
    } };
}

/** A game's page in its Properties, whether it is running or not. */
export function useLosslessGame(id: string, active: boolean): { controls: LosslessControl[]; note: string } {
  const now = useStatus(id, active);
  if (!now?.installed) return { controls: [], note: "" };
  return now.supported ? { controls: controlsOf(id, now.profile), note: "" } : { controls: [], note: unsupported() };
}

function controlsOf(game: string, profile: Profile): LosslessControl[] {
  const toggle = (id: string, label: string, field: "performance" | "drawFps" | "autoScale"): LosslessControl =>
    ({ id: "lossless:" + id, label: t(label), kind: "toggle", checked: profile[field], set: (value) => set(game, field, value) });
  const choice = (id: string, label: string, field: "frameGeneration" | "mode" | "olderMode" | "scaling" | "sync",
    options: [string, string][]): LosslessControl => ({ id: "lossless:" + id, label: t(label), kind: "choice", value: profile[field],
    options: options.map(([id, label]) => ({ id, label })), select: (value) => set(game, field, value) });
  const level = (id: string, label: string, field: "multiplier" | "target" | "flowScale" | "sharpness", min: number, max: number, step: number,
    text: (value: number) => string): LosslessControl => {
    const put = (offset: number) => {
      if (Number.isFinite(offset)) set(game, field, min + Math.max(0, Math.min(max - min, Math.round(offset / step) * step)));
    };
    return { id: "lossless:" + id, label: t(label), kind: "level", value: profile[field] - min, set: put,
      scale: { max: max - min, step, text: (offset) => text(min + offset) },
      adjust: (direction) => put((profileOf(game) ?? profile)[field] - min + direction * step) };
  };

  const frames = profile.frameGeneration;
  const newer = frames === "LSFG3" || frames === "LSFG4";
  return [
    toggle("auto", "Enable Lossless Scaling for this game at launch", "autoScale"),
    choice("frames", "Frame generation", "frameGeneration", [["Off", t("Off")], ["LSFG4", "LSFG 4"], ["LSFG3", "LSFG 3"], ["LSFG2", "LSFG 2"],
      ...(frames === "LSFG1" ? [["LSFG1", "LSFG 1"] as [string, string]] : [])]),
    ...(newer ? [choice("mode", "Frame generation mode", "mode", [["FIXED", t("Fixed")], ["ADAPTIVE", t("Adaptive")]]),
      profile.mode === "ADAPTIVE" ? level("target", "Target frame rate", "target", 30, 360, 5, (value) => value + " FPS")
        : level("multiplier", "Frame multiplier", "multiplier", 2, 20, 1, (value) => value + "X")] : []),
    ...(frames === "LSFG2" ? [choice("older-mode", "Frame multiplier", "olderMode", [["X2", "2X"], ["X3", "3X"], ["X4", "4X"]])] : []),
    ...(frames !== "Off" ? [level("flow", "Flow scale", "flowScale", 25, 100, 5, (value) => value + "%"),
      toggle("performance", "Performance mode", "performance")] : []),
    choice("scaling", "Upscaling", "scaling", [["Off", t("Off")], ["LS1", "LS1"], ["FSR", "AMD FSR"], ["NIS", "NVIDIA Image Scaling"],
      ["SGSR", "Snapdragon GSR"], ["BicubicCAS", "Bicubic CAS"], ["Anime4K", "Anime4K"], ["XBR", "xBR"], ["SharpBilinear", "Sharp Bilinear"],
      ["Integer", "Integer"], ["Nearest", "Nearest Neighbor"]]),
    ...(profile.scaling !== "Off" ? [level("sharpness", "Sharpness", "sharpness", 0, 10, 1, String)] : []),
    toggle("fps", "Show FPS", "drawFps"),
    choice("sync", "Vertical sync", "sync", [["OFF", t("Off")], ["DEFAULT", t("Default")], ["VSYNC1", "1/1"], ["VSYNC2", "1/2"], ["VSYNC3", "1/3"], ["VSYNC4", "1/4"]]),
  ];
}
