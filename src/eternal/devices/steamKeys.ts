// Steam's Desktop layout and the Steam Controller (rules in steamKeysRules.ts). Installed once from src/eternal/index.ts
// through one hook in src/input.ts (setCoreSteamKeys). Core 2.4.0: Core reads the controller itself, so the keys Steam types
// for the same press are dropped (`drop`, which input.ts calls before a key acts); the 2.2.0 rule stays as the fallback.
// Core 2.4.x (his 2.4.0 tour, "Core's menus" acted twice per press): the Rust filter (src-tauri/src/eternal/steam_echo.rs)
// drops Steam's keys and clicks before they reach Core; this is the page's check behind it. It holds a key that may be
// Steam's back for a moment when no pad change came first (SteamEcho), knows the Steam Controller from Core's pad list at once
// (no 4 to 8 s gap after a start or a reconnect), follows a held key's repeats, and drops a click that comes with a press.
import { setCoreSteamKeys } from "../../input";
import { api, isTauri } from "../../api";
import type { NativePadState } from "../../padProfiles";
import { identify, isSteamController } from "../pads/identify";
import { checkSteamControllerNow, steamControllerChecked, useSteamControllerPresent } from "../steamController";
import {
  clickFromSteamController, droppedLine, ECHO_WAIT_MS, keyFromSteamController, onlyKeyboardSends, padSignature,
  pointerFromSteamController, sourcesLine, SteamEcho, type SteamKeysState,
} from "./steamKeysRules";

let realKeyboardAt = -Infinity;
let padAt = -Infinity;
/** SDL ids of the Steam Controllers Core's reader has open, from Core's pad list. */
let sdlSteam: number[] = [];
const echo = new SteamEcho();
/** Keys held back by "wait": what acts if no pad change comes. */
const waiting = new Map<string, { act: () => void; action: string }>();

const state = (): SteamKeysState => {
  const { present, steamRunning, sdl } = useSteamControllerPresent.getState();
  const live = sdlSteam.length > 0;
  // Until the first check answers, Steam may be running: a key that may be Steam's waits a moment rather than acting twice.
  return { controller: present || live, steam: steamControllerChecked ? steamRunning : true, sdl: live || sdl, realKeyboardAt, padAt };
};

function log(line: string) {
  if (isTauri) api.log("info", line);
}

function settle() {
  for (const key of echo.expire(performance.now())) {
    const held = waiting.get(key);
    waiting.delete(key);
    held?.act();
  }
  if (echo.pending.size) window.setTimeout(settle, 8);
}

function padChanged(now: number) {
  padAt = now;
  for (const { key, waited } of echo.padChanged(now)) {
    const held = waiting.get(key);
    waiting.delete(key);
    log(droppedLine(held?.action ?? "a key", key, `it came first, Core read the pad ${waited} ms later`));
  }
  realKeyboardAt = echo.realKeyboardAt(realKeyboardAt, now);
}

type Sample = { id: number; buttons: number; axes: readonly number[] };

/** Core 2.4.x: a mouse click from Steam's layout (a trigger, a trackpad click) that comes right after the press Core read is
 *  dropped with the rest of its clicks. Left, middle and right only: the side buttons are Back and Forward (input.ts). */
function watchClicks() {
  const swallowing = new Map<number, number>();
  const names = ["left", "middle", "right"];
  const onPointer = (event: MouseEvent) => {
    if (!event.isTrusted || event.button > 2) return;
    if ("pointerType" in event && (event as PointerEvent).pointerType && (event as PointerEvent).pointerType !== "mouse") return;
    const now = performance.now();
    if (event.type === "pointerdown" && clickFromSteamController(state(), now)) {
      swallowing.set(event.button, now);
      log(`[core:pads] dropped Steam's copy of a ${names[event.button]} click (the page's check: Core read the pad ${Math.round(now - padAt)} ms before it)`);
    }
    const since = swallowing.get(event.button);
    if (since === undefined) return;
    if (now - since > 1500) { swallowing.delete(event.button); return; }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === "click" || event.type === "auxclick" || event.type === "contextmenu") swallowing.delete(event.button);
  };
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "auxclick", "contextmenu"] as const) {
    window.addEventListener(type, onPointer, { capture: true, passive: false });
  }
}

export function watchSteamKeys() {
  const hooks = {
    seen(event: KeyboardEvent) {
      if (onlyKeyboardSends(event.key) && !event.repeat && event.isTrusted) realKeyboardAt = echo.seenLetter(state(), performance.now());
    },
    key(event: KeyboardEvent, typing: boolean) { return keyFromSteamController(state(), event.key, performance.now(), typing); },
    pointer() { return pointerFromSteamController(state(), performance.now()); },
    /** Core 2.4.x: "drop" for Steam's copy of a press Core's reader took, "wait" while it may still be, else "act". */
    drop(event: KeyboardEvent, typing: boolean, action: string, act: () => void): "act" | "drop" | "wait" {
      const answer = echo.key(state(), event.key, performance.now(), { repeat: event.repeat, typing, trusted: event.isTrusted });
      if (answer.verdict === "drop") {
        if (!event.repeat) log(droppedLine(action, event.key, answer.why ?? ""));
        return "drop";
      }
      if (answer.verdict === "wait") {
        waiting.set(event.key, { act, action });
        window.setTimeout(settle, ECHO_WAIT_MS + 4);
        return "wait";
      }
      return "act";
    },
    keyUp(event: KeyboardEvent) { echo.keyUp(event.key); },
  };
  setCoreSteamKeys(hooks);
  if (!isTauri) return;
  watchClicks();
  void import("@tauri-apps/api/event").then(async ({ listen }) => {
    // Which pads are Steam Controllers, straight from Core's pad list.
    const known = (pads: NativePadState["pads"]) => {
      const before = sdlSteam.length;
      sdlSteam = pads.filter((pad) => !pad.virtual && isSteamController(identify(pad.vendorId, pad.productId, pad.name).kind)).map((pad) => pad.id);
      if (sdlSteam.length && !before) {
        checkSteamControllerNow();
        const web = [...(navigator.getGamepads?.() ?? [])].filter((pad): pad is Gamepad => !!pad?.connected).map((pad) => pad.id);
        log(sourcesLine(sdlSteam, web));
      }
    };
    await listen<NativePadState>("aster-pad-state", ({ payload }) => known(payload.pads ?? []), { target: "main" });
    void import("@tauri-apps/api/core").then(({ invoke }) => invoke<NativePadState>("guide_pad_state")).then((initial) => known(initial.pads ?? [])).catch(() => {});
    // Every change of a Steam Controller Core reads (a button, a stick or trigger step): the moment Steam's copy of it arrives.
    let signatures = new Map<number, string>();
    await listen<Sample[]>("aster-navigation-pads", ({ payload }) => {
      const now = performance.now();
      const all = !sdlSteam.length && !!useSteamControllerPresent.getState().sdl; // ids not known yet: every pad counts
      const next = new Map<number, string>();
      let changed = false;
      for (const pad of payload) {
        if (!all && !sdlSteam.includes(pad.id)) continue;
        const signature = padSignature(pad.buttons, pad.axes);
        if (signatures.has(pad.id) && signatures.get(pad.id) !== signature) changed = true;
        next.set(pad.id, signature);
      }
      signatures = next;
      if (changed) padChanged(now);
    });
  }).catch(() => {});
}
