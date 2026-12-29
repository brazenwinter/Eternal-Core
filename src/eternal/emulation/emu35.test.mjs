// Run with: node --test src/eternal/emulation/emu35.test.mjs
// Core 3.5.0 (emu slice, his 3.4.0 tour items 4, 28, 29; N0192 + N1322 is tested in Rust, saves/memory.rs).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { closeSaveWords } from "../game/closeSaveWords.ts";
import { missingNames } from "./missingRules.ts";
import { CONSOLE_SOURCES, enhancementsWhy, nothingKind } from "../forge/enhancementsRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("tour 4: a save that worked says nothing; a failed save, a missing state file or two emulators speak up", () => {
  for (const quiet of ["saved", "unchecked", "none"]) assert.equal(closeSaveWords(quiet, "Melee", "Dolphin"), null, quiet);
  assert.match(closeSaveWords("missing", "Melee", "Dolphin").what, /no save state turned up/);
  assert.match(closeSaveWords("failed", "Melee", "Dolphin").why, /couldn't be asked/);
  assert.match(closeSaveWords("several", "Melee", null).why, /Two emulators were running/);
  for (const state of ["missing", "failed", "several"]) {
    const words = closeSaveWords(state, "x", "y");
    assert.doesNotMatch(words.what + words.why, /\u2014/, "no em dashes in UI text");
  }
  const closing = read("../game/closing.ts");
  assert.doesNotMatch(closing, /notify\(/, "success no longer posts a notice");
  assert.match(closing, /coreLog\(words \? "warn" : "info"/);
  const screens = read("../saves/screens.ts");
  assert.doesNotMatch(screens.split("export function sentNotice")[1].split("\n}")[0], /notify\(/, "a save sent to RomM goes to the log");
  assert.match(read("../saves/api.ts"), /what: t\("\{game\}'s save didn't go up"/, "an upload that stops speaks up");
  const rust = read("../../../src-tauri/src/eternal/emu_save.rs");
  assert.match(rust, /return Saved \{ state: "several", emulator: None \};/);
  assert.match(rust, /if written_since\(&folders, pressed_at\)/, "the state file is checked before it counts as saved");
});

test("tour 28: a gone emulator whose console plays with its usual one isn't missing; otherwise the check names the usual one", () => {
  const label = (preset) => ({ xbased: "xbased", xemu: "xemu" })[preset] ?? preset;
  const gone = [{ id: "p1", preset: "xemu", name: "xemu" }];
  const dead = [{ id: "p1", preset: "xemu", console: "xbox", usual: "xbased" }];
  assert.deepEqual(missingNames(gone, dead, new Set(["xbased"]), label), [], "xbased is here: nothing missing");
  assert.deepEqual(missingNames(gone, dead, new Set(), label), ["xbased"], "the check looks for xbased now");
  assert.deepEqual(missingNames([{ id: "p2", preset: "cemu", name: "Cemu" }], [], new Set(), label), ["Cemu"], "an ordinary missing emulator");
  const setup = read("./coreSetup.ts");
  assert.match(setup, /export async function offerMoveOnce\(\)/);
  assert.match(setup, /if \(!isTauri \|\| offering \|\| eternalSettings\(\)\.coreMoveOffered\) return;/, "offered once");
  assert.match(read("./readiness.tsx"), /offerMoveOnce\(\)\); \/\/ Core 3\.5\.0 \(tour 28\)/);
});

test("tour 29: nothing found, a file Core can't read and a console with no source say three different things", () => {
  const none = { improvements: { gecko: [], addGecko: false, patches: [] }, texture: { state: "none" } };
  assert.equal(nothingKind(none, "gc"), "found-nothing");
  assert.equal(nothingKind(none, "saturn"), "no-source");
  assert.equal(nothingKind({ texture: { state: "unidentified", fileType: "gcz" } }, "gc"), "unreadable");
  assert.match(enhancementsWhy(none, "saturn", "Saturn"), /^No source yet: .*Saturn games\.$/);
  assert.match(enhancementsWhy(none, "snes", "Super Nintendo"), /^Found nothing: .*Super Nintendo has no texture packs/);
  assert.match(enhancementsWhy(none, "gc", "GameCube"), /^Found nothing: no texture pack yet/);
  assert.match(enhancementsWhy({ texture: { state: "unidentified", fileType: "gcz" } }, "gc"), /^Can't read this file \(a \.gcz file\)/);
  for (const console of ["nds", "saturn", "sega-cd", "arcade", "ps4"]) assert.equal(CONSOLE_SOURCES[console], undefined, console);
  assert.match(read("../forge/ForgePage.tsx"), /enhancementsWhy\(emuKnown, game\.emulationPlatform/);
  // New file types: GameCube and Wii disc IDs from .ciso and .gcz (Rust reader, its own tests).
  assert.match(read("../../../src-tauri/src/rom_signatures.rs"), /"ciso" \| "gcz" => \{\n\s+let header = crate::eternal::disc_ids::dolphin_disc_head\(path, extension\)\?;/);
});

test("N0192 + N1322: every sync follows the server first; a change backs the old record up before anything is reset", () => {
  const sync = read("../../../src-tauri/src/eternal/saves/mod.rs");
  assert.match(sync, /if !memory::follow_server\(&prefs\.address\) \{/);
  const memory = read("../../../src-tauri/src/eternal/saves/memory.rs");
  assert.ok(memory.indexOf("if !write_backup(&backup, &current)") < memory.indexOf("let fresh = fresh_for(&current, &now);"), "backup first");
});
