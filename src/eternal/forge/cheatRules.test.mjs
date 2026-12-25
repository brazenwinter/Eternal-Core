// Run with: node --test src/eternal/forge/cheatRules.test.mjs
// Core 3.3.0, board T25Cheats: cheats, patches and Cemu graphics packs on Forge's page, and hardcore against cheats.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { asksFirst, cheatGamesAfter, choiceName, countOn, forbidsHardcore, FEW, patchLine, pinnedCheats, shownCheats, split, toTurnOff } from "./cheatRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const row = (id, name, enabled = false, retroAchievements = "incompatible") => ({ id, name, enabled, retroAchievements });

test("cheats, patches and packs come apart by name and by what they do to hardcore", () => {
  const lists = { gecko: [row("g1", "Infinite Health"), row("g2", "16:9 Widescreen")],
    patches: [row("retro:1", "Moon jump"), row("p60", "60 FPS"), row("w", "Widescreen", false, "compatible"), row("n", "No-interlacing", false, "compatible"),
      row("flycast:widescreen", "Widescreen", true), row("x", "Skip intro", false, "unknown"), row("cemu:1:a", "Resolution", false, "unknown")] };
  const { cheats, patches, packs } = split(lists);
  assert.deepEqual(cheats.map((entry) => entry.id), ["g1", "retro:1"]);
  assert.deepEqual(patches.map((entry) => entry.id), ["g2", "p60", "w", "n", "flycast:widescreen", "x"]);
  assert.deepEqual(packs.map((entry) => entry.id), ["cemu:1:a"]);
  assert.equal(forbidsHardcore(lists.patches[4]), false, "Flycast's widescreen doesn't stop hardcore");
  assert.deepEqual(split(null), { cheats: [], patches: [], packs: [] });
});

test("the first page shows a few, the ones that are on first, and a switch never moves its row", () => {
  const cheats = Array.from({ length: 31 }, (_, index) => row(`c${index}`, `Cheat ${index}`, index === 20 || index === 30));
  const pinned = pinnedCheats(cheats);
  assert.deepEqual(pinned, ["c20", "c30", "c0", "c1"]);
  assert.equal(countOn(cheats), 2);
  assert.deepEqual(shownCheats(cheats, false, "", pinned).map((entry) => entry.id), pinned);
  const flipped = cheats.map((entry) => entry.id === "c20" ? { ...entry, enabled: false } : entry);
  assert.deepEqual(shownCheats(flipped, false, "", pinned).map((entry) => entry.id), pinned);
  assert.equal(shownCheats(cheats, true, "", pinned).length, 31);
  assert.deepEqual(shownCheats(cheats, true, "cheat 30", pinned).map((entry) => entry.id), ["c30"]);
  assert.equal(shownCheats(cheats.slice(0, FEW + 1), false, "", []).length, FEW + 1, "one more than a few shows them all");
});

test("hardcore and cheats exclude each other, asked once for each game", () => {
  const cheat = row("retro:1", "Moon jump");
  assert.equal(asksFirst(cheat, true, "custom:a", []), true);
  assert.equal(asksFirst(cheat, true, "custom:a", ["custom:a"]), false);
  assert.equal(asksFirst(cheat, false, "custom:a", []), false, "turning one off never asks");
  assert.equal(asksFirst(row("w", "Widescreen", false, "compatible"), true, "custom:a", []), false);
  const on = { gecko: [], patches: [{ ...cheat, enabled: true }, row("w", "Widescreen", true, "compatible")] };
  assert.deepEqual(cheatGamesAfter([], "custom:a", on), ["custom:a"]);
  assert.equal(cheatGamesAfter(["custom:a"], "custom:a", on), null);
  assert.deepEqual(cheatGamesAfter(["custom:a", "custom:b"], "custom:a", { gecko: [], patches: [cheat] }), ["custom:b"]);
  assert.deepEqual(toTurnOff(on).map((entry) => entry.id), ["retro:1"]);
  const rust = read("../../../src-tauri/src/eternal/emu_launch.rs");
  assert.match(rust, /listed\(settings, "hardcoreGames", game_id\) && !listed\(settings, "cheatGames", game_id\)/);
  assert.match(read("../settings.ts"), /cheatGames: \[\],/);
});

test("nothing is read or downloaded before he opens the game's cheats", () => {
  const page = read("./ForgePage.tsx");
  assert.match(page, /if \(!rom \|\| tab !== "installed"\) return;/);
  const menu = read("../../components/GameQuickMenu.tsx");
  assert.match(menu, /if \(!isEmulatedGame \|\| appMenu \|\| coreMarks \|\| page !== "menu"\) return;/);
  // Patch lists come by themselves only with his switch, off at first.
  assert.match(read("../settings.ts"), /emuPatches: false,/);
  assert.match(read("../../../src-tauri/src/widescreen_patches.rs"), /if !crate::eternal::emu_launch::patches_by_themselves\(&app\) \{ return; \}/);
  // The original Xbox's too: at each start, after an import and when a game opens.
  const xbased = read("../../../src-tauri/src/xbased_game_improvements.rs");
  assert.match(xbased, /fn apply_all_in_background\(app: AppHandle\) \{\n[^\n]*spawn_blocking\(move \|\| \{\n\s*if !crate::eternal::aster_guards::xbox_patches_by_themselves\(&app\) \{ return; \}/);
  assert.match(xbased, /pub\(crate\) fn apply_for_screen[^{]*\{\n[^\n]*\n\s*if !crate::eternal::aster_guards::xbox_patches_by_themselves\(app\) \{ return Ok\(None\); \}/);
});

test("words", () => {
  assert.equal(patchLine("60 frames a second"), "Can speed up some scenes");
  assert.equal(patchLine("Widescreen"), "Works from the next start");
  assert.equal(choiceName({ key: "k", pack: "Resolution", category: "", options: [], value: "" }), "Resolution");
  assert.equal(choiceName({ key: "k", pack: "Graphics", category: "Frame rate", options: [], value: "" }), "Frame rate");
});
