// Run with: node --test src/eternal/emulation/romGone.test.mjs
// Core 4.0.0 (Vonn, 29 Dec 2026: "Xbox 360 games are showing up as play instead of install and wont install from romm").
// The disk side is tested in Rust (rom_gone.rs, emulators.rs, romm_target.rs, romm_files.rs); here the rules and the hooks.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CHECK_ALL_EVERY_MS, checkAllDue, goneGameIds, goneLine } from "./romGoneRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the look at every file waits a minute between looks and never runs over a game", () => {
  assert.equal(checkAllDue(CHECK_ALL_EVERY_MS, 0, false), true);
  assert.equal(checkAllDue(CHECK_ALL_EVERY_MS - 1, 0, false), false);
  assert.equal(checkAllDue(10 * CHECK_ALL_EVERY_MS, 0, true), false, "a game holds the PC");
});

test("the backend's ids become library ids, and the line says where the game is now", () => {
  assert.deepEqual(goneGameIds(["emu-abc", "custom:emu-def", ""]), ["custom:emu-abc", "custom:emu-def"]);
  assert.deepEqual(goneGameIds(null), []);
  const one = goneLine(["Braid"], true);
  assert.equal(one.vars.name, "Braid");
  assert.match(one.text, /RomM server: Install brings it back/);
  assert.match(goneLine(["Braid"], false).text, /hours stay/);
  assert.equal(goneLine(["A", "B"], true).vars.n, 2);
  for (const words of [goneLine(["x"], true), goneLine(["x"], false), goneLine(["x", "y"], true), goneLine(["x", "y"], false)]) {
    assert.doesNotMatch(words.text, /\u2014/, "no em dashes in UI text");
  }
});

test("his own Refresh library and the quiet scan after a RomM install prune like the start-up refresh", () => {
  assert.match(read("../../views/Settings.tsx"), /label: t\("Refresh library"\), run: \(\) => void refreshEmulatedLibrary\(\{ prune: true \}\)/);
  const romm = read("../romm/rommLibrary.ts");
  assert.match(romm, /platforms: \[console\], prune: true \}\);/);
  assert.doesNotMatch(romm, /prune: false/);
});

test("a game's page, Play and the Emulation tab look at the file", () => {
  assert.match(read("./readiness.tsx"), /void gameFileGone\(useStore\.getState\(\)\.games\.find\(\(entry\) => entry\.id === id\)\)/);
  assert.match(read("../../store.ts"), /g\.gameFileGone\(routed\)\)\.catch\(\(\) => false\)\) routed = null;/);
  const romm = read("../romm/rommLibrary.ts");
  assert.match(romm, /gone\.watchGameFiles\(\); return gone\.checkAllGameFiles\(\);/);
  const gone = read("./romGone.ts");
  assert.match(gone, /useStore\.getState\(\)\.running\.some\(\(entry\) => entry\.id === game\.id\)\) return false;/, "a running game is never touched");
  assert.match(gone, /if \(page\[1\]\) useStore\.setState\(\{ detailsId: page\[1\]\.id \}\);/, "its page moves to the server's tile");
});

test("the backend parks with the start-up prune's own rule and is on the eternal plugin", () => {
  const rust = read("../../../src-tauri/src/eternal/rom_gone.rs");
  assert.match(rust, /filter_map\(RomCheck::gone\)/, "gone only while its console's folder is there");
  assert.match(rust, /moves::park\(&state, &gone\)/, "hours, choices and pictures kept");
  assert.doesNotMatch(rust.split("#[cfg(test)]")[0], /remove_file|remove_dir|trash::/, "nothing is deleted");
  assert.match(read("../../../src-tauri/src/eternal/mod.rs"), /async fn emulation_file_gone\(app: AppHandle, id: Option<String>\)/);
  assert.match(read("../../../src-tauri/src/eternal/mod.rs"), /,\n\s+emulation_file_gone\]\)/);
  assert.match(read("../../../src-tauri/src/eternal/build_support.rs"), /"emulation_file_gone",/);
  assert.match(read("../../../src-tauri/src/emulators.rs"), /#\[path = "eternal\/rom_gone\.rs"\]\npub\(crate\) mod core_rom_gone;/);
});

test("Xbox 360 packages with no extension install from RomM", () => {
  const emulators = read("../../../src-tauri/src/emulators.rs");
  assert.match(emulators, /\|\| \(extension\.eq_ignore_ascii_case\("god"\) && self\.opens_packages\(\)\)/, "Xenia reads packages whatever it saved");
  assert.match(emulators, /\.chain\(profile\.opens_packages\(\)\.then\(\|\| "god"\.to_owned\(\)\)\)/, "the import agrees");
  assert.match(read("../../../src-tauri/src/eternal/romm_target.rs"), /let extension = listed_format\(file_name\);/, "never \". files\"");
  const files = read("../../../src-tauri/src/eternal/romm_files.rs");
  assert.match(files, /\.or_else\(\|\| xbox360_package_file\(game\)\)/, "a Games on Demand folder starts from its package");
  assert.match(files, /if console == "xbox360" \{/);
  assert.match(read("../../../src-tauri/src/eternal/romm.rs"), /Ok\(\(\)\) if game\.console == "xbox360" =>/);
  assert.match(read("../romm/rommLibrary.ts"), /doesn't open this kind of file/);
});
