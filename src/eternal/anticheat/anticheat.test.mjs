// Core 3.5.0: the shared anti-cheat check, page side and its Rust rules (read as text, as other Core tests do).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const page = read("./anticheat.ts");
const rust = read("../../../src-tauri/src/eternal/anticheat.rs");

test("unsure is never read as clear on the page", () => {
  assert.match(page, /raw\?\.verdict === "clear" \|\| raw\?\.verdict === "no" \? raw\.verdict : "unsure"/);
  assert.match(page, /export const ASKING: AntiCheatAnswer = \{ verdict: "unsure"/);
  assert.match(page, /antiCheatClear = \(answer[^)]*\) => answer\?\.verdict === "clear"/);
});

test("the page asks the eternal plugin's command, which is registered", () => {
  assert.match(page, /core<AntiCheatAnswer>\("anticheat_check", \{ game \}\)/);
  assert.match(read("../../../src-tauri/src/eternal/mod.rs"), /anticheat::anticheat_check,/);
  assert.match(read("../../../src-tauri/src/eternal/build_support.rs"), /"anticheat_check",/);
});

test("the Rust check logs each game once in the agreed form", () => {
  assert.match(rust, /"\[core:anticheat\] \{\}: \{\} \(\{\}\)", subject\.name, answer\.verdict\.word\(\), answer\.reason/);
  assert.match(rust, /#\[serde\(rename_all = "lowercase"\)\]\npub enum Verdict/);
});

test("the old checks ask the shared one", () => {
  for (const file of ["optiscaler.rs", "four_k.rs", "game_keyboard.rs", "ingame/mod.rs", "forge/anticheat.rs"]) {
    assert.match(read(`../../../src-tauri/src/eternal/${file}`), /crate::eternal::anticheat::check_/, file);
  }
  assert.doesNotMatch(read("../../../src-tauri/src/eternal/optiscaler.rs"), /fn anti_cheat_in/);
});
