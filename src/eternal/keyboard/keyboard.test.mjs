// Core 3.2.0 (3.1.0 tour S1 and S2, board Tour31Search): one small black keyboard everywhere, docked under its field, and
// Core Search full before typing. Run with: node --test src/eternal/keyboard/keyboard.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { dockUnder, KB_WIDTH_REM } from "./dockRules.ts";
import { libraryChips, playedAgo, suggestedSearches, topPlatforms } from "../search/emptyRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the keys: 54 px with 8 px between, ten to a row, 612 px at 1080p", () => {
  assert.equal(KB_WIDTH_REM * 16, 612);
  const css = read("./keyboard.css");
  assert.match(css, /--core-kb-width: 38\.25rem;/);
  assert.match(css, /--osk-key-height: 3\.375rem; --osk-gap: \.5rem;/);
  assert.match(css, /\[data-core-kb\]::before \{ content: none; \}/, "no fade band");
  assert.doesNotMatch(css, /padding-bottom: max\(51px/, "no room for the footer Core removed");
  assert.match(css, /\[data-core-kb-find\] \.aster-osk \.osk-actions \.osk-key\.done/, "Search in Jarvis cyan");
});

test("docked just under its field on its left edge, or at the foot where there's no room", () => {
  const screen = { width: 1920, height: 1080 }, keys = { width: 612, height: 310 }, edge = { side: 104, foot: 36 };
  assert.deepEqual(dockUnder({ left: 300, right: 1200, top: 150, bottom: 222 }, keys, screen, 16, edge), { left: 300, top: 238, under: true });
  assert.deepEqual(dockUnder({ left: 40, right: 600, top: 150, bottom: 222 }, keys, screen, 16, edge).left, 104, "kept inside the page's edge");
  assert.deepEqual(dockUnder({ left: 1700, right: 1900, top: 150, bottom: 222 }, keys, screen, 16, edge).left, 1920 - 104 - 612, "kept on screen");
  assert.deepEqual(dockUnder({ left: 300, right: 1200, top: 900, bottom: 972 }, keys, screen, 16, edge), { left: 300, top: 1080 - 36 - 310, under: false });
});

test("every InlineKeyboard gets it through one hook; Aster mode keeps Aster's", () => {
  const inline = read("../../components/InlineKeyboard.tsx");
  assert.match(inline, /useCoreKeyboardDock\(panel, field, search, suspended\);/);
  const dock = read("./dock.ts");
  assert.match(dock, /if \(!dock \|\| !input \|\| suspended \|\| !coreMarksOn\(\)\) return;/);
  assert.match(dock, /dock\.dataset\.coreKb = kind;/, "a data attribute, never a class React would overwrite");
  assert.match(dock, /\[core:keyboard\]/);
  for (const rule of read("./keyboard.css").replace(/\/\*[\s\S]*?\*\//g, "").split("}").map((r) => r.trim()).filter(Boolean)) {
    assert.match(rule, /:root(\.core-kb-prompt)?:not\(\.core-aster-mode\)/, rule.slice(0, 80));
  }
});

test("Settings' search shows its results live beside the keys, and B on an empty box puts the last search back", () => {
  const settings = read("../../views/Settings.tsx");
  assert.match(settings, /onInput=\{coreMarksOn\(\) \? \(value\) => \{ setSearchQuery\(value\.trim\(\) \|\| null\); setRowId\(null\); \}/);
  assert.match(settings, /if \(coreMarksOn\(\)\) setSearchQuery\(searchBefore\.current\);/);
  const prompt = read("../../components/TextPrompt.tsx");
  assert.match(prompt, /onInput\?: \(value: string\) => void;/);
  assert.match(prompt, /search=\{search\}>/);
  assert.match(read("./keyboard.css"), /:root\.core-kb-prompt:not\(\.core-aster-mode\) \.aster-settings \.settings-body \{/);
});

test("S1: before typing, the library's parts, searches that find something, and how long since the last game", () => {
  const tool = () => false;
  const games = [
    { id: "a", name: "A", installed: true }, { id: "b", name: "B", emulationPlatform: "snes" }, { id: "c", name: "C", emulationPlatform: "snes" },
    { id: "d", name: "D", emulationPlatform: "wii" }, { id: "e", name: "Plex", kind: "app" }, { id: "f", name: "Hidden", hidden: true },
  ];
  const words = { library: "Your library", installed: "Installed", emulation: "Emulation", apps: "Apps" };
  assert.deepEqual(libraryChips(games, tool, words).map((chip) => [chip.id, chip.count]), [["library", 4], ["installed", 1], ["emulation", 3], ["apps", 1]]);
  assert.deepEqual(libraryChips([], tool, words), [], "nothing in the library: no chips");
  assert.deepEqual(topPlatforms(games, 3), ["snes", "wii"]);
  assert.deepEqual(suggestedSearches(games, (query) => query === "SNES", ["something short"]), ["something short", "SNES"]);
  const ago = { minutes: "{n} min ago", hours: "{n} h ago", yesterday: "yesterday", days: "{n} days ago" };
  const now = 1_000_000_000_000;
  assert.equal(playedAgo(now - 2 * 3600_000, now, ago), "2 h ago");
  assert.equal(playedAgo(now - 30 * 3600_000, now, ago), "yesterday");
  assert.equal(playedAgo(now - 5 * 86_400_000, now, ago), "5 days ago");
  const search = read("../search/CoreSearch.tsx");
  for (const key of ["data-sk={item.key}", "data-sk={`lib:${chip.id}`}", "data-sk={`suggest:${text}`}"]) assert.ok(search.includes(key), key);
  const css = read("../search/core-search.css");
  assert.match(css, /\.core-s-cover \{[^}]*width: 11\.625rem; height: 16\.75rem;/);
  assert.match(css, /\.core-search\.is-typing \.core-s-jump \{ margin-left: 41\.75rem;/);
});
