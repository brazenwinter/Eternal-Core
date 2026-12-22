// Core 2.3.0 (T22PiP, signed off 22 Dec): the big view's one row of controls, reachable on the controller. Pure rules, kept
// apart so node tests load them as they are (pipBigRow.test.mjs); pipPlayer.ts keeps the focus and sends it to the window
// (PipWindow.tsx draws it). Plain TypeScript with only erasable types and no imports.

/** The row, left to right: 10 s back, Pause, 10 s on, Subtitles, Audio, Next, Corner, Full screen, Close. */
export const BIG_ROW = ["back", "play", "forward", "subtitles", "audio", "next", "corner", "full", "close"] as const;
export type BigButton = (typeof BIG_ROW)[number];

/** The controls fade after this long without a press, leaving only the picture. */
export const BIG_IDLE_MS = 10_000;

/** What the row can do now: subtitles and audio only when the video has them to switch, Next only with a next episode,
 *  Full screen only when a full-screen player is behind it. */
export type BigRowState = { subtitles?: string | null; audio?: string; hasNext?: boolean; canFull?: boolean; audioTracks?: number };

export function bigRowEnabled(button: BigButton, state: BigRowState): boolean {
  switch (button) {
    case "subtitles": return state.subtitles !== undefined;
    case "audio": return state.audio !== undefined && (state.audioTracks ?? 2) > 1;
    case "next": return !!state.hasNext;
    case "full": return state.canFull !== false;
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
