// Core 3.0.0, the small emulation fixes: the switches are where the plan says, and Rust gets the values it reads.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("hardcore is off by default and switched per game", () => {
  const settings = source("../settings.ts");
  assert.match(settings, /hardcoreGames: \[\],/);
  assert.match(settings, /consoleIntros: true,/);
  assert.match(settings, /wiiRealRemote: true,/);
  const rust = source("../../../src-tauri/src/eternal/emu_launch.rs");
  // The same keys, read by the launch.
  for (const key of ["hardcoreGames", "consoleIntros", "wiiRealRemote"]) assert.ok(rust.includes(`"${key}"`), key);
  const page = source("../game/GameSettingsPage.tsx");
  assert.match(page, /useHardcoreRows\(live, rom && live\.installed\)/);
  assert.match(page, /\.\.\.hardcore,/);
});

test("the Emulation switches are in Settings", () => {
  const rows = source("../settingsRows.ts");
  assert.match(rows, /if \(category === "emulation"\) out = \[\.\.\.out, \.\.\.\(emuFixRows\(\)/);
  const fixes = source("./emuFixes.tsx");
  assert.match(fixes, /id: "core-emu-intros"/);
  assert.match(fixes, /id: "core-emu-wii-remote"/);
  assert.doesNotMatch(fixes, /\u2014/, "no em dashes in UI text");
});

test("a game's hardcore switch turns on and off without touching the others", async () => {
  // The list helper, copied by shape: on adds once, off removes, others stay.
  const fixes = source("./emuFixes.tsx");
  const body = fixes.match(/export function hardcoreList\([^)]*\): string\[\] \{\n([\s\S]*?)\n\}/)[1];
  const hardcoreList = new Function("list", "id", "on", body.replace(/: string\[\]/g, ""));
  assert.deepEqual(hardcoreList(["a"], "b", true), ["a", "b"]);
  assert.deepEqual(hardcoreList(["a", "b"], "b", true), ["a", "b"]);
  assert.deepEqual(hardcoreList(["a", "b"], "a", false), ["b"]);
});

test("the Wii launch hands the remote over and keeps Dolphin's saved settings as they are", () => {
  const emulators = source("../../../src-tauri/src/emulators.rs");
  assert.match(emulators, /emu_launch::prepare_wii\(&settings, disc\.as_deref\(\), pads\)/);
  assert.match(emulators, /dolphin_pads::prepare_wii\(binary, &path, wii_real\)/);
  const launch = source("../../../src-tauri/src/eternal/emu_launch.rs");
  assert.match(launch, /Wiimote\.Wiimote\{remote\}\.Source=2/);
  assert.match(launch, /Dolphin\.Core\.WiimoteContinuousScanning=True/);
  const remote = source("../../../src-tauri/src/eternal/wiimote.rs");
  assert.match(remote, /pub fn hand_over_to_dolphin\(\)/);
  assert.match(remote, /if handing_over\(\) \{/);
  const pads = source("../../../src-tauri/src/dolphin_pads.rs");
  assert.match(pads, /Triggers\/L-Analog = `Trigger L`/);
  assert.match(pads, /Triggers\/R-Analog = `Trigger R`/);
});
