// Core Control in the main window (2.0.0): the route "control" opens its page, and "Show my controllers to every
// program" reaches Rust as soon as Core's settings have loaded and whenever it changes. 2.1.0: your profiles move you
// around Core's menus too, in every window (uiRemap.ts). 3.0.0: the Wii Remote's small buzz in the menus follows its switch,
// and his controller pictures are read once (photos/photos.ts).
import { isTauri } from "../../api";
import { useStore } from "../../store";
import { core } from "../coreApi";
import { setLearnedPads } from "../pads/identify";
import { controlShowAll } from "./api";
import { watchControlRoute } from "./open";
import { watchMenuProfiles } from "./uiRemap";
import { watchJarvisOverGame } from "./gyro/jarvisHud"; // Core 3.0.0: Jarvis over a game (board M3Jarvis)
import { watchGuitarKeyboard } from "./guitar/keyboard"; // Core 3.1.0: the guitar's dial on 9

export function watchCoreControl() {
  watchControlRoute();
  if (!isTauri) return;
  watchMenuProfiles();
  watchJarvisOverGame();
  watchGuitarKeyboard();
  let sent: boolean | null = null;
  let buzz: boolean | null = null;
  const sync = () => {
    const settings = useStore.getState().settings;
    if (!settings) return; // never before settings load
    setLearnedPads(settings.aster?.eternal?.padIdentities); // 3.0.0: "Which controller is this?" answers
    const wantBuzz = settings.aster?.eternal?.wiimoteBuzz ?? true;
    if (wantBuzz !== buzz) { buzz = wantBuzz; void core("wiimote_buzz_set", { on: wantBuzz }).catch(() => { buzz = null; }); }
    const on = settings.aster?.eternal?.controlShowAll ?? false;
    if (on === sent) return;
    sent = on;
    void controlShowAll(on).catch(() => { sent = null; });
  };
  sync();
  useStore.subscribe(sync);
}
