// Run with: node --test src/eternal/emulation/consoleModel.test.mjs
// Core 3.1.0 (board M31Console): a console's own page, its rules, and the picture choice for one console (M31Graphics).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  collectionChips, consoleColors, continueGames, countLine, headRows, hoursWords, lookFits, lookOf, nameKey, pickGames, romIdsOf,
  nothingHere, hereFirst, hereRoom, onThisPc, gridCaption, whenWords, versionState, keptWords, canGoBack,
  pageOrder, continueTile, sheetCount,
} from "./consoleModel.ts";
import { effectiveValue, toggled, blackFramesTurnedOn } from "./pictureModel.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

const game = (id, name, extra = {}) => ({ id, name, installed: true, server: false, playtimeMinutes: 0, lastPlayed: null, ...extra });
const tile = (rom, name) => ({ id: `romm:${rom}`, name, installed: false, server: true, playtimeMinutes: 0 });

test("the line under the console's name", () => {
  assert.equal(countLine(42, 18), "42 games on your server · 18 on this PC");
  assert.equal(countLine(27, 0), "27 games on your server · none on this PC");
  assert.equal(countLine(1, 1), "1 game on your server · 1 on this PC");
  assert.equal(countLine(0, 5), "5 games on this PC");
});

test("Continue playing: played games on this PC, newest first, four at most", () => {
  const list = [
    game("a", "Chrono Trigger", { lastPlayed: 500, playtimeMinutes: 840 }),
    game("b", "Super Metroid", { lastPlayed: 900 }),
    game("c", "Never played"),
    tile(4, "EarthBound"),
    game("d", "Final Fantasy VI", { lastPlayed: 100 }), game("e", "Mega Man X", { lastPlayed: 50 }), game("f", "Star Fox", { lastPlayed: 10 }),
  ];
  assert.deepEqual(continueGames(list).map((entry) => entry.id), ["b", "a", "d", "e"]);
  assert.equal(hoursWords(840), "14 h");
  assert.equal(hoursWords(45), "45 min");
  assert.equal(hoursWords(0), "");
});

test("when it was played, in plain words", () => {
  const now = new Date(2026, 11, 23, 21, 41).getTime();
  const at = (date) => date.getTime() / 1000;
  assert.equal(whenWords(at(new Date(2026, 11, 23, 19, 30)), now), "2 hours ago");
  assert.equal(whenWords(at(new Date(2026, 11, 23, 21, 30)), now), "11 minutes ago");
  assert.equal(whenWords(at(new Date(2026, 11, 22, 23, 0)), now), "Yesterday");
  assert.equal(whenWords(at(new Date(2026, 11, 20, 12, 0)), now), "Sunday");
  assert.equal(whenWords(at(new Date(2026, 11, 14, 12, 0)), now), "Dec 14");
});

test("From RomM: his collections with this console's games, in RomM's order, All first", () => {
  const server = [{ id: 1, console: "snes", name: "Chrono Trigger" }, { id: 2, console: "snes", name: "EarthBound" },
    { id: 3, console: "snes", name: "Star Fox" }];
  const games = [game("custom:a", "Chrono Trigger (USA)"), tile(2, "EarthBound"), tile(3, "Star Fox")];
  const collections = [{ id: 9, name: "Role-playing", romIds: [1, 2, 77] }, { id: 8, name: "Other console", romIds: [500] },
    { id: 7, name: "Couch night", romIds: [3] }];
  assert.deepEqual(collectionChips(games, server, collections), [
    { id: null, name: "All", count: 3 }, { id: 9, name: "Role-playing", count: 2 }, { id: 7, name: "Couch night", count: 1 }]);
  assert.deepEqual(pickGames(games, server, collections[0]).map((entry) => entry.name), ["Chrono Trigger (USA)", "EarthBound"]);
  assert.equal(pickGames(games, server, null).length, 3);
  assert.deepEqual(romIdsOf(tile(12, "x"), server), [12]);
  assert.equal(nameKey("Final Fantasy VI (USA) [!]"), "final fantasy vi");
});

test("3.3.0 (E2): nothing is hidden; the games on this PC come first and lead the head, Only on this PC narrows it", () => {
  assert.equal(nothingHere([tile(1, "a"), tile(2, "b")]), true);
  assert.equal(nothingHere([tile(1, "a"), game("x", "b")]), false);
  assert.equal(nothingHere([]), false);
  const list = [tile(1, "Alpha"), game("x", "Bravo"), tile(2, "Charlie"), game("y", "Delta")];
  assert.deepEqual(hereFirst(list).map((entry) => entry.name), ["Bravo", "Delta", "Alpha", "Charlie"]);
  assert.deepEqual(hereFirst(list, true).map((entry) => entry.name), ["Bravo", "Delta"]);
  assert.deepEqual(onThisPc([{ ...game("a", "A"), lastPlayed: 5 }, { ...game("b", "B"), lastPlayed: 9 }, tile(3, "C")]).map((entry) => entry.name), ["B", "A"]);
  assert.equal(gridCaption(39, 3, false, false), "All 39 games · on this PC first");
  assert.equal(gridCaption(39, 0, false, false), "All 39 games");
  assert.equal(gridCaption(39, 3, true, false), "Only on this PC · 3");
  assert.equal(gridCaption(1240, 86, false, true), "1,240 games · every console");
  assert.deepEqual(headRows(2, 3, false), ["continue", "chips"]);
  assert.deepEqual(headRows(0, 1, false), []);
  assert.deepEqual(headRows(0, 1, true), ["empty"]);
  assert.deepEqual(headRows(1, 1, false, false, 3), ["continue", "here"]);
});

test("each console has its colour, the look fits the console", () => {
  assert.equal(consoleColors("snes").length, 2);
  assert.deepEqual(consoleColors("unknown"), ["#E0314A", "#3a0a12"]);
  assert.equal(lookFits("snes", "tube"), true);
  assert.equal(lookFits("snes", "handheld"), false);
  assert.equal(lookFits("gba", "handheld"), true);
  assert.equal(lookOf("gba", true), "handheld");
  assert.equal(lookOf("snes", false), "sharp");
  assert.equal(lookOf("ps4", true), "sharp");
});

test("one console's own picture sits between the game and all consoles", () => {
  let p = {};
  p = toggled(p, "look", { console: "snes" });
  assert.deepEqual(p.consoles, { snes: { look: false } });
  assert.equal(effectiveValue(p, "look", { console: "snes" }), false);
  assert.equal(effectiveValue(p, "look", { game: "g", profile: "ra", console: "snes" }), false);
  assert.equal(effectiveValue(p, "look", { game: "g", profile: "ra", console: "nes" }), true);
  p = toggled(p, "look", { console: "snes" });
  assert.equal(p.consoles?.snes, undefined);
  const black = toggled({}, "blackFrames", { console: "snes" });
  assert.equal(effectiveValue(black, "blackFrames", { game: "g", console: "snes" }), true);
  assert.equal(blackFramesTurnedOn({}, black), true);
  // Rust reads the same scope between the game and the profile.
  assert.match(read("../../../src-tauri/src/eternal/picture.rs"), /own\.look\.or\(machine\.look\)\.or\(profile\.look\)/);
});

test("the console's page hooks into the Emulation tab with small calls", () => {
  const library = read("../../views/Library.tsx");
  assert.match(library, /<CoreConsolePage /);
  assert.match(library, /coreConsoleUp\(\)/);
  assert.match(read("./tabs.tsx"), /consolePick/);
});

test("emulator versions: state, kept words, going back", async () => {
  const base = { id: "dolphin", current: "2609", kept: { version: "2606", keptAt: 1 }, waiting: null, held: false };
  assert.equal(versionState(base, false), "current");
  assert.equal(versionState(base, true), "updating");
  assert.equal(versionState({ ...base, waiting: { version: "2125", why: "x", since: 1 } }, false), "waiting");
  assert.equal(versionState({ ...base, held: true }, false), "back");
  assert.equal(keptWords(base), "2606 kept");
  assert.equal(keptWords({ ...base, held: true }), "newest kept");
  assert.equal(keptWords({ ...base, kept: null }), "Nothing kept yet");
  assert.equal(canGoBack(base), true);
  assert.equal(canGoBack({ ...base, held: true }), false);
  assert.equal(canGoBack({ ...base, kept: null }), false);
});

test("Consoles list: each row's one button, and the line over them (board M31Ready)", async () => {
  const { actionLabel, readySummary } = await import("./readinessRules.ts");
  assert.equal(actionLabel("ready", true), "Ready");
  assert.equal(actionLabel("emulator", true), "Set up");
  assert.equal(actionLabel("bios", true), "Get it");
  assert.equal(actionLabel("bios", false), "What to add");
  assert.equal(readySummary(["ready", "ready", "bios"]), "2 ready · 1 needs something");
  assert.equal(readySummary(["ready", "emulator", "bios"]), "1 ready · 2 need something");
  assert.equal(readySummary(["ready", "ready"]), "All 2 ready");
});

test("3.3.0 review: the line over the grid counts what the grid holds, and On this PC stays beside Continue playing", () => {
  assert.equal(gridCaption(39, 3, false, false, 5), "5 of 39 games", "a RomM chip or a filter");
  assert.equal(gridCaption(39, 3, false, false, 39), "All 39 games \u00b7 on this PC first");
  assert.equal(gridCaption(39, 3, true, false, 3), "Only on this PC \u00b7 3");
  // The page's 113 rem, less Continue playing's one or two cards and the gap (console-page.css), holds that many 13.875 rem cards.
  for (const [beside, taken] of [[0, 0], [1, 26.25 + 2.5], [2, 23.25 * 2 + 1.25 + 2.5]]) {
    assert.ok(hereRoom(beside) * 13.875 - 1 <= 113.7 - taken, `${beside} beside`);
  }
});

test("3.3.0 review: Library's own sort keeps the games on this PC first, and a page with nothing to focus leaves the scroll to the grid", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(read("../../views/Library.tsx"), /games: consoleOrder\(emulation && !custom \? entry\.console : undefined, applyLibraryView\(/);
  const page = read("./consolePage.tsx");
  assert.match(page, /!!state\.head && !!state\.shown\?\.rows\.length/);
  assert.match(page, /const onlyEmpty = !!console && !noGames && onlyHere && here === 0;/);
});

test("3.4.0 (tour 24, M34Emulation): last played first, then this PC's games, then the server's; Continue on the last one", () => {
  const games = [game("a", "Alpha"), game("b", "Beta", { lastPlayed: 100 }), tile(1, "Cloud"), game("c", "Charlie", { lastPlayed: 300 }), game("d", "Delta")];
  assert.deepEqual(pageOrder(games).map((entry) => entry.id), ["c", "b", "a", "d", "romm:1"]);
  assert.deepEqual(pageOrder(games, false, "az").map((entry) => entry.id), ["a", "b", "c", "d", "romm:1"], "A to Z keeps 3.3.0's order");
  assert.deepEqual(pageOrder(games, true).map((entry) => entry.id), ["c", "b", "a", "d"], "Only on this PC");
  assert.equal(continueTile(games)?.id, "c");
  assert.equal(continueTile([game("x", "Never played"), tile(2, "Server")]), undefined);
  assert.equal(sheetCount(39, 3), "39 games, 3 on this PC");
  assert.equal(sheetCount(3, 3), "3 games, all on this PC");
  assert.equal(sheetCount(1, 0), "1 game");
});

test("3.5.0 (tour 10, T34Emulation): the games start under the tabs; the amber line only while something is missing; Start opens the panel", () => {
  const page = read("./consolePage.tsx");
  const body = page.split("export function CoreConsolePage")[1];
  for (const gone of ["core-console-sub", "core-console-beside", "core-console-here", "core-console-chips", "core-console-caption",
    "core-console-name", "core-console-mark is-ready", "SystemBanner", "sheetCount"]) {
    assert.doesNotMatch(body, new RegExp(gone), `${gone} left the top`);
  }
  assert.match(body, /\{fixable && readiness && <div className="core-console-line">/, "the line has its own row, only while something is missing");
  assert.match(body, /t\("\{what\}\. A fixes it", \{ what: t\(stateLabel\(readiness\.state\)\) \}\)/);
  assert.match(body, /headRows\(0, 0, blank, fixable, 0\)/);
  assert.doesNotMatch(body, /"name" as HeadRow/, "no name row to stand on");
  assert.match(body, /more: \(\) => \{ if \(console\) useConsolePage\.setState\(\{ panel: console \}\)/);
  assert.match(page, /export function coreConsoleStart\(console: string \| undefined\): boolean/);
  assert.match(read("../../views/Library.tsx"), /if \(emulation && !custom && coreConsoleStart\(filter\.console\)\) return;/);
  const options = read("./consoleOptions.tsx");
  for (const id of ["status", "order", "only-here", "saves", "picture", "romm", "console-options"]) assert.match(options, new RegExp(`id: "${id}"`));
  assert.ok(options.indexOf('id: "status"') < options.indexOf('id: "emulator"'), "the drawing's rows come first");
  const panel = options.split("export function ConsoleStartPanel")[1];
  assert.ok(panel.indexOf('id: "order"') < panel.indexOf('id: "only-here"') && panel.indexOf('id: "only-here"') < panel.indexOf('id: "console-options"'), "the drawing's order");
  assert.match(panel, /t\("Emulator, picture, saves and your server"\)/);
  assert.doesNotMatch(options, /sheetCount\(|chip\.count/, "no count in the panel or Console options");
  const css = read("./console-page.css");
  assert.match(css, /\.core-console-head\.is-games-first\.is-empty-head \{ padding-bottom: 0; \}/);
  assert.match(css, /--core-side: 6\.875rem/);
  assert.match(read("../shell/libraryBar.tsx"), /CONSOLE_PAGE_SLIDE: GridSlideStep = \{ shiftRem: 6\.875, durationMs: 400, perTileMs: 45 \}/);
});

test("3.4.0 (Cover sizes stay still): shapes are measured ahead, taken only when a page opens, one height per console page", async () => {
  const { unmeasured } = await import("./coverShapes.ts").catch(() => ({ unmeasured: null }));
  if (unmeasured) {
    const list = [{ id: "a", emulationPlatform: "psp" }, { id: "b", emulationPlatform: "psp" }, { id: "c", emulationPlatform: null }, { id: "d", emulationPlatform: "gc", hidden: true }];
    assert.deepEqual(unmeasured(list, (id) => id === "b", new Set()).map((g) => g.id), ["a"]);
    assert.deepEqual(unmeasured(list, () => false, new Set(["a"])).map((g) => g.id), ["b"]);
  }
  const art = read("../game/boxArt.tsx");
  assert.match(art, /const \{ clean, ratios \} = useSettled\.getState\(\);/, "the grid lays out with the settled shapes");
  assert.match(art, /export function coreSettleArtShapes\(\)/);
  const library = read("../../views/Library.tsx");
  assert.match(library, /useLayoutEffect\(\(\) => \{ if \(emulation\) coreSettleArtShapes\(\); \}, \[emulation, filter\.id, active\]\);/);
  assert.match(library, /if \(filter\.console && emulation && !custom && coreMarksOn\(\)\) return list;/);
  assert.match(read("./prescrape.ts"), /watchCoverShapes\(\);/);
});
