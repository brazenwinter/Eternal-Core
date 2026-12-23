import assert from "node:assert/strict";
import test from "node:test";
import { customizeLayout, cycleValue, gridMove } from "./eternal/game/customizeRules.ts";

test("a value button moves to the next choice and wraps", () => {
  assert.equal(cycleValue([20, 40, 50, 60, 80, 100], 40), 50);
  assert.equal(cycleValue([20, 40, 50, 60, 80, 100], 100), 20);
  assert.equal(cycleValue([500, 1000, 1700, 3000, 5000], 1234), 1700);
  assert.equal(cycleValue([], 7), 7);
});

// Core 2.5.0 (2.4.0 tour): Artwork, Launch curtain, Theme music. Artwork: 0, 1, 2 (one to a line). Curtain: 3, 4 / 5, 6
// (two to a line). Theme: 7, 8 / 9, 10. Built by the page's own helper.
const page = customizeLayout([[0, 1, 2], [3, 4, 5, 6], [7, 8, 9, 10]], true);

test("one order everywhere: Artwork, Launch curtain, Theme music, each column with its preview on top", async () => {
  const { CUSTOMIZE_COLUMNS } = await import("./eternal/game/customizeRules.ts");
  assert.deepEqual([...CUSTOMIZE_COLUMNS], ["Artwork", "Launch curtain", "Theme music"]);
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("./eternal/game/CustomizePage.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const heads = [...source.matchAll(/<h2 className="core-cz-head">\{t\("([^"]+)"\)\}/g)].map((match) => match[1]);
  assert.deepEqual(heads, ["Artwork", "Launch curtain", "Theme music"]);
  const parts = [...source.matchAll(/<CustomizePreview part="(\w+)"/g)].map((match) => match[1]);
  assert.deepEqual(parts, ["art", "curtain", "music"]);
  assert.ok(source.indexOf('part="art"') < source.indexOf(">{t(\"Artwork\")}"), "the preview sits at the column's top");
});

test("the theme preview's callbacks are stable (no stop and start on every redraw), and it plays on a short rest", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("./eternal/game/CustomizePage.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(source, /<GameThemePreview track=\{theme\} active=\{active\} onStop=\{stopPreview\} onFailure=\{previewFailed\} \/>/);
  assert.match(source, /const stopPreview = useCallback\(/);
  assert.match(source, /const previewFailed = useCallback\(/);
  assert.match(source, /setTimeout\(\(\) => setPreview\(true\), HOME_THEME_DWELL_MS\)/);
  assert.match(source, /\[core:customize\] theme preview playing/);
});

test("the D-pad walks the three columns", () => {
  assert.equal(gridMove(page, 0, "down"), 1);
  assert.equal(gridMove(page, 2, "down"), 2);
  assert.equal(gridMove(page, 0, "up"), 0);
  assert.equal(gridMove(page, 0, "right"), 3);
  assert.equal(gridMove(page, 2, "right"), 5);
  assert.equal(gridMove(page, 3, "right"), 4);
  assert.equal(gridMove(page, 4, "right"), 7);
  assert.equal(gridMove(page, 7, "left"), 4);
  assert.equal(gridMove(page, 3, "left"), 0);
  assert.equal(gridMove(page, 10, "right"), 10);
  assert.equal(gridMove(page, 4, "down"), 6);
});

test("a column with a single tile still takes the focus", () => {
  const empty = [{ ids: [0, 1, 2], perLine: 1 }, { ids: [3], perLine: 1 }, { ids: [4, 5], perLine: 2 }];
  assert.equal(gridMove(empty, 2, "right"), 3);
  assert.equal(gridMove(empty, 3, "right"), 4);
});

test("the launch curtain's four tiles move every way, with or without a theme (2.2.0 tour)", () => {
  for (const theme of [true, false]) {
    const layout = theme ? page : customizeLayout([[0, 1, 2], [3, 4, 5, 6], [7]], false);
    const [on, logo, lifts, more] = layout[1].ids;
    assert.equal(gridMove(layout, on, "right"), logo);
    assert.equal(gridMove(layout, on, "down"), lifts);
    assert.equal(gridMove(layout, logo, "down"), more);
    assert.equal(gridMove(layout, lifts, "right"), more);
    assert.equal(gridMove(layout, more, "left"), lifts);
    assert.equal(gridMove(layout, more, "up"), logo);
  }
});

test("without a track the Theme music column is one tile to a line", () => {
  const layout = customizeLayout([[0, 1, 2], [3, 4, 5, 6], [7]], false);
  assert.deepEqual(layout.map((column) => column.perLine), [1, 2, 1]);
  assert.equal(gridMove(layout, 4, "right"), 7);
});

// Core 2.4.0: Apply to the whole series, Back to default, undo.
import { artUndoable, defaultEntry, differsFromDefault, seriesCopy, seriesMates, withEntries } from "./eternal/game/customizeRules.ts";

test("the series is the shared collection with the most games, never the game itself, never an umbrella", () => {
  const collections = new Map([
    ["a", ["Halo", "LEGO"]], ["b", ["Halo"]], ["c", ["halo"]], ["d", ["LEGO"]], ["e", ["LEGO"]], ["f", ["LEGO"]], ["g", undefined],
  ]);
  assert.deepEqual(seriesMates("a", collections), { name: "Halo", ids: ["b", "c"] });
  assert.equal(seriesMates("g", collections), null);
  assert.equal(seriesMates("d", collections), null);
});

test("the series gets the theme and the curtain's choices, never a downloaded file or the game's own art", () => {
  const copy = seriesCopy({ theme: { src: "https://youtu.be/x", volume: 60 }, curtain: { finishDelay: 3000, background: "C:/a.png", logoX: 4, showLogo: false } });
  assert.deepEqual(copy, { theme: { src: "https://youtu.be/x", volume: 60 }, curtain: { finishDelay: 3000, showLogo: false } });
  assert.deepEqual(seriesCopy({ theme: { src: "C:/themes/a.opus", downloaded: true } }), {});
  assert.deepEqual(seriesCopy(undefined), {});
});

test("back to default keeps the chosen track with its values reset, and drops the curtain", () => {
  assert.deepEqual(defaultEntry({ theme: { src: "x", title: "T", volume: 80, start: 10, enabled: false }, curtain: { hidden: true } }), { theme: { src: "x", title: "T" } });
  assert.deepEqual(defaultEntry(undefined), {});
  assert.equal(differsFromDefault({ theme: { src: "x", volume: 50 } }, {}), false);
  assert.equal(differsFromDefault({ theme: { src: "x", volume: 80 } }, {}), true);
  assert.equal(differsFromDefault(undefined, { hero: "https://a/b.png" }), true);
  assert.equal(differsFromDefault({ curtain: { finishDelay: undefined } }, {}), false);
});

test("only a web picture or the store's art can come back after an undo", () => {
  assert.equal(artUndoable(null), true);
  assert.equal(artUndoable("https://cdn/x.png"), true);
  assert.equal(artUndoable("C:/Users/v/AppData/Local/Aster/art/x.png"), false);
});

test("an undo writes the old entries back and removes the ones that had none", () => {
  assert.deepEqual(withEntries({ a: 1, b: 2 }, { a: undefined, c: 3 }), { b: 2, c: 3 });
});

// 3.0.0 (2.5.0 tour, review L4): each name shows once.
test("Customization says each thing once", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("./eternal/game/CustomizePage.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.doesNotMatch(source, /<figcaption>\{t\("(Launch curtain|Theme music)"\)\}<\/figcaption>/, "no caption repeats its heading");
  assert.doesNotMatch(source, /Rest here to hear it/, "one help line");
  assert.equal((source.match(/Rest on a tile here and a few seconds of the track play\./g) ?? []).length, 1);
  assert.match(source, /id: "theme-on", column: 2, label: t\("Plays"\)/);
  assert.match(source, /id: "curtain-on", column: 1, label: t\("Shown"\)/);
  assert.doesNotMatch(source, /from the start/, "the preview leaves volume and start to the tiles");
});
