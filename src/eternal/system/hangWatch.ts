// Core 4.0.0 (his 3.5.0 tour, item 27: Core stopped answering three times, 5 to 7 s each). The page's half of the hang watch: a
// timer that should tick every quarter second notices when the page's script stood still for over 2 s and, once it runs again,
// tells Core's backend which view it was on (src-tauri/src/eternal/hang_watch.rs keeps the record for the tour report). The main
// thread's holds are recorded on the Rust side. Only the view's name is sent, never anything on it.
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../../api";
import { useStore } from "../../store";
import { pageStall } from "./hangRules";

let started = false;
export function watchPageHangs() {
  if (started || !isTauri) return;
  started = true;
  let last = performance.now();
  window.setInterval(() => {
    const now = performance.now();
    const stall = pageStall(now - last, document.hidden);
    last = now;
    if (stall) void invoke("core_hang_note", { ms: stall, view: String(useStore.getState().view ?? "") }).catch(() => undefined);
  }, 250);
}
