// Run with: node --test src/eternal/emulation/bestSettings.test.mjs
// Core 3.4.0 ("Best emulator settings for each game, picked during Warp"): the wiring. The rules themselves are Rust tests
// in src-tauri/src/eternal/best_settings.rs and picture.rs (run by CI's cargo test).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the pick rides on the picture plan: his choice, then what was learnt, then the console's scale", () => {
  const picture = read("../../../src-tauri/src/eternal/picture.rs");
  assert.match(picture, /let own_choice = p\.games\.get\(game\)\.and_then\(\|own\| own\.tuned\)\.is_some\(\);/);
  assert.match(picture, /best_settings::step_for\(learned\.as_ref\(\), off, own_choice\)/);
  assert.match(picture, /best_settings::watch\(game\.to_owned\(\), exe\.to_owned\(\), steps_to_tv\(/);
  assert.match(picture, /pub best: Option<super::best_settings::Pick>/);
  const best = read("../../../src-tauri/src/eternal/best_settings.rs");
  assert.match(best, /pub const HARDCORE_ALLOWED: \[&str; 1\] = \["scale"\];/);
  assert.match(best, /is_onedrive\(&path\)/);
  assert.match(best, /an empty list never replaces a full one/);
  assert.match(read("../../../src-tauri/src/eternal/mod.rs"), /pub mod best_settings;/);
});

test("the game's Emulation graphics page shows the pick with a switch off for that game", () => {
  const rows = read("./picture.tsx");
  assert.match(rows, /label: t\("Best settings for this game"\)/);
  assert.match(rows, /bestSettingsOff: on \? \[\.\.\.list, game\.id\] : list/);
  assert.match(read("../settings.ts"), /bestSettingsOff\?: string\[\];/);
});
