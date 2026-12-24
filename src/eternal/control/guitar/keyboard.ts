// Core 3.1.0 (Mark III plan, his guitar: "On 9 the guitar types keys like a keyboard, so Core would tell you to turn it back"):
// Rust notices a CRKD guitar typing keys (eternal/guitar.rs, `core-guitar-keyboard`) and Core says, once each time it starts,
// to turn the dial back to 1. The line changes each time, so it never reads the same twice in a row.
import { listen } from "@tauri-apps/api/event";
import { api, isTauri } from "../../../api";
import { t } from "../../../i18n";
import { notify } from "../../../notifications";
import { KEYBOARD_LINES, keyboardLine } from "./guitarModel";

let started = false;
let said = -1;

export function watchGuitarKeyboard() {
  if (started || !isTauri) return;
  started = true;
  void listen<boolean>("core-guitar-keyboard", (event) => {
    if (!event.payload) return;
    said = keyboardLine(said);
    notify(t(KEYBOARD_LINES[said]), "info", "system", false, { duration: 8000 });
    void api.log("info", "[core:guitar] told him to turn the dial back to 1");
  }).catch(() => {});
}
