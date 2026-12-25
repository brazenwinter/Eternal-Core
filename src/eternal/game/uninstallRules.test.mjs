// Core 3.1.0 (L2): Core's own confirm before a Steam uninstall, and what it says on the way.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { uninstallStepLine } from "./uninstallRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("nothing says uninstalled before Steam's record is gone", () => {
  for (const step of ["asked", "slow", "steam-dialog", "failed", "other"]) {
    const line = uninstallStepLine(step, "Bloons");
    assert.ok(!line || !/uninstalled/i.test(line.text), step);
  }
  assert.equal(uninstallStepLine("failed", "x").tone, "warn");
});

test("a Steam game's Uninstall opens Core's confirm (hold A 1 s), never Steam's pop-up first", () => {
  const options = read("./options.tsx");
  assert.match(options, /game\.source === "steam"\) \{[^}]*askUninstall\(game\)/s);
  const ask = read("./uninstallAsk.tsx");
  assert.match(ask, /ms: CONFIRM_MS/);
  assert.match(ask, /onTap: \(\) => \{\}/, "a tap does nothing; only the full hold uninstalls");
});

test("Steam's own window comes up only from a press that says so", () => {
  assert.equal(uninstallStepLine("steam-dialog", "x"), null, "no notice after the fact: the page asks first");
  const ask = read("./uninstallAsk.tsx");
  assert.match(ask, /payload\.step === "steam-dialog" && about\) \{ askForSteam\(about\)/);
  assert.match(ask, /if \(steam\) await core\("steam_uninstall_window"/);
  assert.match(ask, /Hold A to open Steam's window/);
  const rust = read("../../../src-tauri/src/eternal/steam_uninstall.rs");
  assert.match(rust, /follow\(app, game, false\)\.await/, "the background's own fallback never opens it");
  assert.match(read("../../../src-tauri/src/uninstall.rs"), /Unsupported \| UninstallRequest::Prompted if !window => return Err/);
  for (const list of ["mod.rs", "build_support.rs"]) assert.match(read(`../../../src-tauri/src/eternal/${list}`), /steam_uninstall_window/);
});
