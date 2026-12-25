// Core 3.3.0 (3.2.0 tour, review "Motion"): the source table that names a long frame's file and line, the probe's new
// numbers (move_ms, ready_ms, src), and guards on the fixes in the source (settle.ts, memo tabs, the Library's
// transition, the trailer held still under the Control Center, the build plugin).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { cleanSource, decodeNumbers, decodeSites, encodeSites, lookupSite, sitesFromMap } from "./motionSitesCodec.ts";
import { cleanSite, firstMovement, moveLine } from "./motionLine.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the site table survives its text form and finds the last entry at or before a character", () => {
  const table = { sources: ["scheduler", "src/input.ts"], entries: [
    { offset: 0, source: 0, line: 1 }, { offset: 21300, source: 0, line: 121 }, { offset: 39000, source: 1, line: 1254 }, { offset: 40500, source: 1, line: 1260 },
  ] };
  const back = decodeSites(encodeSites(table));
  assert.deepEqual(back, table);
  assert.equal(lookupSite(back, 21384), "scheduler:121");
  assert.equal(lookupSite(back, 40088), "src/input.ts:1254");
  assert.equal(lookupSite(back, 99999), "src/input.ts:1260");
  assert.equal(decodeSites("not a table"), null);
});

test("VLQ numbers read as a source map writes them", () => {
  // "AAAA" is four zeros; "C" is 1, "D" is -1, "gB" is 16.
  assert.deepEqual(decodeNumbers("AAAA"), [0, 0, 0, 0]);
  assert.deepEqual(decodeNumbers("CDgB"), [1, -1, 16]);
});

test("source paths read from src/ on, and a dependency by its package name", () => {
  assert.equal(cleanSource("../../home/claude/work/upstream-aster/node_modules/scheduler/cjs/scheduler.production.js"), "scheduler");
  assert.equal(cleanSource("../node_modules/@tauri-apps/api/core.js"), "@tauri-apps/api");
  assert.equal(cleanSource("../../b32src/src/input.ts"), "src/input.ts");
  assert.equal(cleanSource("src/App.tsx"), "src/App.tsx");
  assert.equal(cleanSource("C:\\build\\src\\views\\Library.tsx"), "src/views/Library.tsx");
});

test("a table is built from a source map: an entry each time the source or line changes", () => {
  // Two packed lines. Line 1: col 0 -> a.ts line 1, col 5 -> a.ts line 1 (same, no entry), col 7 -> b.ts line 3.
  // Line 2: col 2 -> b.ts line 4.
  const code = "abcdefghijklmnop\nqrstuv";
  const mappings = "AAAA,KAAA,ECEA;EACA";
  const table = sitesFromMap(code, { sources: ["../src/a.ts", "../src/b.ts"], mappings });
  assert.deepEqual(table.sources, ["src/a.ts", "src/b.ts"]);
  assert.deepEqual(table.entries, [{ offset: 0, source: 0, line: 1 }, { offset: 7, source: 1, line: 3 }, { offset: 19, source: 1, line: 4 }]);
  assert.equal(lookupSite(table, 5), "src/a.ts:1");
  assert.equal(lookupSite(table, 18), "src/b.ts:3");
});

test("the [motion] line carries move_ms and ready_ms when known, and a source path in src", () => {
  const line = moveLine({ kind: "page", page: "emulation", pressMs: 240, firstMs: 12, moveMs: 8, readyMs: 180, frames: 40, durMs: 330, fps: 118,
    hz: 120, worstMs: 9, over17: 0, over25: 0, longMs: 60, blame: "D", scriptMs: 40, renderMs: 4, forcedMs: 0, src: "src/input.ts:1254" });
  assert.match(line, /^\[motion\] kind=page page=emulation press_ms=240 first_ms=12 move_ms=8 ready_ms=180 frames=40 /);
  assert.match(line, / src=src\/input\.ts:1254$/);
  const old = moveLine({ kind: "sheet", page: "home", pressMs: null, firstMs: 3, frames: 10, durMs: 80, fps: 118, hz: 120, worstMs: 9, over17: 0, over25: 0 });
  assert.ok(!old.includes("move_ms") && !old.includes("ready_ms"), "nothing new when the probe didn't measure it");
  assert.equal(cleanSite("@tauri-apps/api:12"), "@tauri-apps/api:12");
  assert.equal(cleanSite("a b?c"), "a-b-c");
});

test("the first movement is the first frame whose look differs from the start", () => {
  assert.equal(firstMovement([{ at: 10, look: "1|none" }, { at: 18, look: "1|none" }, { at: 26, look: "0.98|none" }], "1|none"), 26);
  assert.equal(firstMovement([{ at: 10, look: "1|none" }], "1|none"), null);
});

test("guards: tabs learn a page change in a transition, kept-alive tabs are memo, and the build names sources", () => {
  const app = read("../../App.tsx");
  assert.match(app, /const settled = useSettledView\(view, viewActive\);/);
  assert.match(app, /<LibraryTab active=\{on\("emulation"\)\} emulation \/>/);
  assert.match(app, /<StreamingTab active=\{selected && on\("streaming"\)\}/);
  for (const tab of ["CoreMusicTab", "SpotifyTab", "YouTubeMusicTab", "StreamingTab", "JarvisTab", "FriendsTab"]) {
    assert.match(app, new RegExp(`default: memo\\(module\\.${tab}\\)`), `${tab} is memo`);
  }
  assert.match(app, /const CoreViewsLayer = memo\(CoreViews\);/);
  assert.match(app, /<CoreViewsLayer view=\{view\} active=\{settled\.tabsActive && settled\.shown === view\}/);
  const views = read("../CoreViews.tsx");
  assert.match(views, /default: memo\(module\.ClubTab\)/);
  assert.match(views, /default: memo\(module\.StoreTab\)/);
  const settle = read("./settle.ts");
  assert.match(settle, /const shown = useDeferredValue\(view\);/);
  assert.match(settle, /const tabsActive = useDeferredValue\(viewActive\);/);
  const bar = read("../shell/libraryBar.tsx");
  assert.match(bar, /startTransition\(\(\) => \{\n\s+setLead\(null\);\n\s+latest\.current\(next\);\n\s+\}\);/, "the lead goes in the same transition as the grid");
  const trailer = read("../../views/CinemaExtras.tsx");
  assert.match(trailer, /const holding = !active && canHold && \(covered \|\| heldLatch\);/);
  assert.match(trailer, /tell\("pauseVideo"\);/);
  assert.match(trailer, /if \(held\.current\) return; \/\/ Core 3\.3\.0: paused on purpose/);
  assert.match(trailer, /wanted === mounted && !holding;/, "the title's picture covers the paused player");
  const config = read("../../../vite.config.ts");
  assert.match(config, /coreMotionSites\(\)/);
  const plugin = read("../../../vite-motion-sites.ts");
  assert.match(plugin, /sourcemap: "hidden"/);
  assert.match(plugin, /fs\.rm\(join\(outDir, file\)/, "no source map is shipped");
});

test("tabOn: a tab is on only when it is the store's page, the page the tabs show, and nothing covers it", async () => {
  const { tabOn } = await import("./settle.ts");
  assert.equal(tabOn("library", "library", "library", true), true);
  assert.equal(tabOn("library", "emulation", "library", true), false, "the tab being left stops at once");
  assert.equal(tabOn("emulation", "emulation", "library", true), false, "the tab being opened waits for its render");
  assert.equal(tabOn("library", "library", "library", false), false);
});
