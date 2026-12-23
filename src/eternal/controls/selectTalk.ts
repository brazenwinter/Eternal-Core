// Core 2.5.0: Select (View) held alone for 1 s talks to Jarvis on Core's own screens, beside hold Y (his words, 23 Dec:
// "select will be Jarvis button"). input.ts decides the hold (View alone, no other button, the map's 1 s) and asks
// shortcuts.ts, which checks the pad (not on N64, GameCube or Wii pads, where a held − is Home) and calls here. Letting go of
// View asks; another button joining lets go of Jarvis without asking, and its shortcut runs as usual.
//
// The panel part owns startTalking (VoicePanel.tsx); the voice contract (voice25/contract.md) has it take the button to
// watch: startTalking("view"). Until that part is in, startTalking takes a "still held" test instead, so this wrapper hands
// it whichever the running VoicePanel takes. Once the panel part has landed, `talkWithView` can be a plain startTalking("view").
import { corePadState } from "../../input";

let talking = false;
let watch = 0;

const log = (line: string) => { void import("../../api").then(({ api }) => api.log("info", `[core:jarvis] ${line}`)).catch(() => {}); };

/** True while a View hold is talking to Jarvis (until View is let go or another button joins). */
export const selectTalking = () => talking;

async function talkWithView() {
  const panel = await import("./VoicePanel");
  if (!talking) return; // another button joined while the panel loaded
  panel.startTalking("view");
}

/** View has been held alone for 1 s on Core's own screen: Jarvis listens until it's let go. */
export function startSelectTalk() {
  talking = true;
  log("Select held -> talking");
  void talkWithView();
  window.clearInterval(watch);
  watch = window.setInterval(() => {
    if (corePadState("view") === "down") return;
    window.clearInterval(watch);
    talking = false;
  }, 50);
}

/** Another button joined: Jarvis lets go and nothing is asked. The panel part's cancelTalking closes the panel when it has
 *  one; otherwise listening is cancelled (the words are thrown away, so no question goes out). */
export function cancelSelectTalk() {
  if (!talking) return;
  talking = false;
  window.clearInterval(watch);
  void Promise.all([import("./VoicePanel"), import("../search/voice")]).then(([panel, voice]) => {
    if (typeof panel.cancelTalking === "function") panel.cancelTalking();
    else voice.cancelListening();
  });
}
