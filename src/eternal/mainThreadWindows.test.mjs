// Core 3.4.0 (tour 3): a page command that makes, moves, resizes, shows, hides, fronts or closes a window never runs on
// Core's main thread. A plain (sync) #[tauri::command] runs there, and a window step inside it waits on window
// messages that the main thread itself has to deliver: the 3.3.0 freezes (the big view, 12:22 AM) came from that.
// This test reads every Rust command and refuses a new sync one that touches a window. The list below holds the
// commands that already did when 3.4.0 was built and were left as they were (each one checked; most only start a
// thread). Take a name off the list when its command turns async; never add one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("../../src-tauri/src/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const WINDOW = /\b(get_webview_window|get_window|WebviewWindowBuilder|WebviewBuilder|set_position|set_size|set_focus|set_always_on_top|SetWindowPos|ShowWindow|SetForegroundWindow|MoveWindow|DestroyWindow|run_on_main_thread|focus_window_firmly|to_front|bring_forward)\b|\.(show|hide|close|destroy|minimize|maximize|unminimize)\(\)|\b(store_window::close|power_guard::allow|platform::show|platform::hide|pip::[a-z_]+|pip_youtube::[a-z_]+)\(/;
const KNOWN = new Set([
  // Checked for 3.4.0 and left: its window work runs in a task it spawns, never on the main thread itself.
  "notice_overlay_call",
]);

function files(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) { if (name !== "vendor" && name !== "target") out.push(...files(path)); }
    else if (name.endsWith(".rs")) out.push(path);
  }
  return out;
}

/** Each sync command: its name and its body (to the first line that closes it at the left edge). */
export function syncCommands(text) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const found = [];
  for (let at = 0; at < lines.length; at += 1) {
    const mark = lines[at].trim();
    if (!/^#\[tauri::command(\([^)]*\))?\]/.test(mark) || /async/.test(mark)) continue;
    let head = at + 1;
    while (head < lines.length && (lines[head].trim().startsWith("#[") || lines[head].trim().startsWith("///"))) head += 1;
    const sig = lines[head] ?? "";
    if (/\basync\s+fn\b/.test(sig)) continue;
    const name = sig.match(/fn\s+([a-z0-9_]+)/)?.[1];
    if (!name) continue;
    const indent = sig.match(/^\s*/)[0];
    let end = head;
    if (!/\}\s*$/.test(sig)) { end = head + 1; while (end < lines.length && lines[end] !== `${indent}}`) end += 1; }
    found.push({ name, body: lines.slice(head, end + 1).join("\n") });
  }
  return found;
}

test("3.4.0 (tour 3): no new sync command touches a window", () => {
  const touching = [];
  for (const file of files(ROOT)) for (const { name, body } of syncCommands(readFileSync(file, "utf8"))) {
    if (WINDOW.test(body)) touching.push(name);
  }
  const fresh = touching.filter((name) => !KNOWN.has(name));
  assert.deepEqual(fresh, [], `sync commands that touch a window (make them async, with the window step off the main thread): ${fresh.join(", ")}`);
});

test("3.4.0 (tour 3): the reader finds sync commands and skips async ones", () => {
  const text = "#[tauri::command]\nfn a(app: AppHandle) {\n    app.get_webview_window(\"x\");\n}\n#[tauri::command]\nasync fn b() {}\n#[tauri::command(async)]\nfn c() {}\n#[tauri::command]\r\npub fn d() { w.show(); }\n";
  const found = syncCommands(text);
  assert.deepEqual(found.map((one) => one.name), ["a", "d"]);
  assert.ok(WINDOW.test(found[0].body) && WINDOW.test(found[1].body));
});
