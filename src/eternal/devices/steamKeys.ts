// Core 2.2.0: Steam's Desktop layout counts as the Steam Controller (rules in steamKeysRules.ts). Installed once from
// src/eternal/index.ts through one hook in src/input.ts (setCoreSteamKeys).
import { setCoreSteamKeys } from "../../input";
import { useSteamControllerPresent } from "../steamController";
import { keyFromSteamController, onlyKeyboardSends, pointerFromSteamController, type SteamKeysState } from "./steamKeysRules";

let realKeyboardAt = -Infinity;
const state = (): SteamKeysState => {
  const { present, steamRunning } = useSteamControllerPresent.getState();
  return { controller: present, steam: steamRunning, realKeyboardAt };
};

export function watchSteamKeys() {
  setCoreSteamKeys({
    seen(event) { if (onlyKeyboardSends(event.key) && !event.repeat) realKeyboardAt = performance.now(); },
    key(event, typing) { return keyFromSteamController(state(), event.key, performance.now(), typing); },
    pointer() { return pointerFromSteamController(state(), performance.now()); },
  });
}
