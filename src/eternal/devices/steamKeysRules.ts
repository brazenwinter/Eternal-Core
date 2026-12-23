// Steam Controller and Steam's Desktop layout. No imports, so node's test runner loads it as it stands.
//
// Core 2.2.0 worked round a Steam Controller that Core couldn't read: outside a Steam game Steam's Desktop layout types keys
// and moves the mouse for it, so those keys counted as the controller. Core 2.4.0 reads the controller itself (SDL 3.4), so
// the same press arrives twice: once from Core's own reader and once as a key Steam types. The 2.2.0 rule is kept only as
// the fallback for a Steam Controller Core's reader doesn't have (`keyFromSteamController`).
//
// Core 2.4.x (his 2.4.0 tour: "Core's menus" still acted twice per press): 2.4.0 dropped Steam's key only when it came
// within 160 ms AFTER a pad change the page had already seen. Steam's key usually reaches the page FIRST (SDL is polled every
// 8 ms and its sample comes through an event and the next frame), so the key acted and the pad press followed. It also
// stopped dropping for 90 s after any letter or digit (a Desktop layout that sends letters turned it off for good), and let
// a held key's repeats through. The main fix is in Rust (src-tauri/src/eternal/steam_echo.rs): Windows marks Steam's keys
// and clicks as sent by a program, so they are dropped before they reach Core at all. This is the page's own check behind it,
// for whatever still gets through, and it no longer depends on which comes first (`SteamEcho`).

/** The keys Steam's Desktop layout sends from the controller's buttons, pads and sticks (Valve's default layout and
 *  the usual edits of it): navigation and editing keys, never letters or digits. Used by the 2.2.0 fallback only. */
export const STEAM_DESKTOP_KEYS: ReadonlySet<string> = new Set([
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "Escape", " ", "Tab", "Backspace", "Delete",
  "PageUp", "PageDown", "Home", "End", "Shift", "Control", "Alt", "Meta", "ContextMenu",
  "AudioVolumeUp", "AudioVolumeDown", "AudioVolumeMute", "MediaPlayPause", "MediaTrackNext", "MediaTrackPrevious",
  "BrowserBack", "BrowserForward",
]);

/** How long one real keystroke keeps every key reading as the keyboard (the 2.2.0 fallback's prompts only). */
export const REAL_KEYBOARD_MS = 90_000;
/** How soon after the controller itself changed a key from Steam's layout counts as the same press. */
export const PAD_ECHO_MS = 160;
/** Core 2.4.x: a key that may be Steam's and came before any pad change waits this long for one, then acts. */
export const ECHO_WAIT_MS = 60;

export type SteamKeysState = {
  /** A Steam Controller is connected (by Valve's ids). */
  controller: boolean;
  /** Steam runs, so its Desktop layout is what the controller sends. */
  steam: boolean;
  /** Core 2.4.0: Core's own reader (SDL) has the Steam Controller open. */
  sdl?: boolean;
  /** When a key only a keyboard sends was last pressed (performance.now()), or -Infinity. */
  realKeyboardAt: number;
  /** Core 2.4.0: when a Steam Controller Core reads last changed (a button, or a stick or trigger step), or -Infinity. */
  padAt?: number;
};

/** A key that a real keyboard, not Steam's layout, sent: one printable character other than a space. */
export function onlyKeyboardSends(key: string): boolean {
  return [...key].length === 1 && key !== " ";
}

/** Core 2.4.x: a key or click now could be Steam's copy of a press Core's own reader takes (any key Core acts on: a
 *  Desktop layout may send letters too). Never while typing in a text field, and never for Core's own replayed keys. */
export function steamCopyPossible(state: SteamKeysState, typing = false, trusted = true): boolean {
  return !!state.sdl && state.steam && !typing && trusted;
}

/** Core 2.4.x: a mouse click right after the controller changed is Steam's (a trigger or a trackpad click in its layout). */
export function clickFromSteamController(state: SteamKeysState, now: number): boolean {
  return steamCopyPossible(state) && now - (state.padAt ?? -Infinity) <= PAD_ECHO_MS;
}

export type EchoVerdict = { verdict: "act" | "drop" | "wait"; why?: string };

/** Core 2.4.x: which keys are Steam's copies, whichever arrives first. A key that may be Steam's and comes with no pad change
 *  just before it waits up to ECHO_WAIT_MS: a pad change in that time drops it, none lets it act. A held key's repeats follow
 *  what happened to its press. Time is passed in (performance.now()), so the tests drive it. */
export class SteamEcho {
  pending = new Map<string, number>();
  fate = new Map<string, "dropped" | "acted">();
  letter: { at: number; before: number } | undefined;

  /** A key Core would act on, as it arrives. */
  key(state: SteamKeysState, key: string, now: number, opts: { repeat?: boolean; typing?: boolean; trusted?: boolean } = {}): EchoVerdict {
    if (opts.trusted === false) return { verdict: "act" };
    if (opts.repeat) {
      if (this.pending.has(key)) return { verdict: "drop", why: "held key, its press is still being checked" };
      return this.fate.get(key) === "dropped" ? { verdict: "drop", why: "held key" } : { verdict: "act" };
    }
    this.fate.delete(key);
    if (!steamCopyPossible(state, opts.typing)) { this.fate.set(key, "acted"); return { verdict: "act" }; }
    const since = now - (state.padAt ?? -Infinity);
    if (since <= PAD_ECHO_MS) {
      this.fate.set(key, "dropped");
      return { verdict: "drop", why: `Core read the pad ${Math.round(since)} ms before it` };
    }
    this.pending.set(key, now);
    return { verdict: "wait" };
  }

  /** The Steam Controller changed now: every key still waiting is its copy. Answers them, with how long each waited. */
  padChanged(now: number): { key: string; waited: number }[] {
    const dropped: { key: string; waited: number }[] = [];
    for (const [key, at] of this.pending) {
      if (now - at > ECHO_WAIT_MS) continue;
      this.pending.delete(key);
      this.fate.set(key, "dropped");
      dropped.push({ key, waited: Math.round(now - at) });
    }
    return dropped;
  }

  /** Keys that waited long enough with no pad change: they act now. */
  expire(now: number): string[] {
    const act: string[] = [];
    for (const [key, at] of this.pending) {
      if (now - at < ECHO_WAIT_MS) continue;
      this.pending.delete(key);
      this.fate.set(key, "acted");
      act.push(key);
    }
    return act;
  }

  /** The key was let go: its next press is judged afresh. */
  keyUp(key: string) { if (!this.pending.has(key)) this.fate.delete(key); }

  /** A letter or digit arrived: answers the new realKeyboardAt (the 2.2.0 fallback's prompts). A letter that comes with a
   *  controller change is Steam's, not a keyboard: one right after it doesn't count, one right before is taken back by
   *  `realKeyboardAt` when the change arrives. */
  seenLetter(state: SteamKeysState, now: number): number {
    if (state.sdl && now - (state.padAt ?? -Infinity) <= PAD_ECHO_MS) return state.realKeyboardAt;
    this.letter = state.sdl ? { at: now, before: state.realKeyboardAt } : undefined;
    return now;
  }

  /** After a pad change: the realKeyboardAt to keep. */
  realKeyboardAt(current: number, now: number): number {
    const letter = this.letter;
    this.letter = undefined;
    if (!letter || now - letter.at > ECHO_WAIT_MS) return current;
    return letter.before;
  }
}

/** The 2.2.0 fallback: with Core's reader lacking the controller, Steam's layout keys count as the controller. */
export function keyFromSteamController(state: SteamKeysState, key: string, now: number, typing = false): boolean {
  if (state.sdl || !state.controller || !state.steam || typing) return false;
  if (!STEAM_DESKTOP_KEYS.has(key)) return false;
  return now - state.realKeyboardAt >= REAL_KEYBOARD_MS;
}

/** The pointer moving now is the controller's trackpad, not a mouse (same rule: no real keyboard lately). */
export function pointerFromSteamController(state: SteamKeysState, now: number): boolean {
  return state.controller && state.steam && now - state.realKeyboardAt >= REAL_KEYBOARD_MS;
}

/** Core 2.4.x: one Steam Controller's state as a press is (every button, each stick and trigger in a few steps), so a
 *  resting stick's noise is no pad change. The same steps as the Rust side (steam_echo.rs `signature`). */
export function padSignature(buttons: number, axes: readonly number[]): string {
  const step = (magnitude: number) => magnitude < 6500 ? 0 : 1 + Math.min(4, Math.floor((magnitude - 6500) / 5000));
  const level = (value: number, index: number) => {
    const size = step(Math.abs(value));
    return size > 0 && value < 0 && index < 4 ? -size : size; // a side only once it's a step
  };
  return `${buttons >>> 0}:${axes.slice(0, 6).map(level).join(",")}`;
}

/** Core 2.4.x: the page's line, once, when Core's reader first has a Steam Controller: where the menus take it from.
 *  Web gamepads are named by the ids the WebView gives them (a controller's name, nothing else). */
export function sourcesLine(sdlIds: readonly number[], webPads: readonly string[]): string {
  const web = webPads.length ? `seen (${webPads.join("; ")}) but unused while SDL reads pads` : "none";
  return `[core:pads] Steam Controller in Core's menus: read from SDL pad ${sdlIds.join(", ")}; web gamepads ${web}; `
    + "Steam's keys and clicks: Rust filter first, the page's check behind it";
}

/** Core 2.4.x: the page's line for a key it dropped. Letters and digits are named only as such. */
export function droppedLine(action: string, key: string, why: string): string {
  const name = onlyKeyboardSends(key) ? "a letter or digit key" : key === " " ? "Space" : key;
  return `[core:pads] dropped Steam's copy of ${action} (${name}; the page's check: ${why})`;
}
