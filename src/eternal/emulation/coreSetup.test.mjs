// Run with: node --test src/eternal/emulation/coreSetup.test.mjs
// Core 3.2.0 (his 3.1.0 tour E1 to E5, board Tour31Cores): console page fixes and "Core sets up every emulator itself".
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CHECKED, consolesOf, coreFile, coreTargetFor, emulatorLine, groupName, installerPreset, isCoresOwn, moveRows, setupLine } from "./coreSetupRules.ts";
import { consoleTitle } from "./consoleShort.ts";
import { headRows } from "./consoleModel.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("E1: the console page pads the scroll it sits in, keyed on the console, not on Library's ref", () => {
  const page = read("./consolePage.tsx");
  assert.match(page, /const scroll = part\?\.parentElement \?\? null;/);
  assert.match(page, /\}, \[on, console\]\);/);
  assert.doesNotMatch(page.split("export function CoreConsolePage")[1], /scroller\.current/, "the page never reads Library's ref");
  assert.match(page, /\[core:console\] \$\{console\}: head \$\{part\.offsetHeight\}px, grid padding set/);
  // The bloom reads the same element.
  assert.match(page, /const shared = useConsoleScroll\(\(state\) => state\.el\)/);
});

test("E2: the catalog's names, never the maker cut off", () => {
  assert.equal(consoleTitle("nes", null, "Nintendo Entertainment System"), "Nintendo Entertainment System");
  assert.equal(consoleTitle("n64", null, "Nintendo 64"), "Nintendo 64");
  assert.equal(consoleTitle("snes", null, "Super Nintendo Entertainment System"), "Super Nintendo");
  assert.equal(consoleTitle("gc", "Nintendo GameCube", "x"), "Nintendo GameCube");
  assert.equal(consoleTitle("unknown", null, "Odd Console"), "Odd Console");
  for (const file of ["./consolePage.tsx", "./consoleOptions.tsx", "./consolePicture.tsx"]) {
    assert.doesNotMatch(read(file), /replace\(\/\^\(Nintendo\|Sony\|SEGA\|Microsoft\) \//, file);
  }
});

test("E4: Xbox 360 and N64 map to Core's checked installs", () => {
  assert.equal(installerPreset("xenia-canary"), "xenia");
  assert.equal(installerPreset("mupen64plus"), "retroarch");
  assert.deepEqual(coreTargetFor("xbox360", "xenia-canary"), { preset: "xenia", core: null });
  assert.deepEqual(coreTargetFor("n64", "mupen64plus"), { preset: "retroarch", core: "mupen64plus_next_libretro.dll" });
  assert.deepEqual(coreTargetFor("snes", null), { preset: "retroarch", core: "snes9x_libretro.dll" });
  assert.equal(coreTargetFor("nds", "melonds"), null, "no checked copy of melonDS on its own: the old route");
  assert.match(read("../../../src-tauri/src/eternal/romm_target.rs"), /"xenia-canary" => "xenia",\n\s*"mupen64plus" => "retroarch",/);
});

test("E3: a console that isn't ready has one button first; its words name no core", () => {
  assert.deepEqual(headRows(2, 3, false, true), ["setup", "continue", "chips"]);
  assert.deepEqual(headRows(0, 1, true, true), ["setup", "empty"]);
  assert.deepEqual(headRows(2, 3, false), ["continue", "chips"]);
  assert.equal(setupLine("core", null, true), "Its emulator core is missing. One press installs Core's checked copy.");
  assert.equal(setupLine("emulator", "xenia-canary", true), "No emulator yet. One press installs Core's checked copy of Xenia Canary.");
  assert.doesNotMatch(setupLine("core", null, true), /libretro|snes9x/);
  const page = read("./consolePage.tsx");
  assert.match(page, /"Set up \{console\}"/);
  assert.match(page, /head: \{ row: "setup", col: 0 \}/);
});

test("E5: which saved emulators move, and which consoles they play", () => {
  const ra = (id, core, extra = {}) => ({ id, name: "RetroArch", preset: "retroarch", executable: "C:\\Users\\v\\AppData\\Roaming\\EmuDeck\\Emulators\\RetroArch\\retroarch.exe",
    arguments: ["-L", `C:\\x\\cores\\${core}`, "{rom}"], ...extra });
  const profiles = [
    ra("a", "snes9x_libretro.dll"),
    { id: "b", name: "Dolphin", preset: "dolphin", executable: "C:\\EmuDeck\\Dolphin-x64\\Dolphin.exe", arguments: ["-b", "-e", "{rom}"] },
    { id: "c", name: "Dolphin", preset: "dolphin", executable: "C:\\Users\\v\\AppData\\Local\\Aster\\Emulators\\dolphin\\Dolphin.exe", arguments: [] },
    { id: "d", name: "melonDS", preset: "melonds", executable: "C:\\EmuDeck\\melonDS\\melonDS.exe", arguments: ["{rom}"] },
    ra("e", "mgba_libretro.dll"),
  ];
  const own = { dolphin: "c:/users/v/appdata/local/aster/emulators/dolphin/Dolphin.exe" };
  assert.equal(isCoresOwn(profiles[2], own), true);
  const rows = moveRows(profiles, own, null);
  assert.deepEqual(rows.map((row) => [row.profileId, row.consoles.join("+"), row.checked]),
    [["a", "snes", true], ["b", "gc+wii", true], ["d", "nds", false], ["e", "gb+gbc+gba", true]]);
  // Only consoles with games here or on RomM, when that's known.
  assert.deepEqual(moveRows(profiles, own, ["snes", "gc"]).map((row) => row.consoles.join("+")), ["snes", "gc"]);
  assert.equal(coreFile(["-L", "C:\\a\\cores\\Snes9x_Libretro.dll", "{rom}"]), "snes9x_libretro.dll");
  assert.deepEqual(consolesOf({ id: "p", name: "", preset: "pcsx2", executable: "x", arguments: [], platform: "ps2" }), ["ps2"]);
  assert.equal(groupName(["gc", "wii"]), "GameCube and Wii");
  assert.equal(groupName(["gb", "gba", "nds"]), "Game Boy, GBA and DS");
  assert.equal(emulatorLine("retroarch", "snes9x_libretro.dll"), "RetroArch · snes9x core");
  assert.equal(emulatorLine("xenia", null), "Xenia Canary");
});

test("E5: Core only offers emulators it pins with a checksum, the same list as Rust", () => {
  const rust = read("../../../src-tauri/src/eternal/emu_move.rs");
  const list = /const PRESETS: &\[&str\] = &\[([^\]]+)\]/.exec(rust)[1].match(/"([a-z0-9]+)"/g).map((item) => item.slice(1, -1));
  assert.deepEqual([...CHECKED].sort(), list.sort());
  for (const preset of list) assert.match(read("../../../src-tauri/src/emulator_portable.rs"), new RegExp(`"${preset}" => Package \\{`), preset);
  // Never moves or deletes EmuDeck's copy: no remove or rename of the source in the move.
  assert.doesNotMatch(rust, /remove_dir_all\(&?from|remove_file\(&?from|rename\(&?from/);
});
