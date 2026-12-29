// Core 2.3.0 shell: the Library bar's scroll, the game page's Options sheet, hold A to close fully, Home's red line.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { centredScroll } from "./eternal/shell/libraryBarRules.ts";
import { sheetBox } from "./eternal/game/sheetBox.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the Library bar centres the tab you're on, inside the row's range", () => {
  assert.equal(centredScroll(900, 100, 800, 2000), 550);
  assert.equal(centredScroll(40, 100, 800, 2000), 0, "never before the start");
  assert.equal(centredScroll(1900, 100, 800, 2000), 1200, "never past the end");
  assert.equal(centredScroll(300, 100, 800, 600), 0, "a row that fits doesn't scroll");
});

test("Options sits 2 rem right of the text, to the trailers' right edge, 16 px above them (1080p)", () => {
  const box = sheetBox(1096, { left: 104, right: 1816, top: 800 }, { width: 1920, height: 1080 }, 16);
  assert.deepEqual(box, { left: 1128, right: 104, bottom: 296, narrow: false });
  const wide = sheetBox(1600, { left: 104, right: 1816, top: 800 }, { width: 1920, height: 1080 }, 16);
  assert.equal(1920 - wide.right - wide.left, 36 * 16, "kept at least 36 rem wide when the text runs far right");
  const none = sheetBox(1096, null, { width: 1920, height: 1080 }, 16);
  assert.equal(none.bottom, null, "no trailers: Core's own foot");
  assert.equal(none.right, 104);
});

test("Options slides in from the right in 300 ms on Core's curve, out in 200 ms, and X opens it on the game page", () => {
  const options = read("./eternal/game/options.tsx");
  assert.match(options, /initial: reduced \? false as const : \{ x: "100%", opacity: 0 \}/);
  // 3.0.0 (M3): on the motion tokens, move (320 ms) on the out curve in, base (200 ms) on the in curve out.
  assert.match(options, /duration: reduced \? 0 : SEC\.move, ease: CURVE\.out/);
  assert.match(options, /duration: reduced \? 0 : SEC\.base, ease: CURVE\.in/);
  assert.match(read("./components/GameQuickMenu.tsx"), /coreSheetMotion\(!!reduced\)/);
  assert.match(read("./eternal/game/options.css"), /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  // 2.4.0 (build/2.4-blank): X is Options for the focused row (the trailers row), else the game's.
  // 3.0.0 (review L2): the row of cards under the buttons is gone, so no "core" zone any more.
  const details = read("./views/Details.tsx");
  const x = details.slice(details.indexOf('case "x":'), details.indexOf('case "lt":'));
  assert.doesNotMatch(x, /zone === "core"/);
  assert.match(x, /zone === "shots" && game\)/);
  assert.match(x, /if \(coreFive && game\) return openGameMenu\(game\);/);
});

test("hold A for one second on every Close closes fully; a tap keeps the Close's own press", () => {
  const helper = read("./eternal/resume/closeFully.tsx");
  assert.match(helper, /export const CLOSE_FULLY_MS = CONFIRM_MS;/); // 2.4.0: the map's 1 s hold to confirm
  assert.match(helper, /closeGame\(id, \{ fully: true \}\)/);
  for (const file of ["./views/Details.tsx", "./components/QuickMenu.tsx", "./eternal/controlCenter/slotPanels.tsx"]) {
    assert.match(read(file), /useHoldToCloseFully\(/, file);
  }
});

test("Home: a suspended game opens its page, and its rail cover wears a red line, not a moon", () => {
  const home = read("./views/Home.tsx");
  assert.doesNotMatch(home, /resumeFromHome/);
  assert.match(home, /\[\["a", "Open"\], \["x", "Game options"\]/);
  assert.doesNotMatch(read("./components/Cover.tsx"), /CoverMoon/);
  assert.match(read("./eternal/theme.css"), /\.cover\.core-is-suspended \.cover-frame::before \{ opacity: 1; background: var\(--core-crimson, #E0314A\); \}/);
});

test("the Library bar: no FLIP, one pill, names fold in a grid, counts by the grid", () => {
  const ribbon = read("./components/FilterRibbon.tsx");
  assert.match(ribbon, /if \(!list \|\| !from \|\| core\.on\) return;/);
  assert.match(ribbon, /item\.count != null && !core\.on/);
  const library = read("./views/Library.tsx");
  assert.match(library, /coreBar=\{coreBar\}/);
  assert.match(library, /if \(coreBar\) return barLead\.step\(f, d\);/);
  const css = read("./eternal/shell/libraryBar.css");
  assert.match(css, /core-tab-names-off/);
  assert.match(css, /height: 3\.375rem/);
});
