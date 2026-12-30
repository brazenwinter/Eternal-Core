// Core 4.0.0 (his 3.5.0 tour, item 1: "buttons don't work on second screen"): every window may do what its own code asks of
// Tauri. The monitor's dock sent its presses with emitTo, which its capability file never allowed, so nothing there could
// be selected from 3.4.0 on. windowPermissions.mjs reads the real code (Rust for the windows, main.tsx and overlays.tsx
// for their components, then each component and what it uses); a new button whose permission is forgotten fails here.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { allows, check, granted, needsOf, overlayEntries, pageWindows } from "./windowPermissions.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
let report;
/** The whole reading once (the main window alone is over a thousand modules). */
const checked = () => report ??= check(root);

/** Calls the reading finds but that never run in that window, each with why. Add one only when there is no other way. */
const NEVER_RUN = {
  // The Speak key is hidden on the keyboard window (`external`: SpeakKey.tsx `shown`), so its voice commands are never sent there.
  "external-keyboard|src/eternal/search/voice.ts|eternal:*": "the Speak key is hidden in the external keyboard (SpeakKey.tsx `!external`)",
  "external-keyboard|src/eternal/coreApi.ts|eternal:*": "only reached through the Speak key above",
  // useStore is Aster's whole store; the keyboard only reads its state, never runs its launch actions.
  "external-keyboard|src/eternal/devices/steamHandoff.ts|eternal:allow-steam-downloads-open": "a store action (launching a Steam game) the keyboard never runs",
};

test("every window on Core's page is found, with the code it runs", () => {
  const windows = pageWindows(root);
  const labels = windows.map((window) => window.label);
  for (const label of ["main", "core-dock", "core-pip", "core-capture", "core-perf-overlay", "notice-overlay", "external-keyboard", "app-hints"]) {
    assert.ok(labels.includes(label), `${label} is built somewhere in src-tauri/src`);
  }
  for (const window of windows) assert.ok(overlayEntries(root, window.overlay).length > 0, `${window.label} (overlay ${window.overlay}) has a component`);
  assert.match(String(overlayEntries(root, "core-dock")[0]), /screens[\\/]dock[\\/]Dock\.tsx$/);
});

test("the dock may send the main window what its controller asks for (3.5.0 tour, item 1)", () => {
  const dock = checked().find((window) => window.label === "core-dock");
  assert.ok(dock.needs.some((need) => need.permission === "core:event:allow-emit-to"), "Dock.tsx sends core-dock-action with emitTo");
  assert.deepEqual(dock.missing, []);
});

test("every window may do what its own code asks of Tauri", () => {
  const missing = checked().flatMap((window) => window.missing.map((need) => ({ key: `${window.label}|${need.where}|${need.permission}`, need })))
    .filter(({ key }) => !(key in NEVER_RUN));
  assert.deepEqual(missing.map(({ key, need }) => `${key} (${need.why})`), [],
    "add the permission to the window's file in src-tauri/capabilities (the smallest one that covers it)");
});

test("no exception is kept for a call that is gone or now allowed", () => {
  const found = new Set(checked().flatMap((window) => window.missing.map((need) => `${window.label}|${need.where}|${need.permission}`)));
  assert.deepEqual(Object.keys(NEVER_RUN).filter((key) => !found.has(key)), []);
});

test("the reading itself: a forgotten emitTo is found, and a grant covers it", () => {
  const code = `import { listen } from "@tauri-apps/api/event";
    const ask = () => void import("@tauri-apps/api/event").then(({ emitTo }) => emitTo("main", "x", {}));
    listen("y", () => ask());`;
  const needs = needsOf(code, "test.tsx", new Set()).map((need) => need.permission);
  assert.deepEqual([...new Set(needs)].sort(), ["core:event:allow-emit-to", "core:event:allow-listen", "core:event:allow-unlisten"]);
  const old = granted(["core:event:allow-listen", "core:event:allow-unlisten"]);
  assert.equal(allows(old, "core:event:allow-emit-to"), false, "3.5.0's dock file");
  assert.equal(allows(granted(["core:event:default"]), "core:event:allow-emit-to"), true);
  assert.equal(allows(granted(["core:default"]), "core:window:allow-is-visible"), true);
  assert.equal(allows(granted(["core:default"]), "core:window:allow-set-focus"), false);
  assert.equal(allows(granted(["eternal:default"]), "eternal:*"), true);
  const windowCode = `import { getCurrentWindow } from "@tauri-apps/api/window"; const w = getCurrentWindow(); w.setFocus(); getCurrentWindow().isVisible();`;
  assert.deepEqual(needsOf(windowCode, "w.ts", new Set()).map((need) => need.permission).sort(), ["core:window:allow-is-visible", "core:window:allow-set-focus"]);
  const plugin = `const { relaunch } = await import("@tauri-apps/plugin-process"); await relaunch();`;
  assert.deepEqual(needsOf(plugin, "p.ts", new Set(["process"])).map((need) => need.permission), ["process:allow-restart"]);
  assert.deepEqual(needsOf(plugin, "p.ts", new Set()).map((need) => need.permission), [], "a plugin this build doesn't register");
});
