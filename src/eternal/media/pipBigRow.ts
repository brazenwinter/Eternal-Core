// Core 2.3.0 (T22PiP, signed off 22 Dec): the big view's one row of controls, reachable on the controller. Pure rules, kept
// apart so node tests load them as they are (pipBigRow.test.mjs); pipPlayer.ts keeps the focus and sends it to the window
// (PipWindow.tsx draws it). Plain TypeScript with only erasable types and no imports.

/** The row, left to right: 10 s back, Pause, 10 s on, Subtitles, Audio, Next, Corner, Full screen, Close. */
export const BIG_ROW = ["back", "play", "forward", "subtitles", "audio", "next", "corner", "screen", "full", "close"] as const;
export type BigButton = (typeof BIG_ROW)[number];

/** The controls fade after this long without a press, leaving only the picture. */
export const BIG_IDLE_MS = 10_000;

/** What the row can do now: subtitles and audio only when the video has them to switch, Next only with a next episode,
 *  Full screen only when a full-screen player is behind it. */
export type BigRowState = { subtitles?: string | null; audio?: string; hasNext?: boolean; canFull?: boolean; audioTracks?: number;
  /** 3.4.0 (his 26 Dec words: "in PIP options second screen should be a choice"): the monitor is on, so "Second screen" (or
   *  "Move to the TV" while it's there) can be pressed. */ monitor?: boolean };

export function bigRowEnabled(button: BigButton, state: BigRowState): boolean {
  switch (button) {
    case "subtitles": return state.subtitles !== undefined;
    case "audio": return state.audio !== undefined && (state.audioTracks ?? 2) > 1;
    case "next": return !!state.hasNext;
    case "full": return state.canFull !== false;
    case "screen": return !!state.monitor;
    default: return true;
  }
}

/** Left or right from `from` to the next button that can be pressed; stays put at either end (the row doesn't wrap). */
export function stepBigFocus(from: BigButton, direction: -1 | 1, state: BigRowState): BigButton {
  let at = BIG_ROW.indexOf(from);
  if (at < 0) return "play";
  for (let i = at + direction; i >= 0 && i < BIG_ROW.length; i += direction) {
    if (bigRowEnabled(BIG_ROW[i], state)) return BIG_ROW[i];
  }
  return BIG_ROW[at];
}

/** The focus once the row changes (a track list arrives, the next episode goes): a button that can't be pressed hands
 *  the focus to Pause. */
export function settleBigFocus(focus: BigButton, state: BigRowState): BigButton {
  return bigRowEnabled(focus, state) ? focus : "play";
}

/** The controls may fade: never while paused, while the Next card counts down, or while a hold's ring fills. */
export function bigMayFade(state: { playing: boolean; nextShowing: boolean; holding: boolean }): boolean {
  return state.playing && !state.nextShowing && !state.holding;
}

/** A press while the controls have faded only brings them back, except holding B to close (that one is explicit). */
export function pressActsWhileFaded(button: string): boolean {
  return button === "hold-b" || button === "b-down" || button === "b-cancel";
}

/** Core 3.0.0 (2.5.0 tour P1, PIP left blank): the names of the four buttons the big view's hint line speaks of, as the
 *  controller in his hands prints them (Core's main window sends them: ✕ ○ L1 R1 on a DualSense, A B LB RB on an Xbox pad). */
export type BigPadLabels = { a: string; b: string; lb: string; rb: string };
export const XBOX_BIG_LABELS: BigPadLabels = { a: "A", b: "B", lb: "LB", rb: "RB" };

/** The hint line over the big view, built from the pad's own button names instead of a fixed Xbox line. `say` translates
 *  one phrase (with {button} filled in where it has one). */
export function bigHintLine(labels: BigPadLabels, say: (phrase: string, vars?: Record<string, string>) => string = (phrase, vars) =>
  phrase.replace(/\{(\w+)\}/g, (_, key: string) => vars?.[key] ?? "")): string {
  return [
    `◀ ▶ ${say("choose")}`,
    say("{button} press", { button: labels.a }),
    say("{buttons} 10 s", { buttons: `${labels.lb} ${labels.rb}` }),
    `▲ ▼ ${say("volume")}`,
    say("{button} to its corner", { button: labels.b }),
    say("hold {button} close", { button: labels.b }),
  ].join(" · ");
}
