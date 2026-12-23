// Run with: node --test src/eternal/controlCenter/cc25.test.mjs
// Core 2.5.0, the Control Center (his 2.4.0 tour, signed off 22 Dec): the small rules, and checks that read source text.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { frameRateLine, playsIn, upNextRows } from "./cc25.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n"); // Windows checkouts have CRLF

test("a steady frame rate draws a line across the middle, not a full band", () => {
  const path = frameRateLine([60, 60, 60, 60]);
  assert.ok(path.startsWith("M0.0,29.0"), path);
  assert.ok(path.endsWith("682.0,29.0"), path);
  const dip = frameRateLine([60, 60, 30, 60]);
  assert.match(dip, / L454\.7,54\.0 /, "a dip past the band is held at its foot");
  assert.equal(frameRateLine([60]), null);
});

test("the graph is a line only, scaled around the middle", () => {
  const panel = read("./slotPanels.tsx");
  const graph = panel.slice(panel.indexOf("function Graph"), panel.indexOf("function NowPlayingPanel"));
  assert.ok(graph.includes("frameRateLine"));
  assert.ok(!graph.includes("Z`"), "no filled area under the line");
});

test("Up next lists five, the first saying when it plays", () => {
  const list = Array.from({ length: 8 }, (_, at) => ({ id: `e${at + 6}`, title: `Episode ${at + 6}` }));
  const rows = upNextRows(list, "4 min");
  assert.equal(rows.length, 5);
  assert.equal(rows[0].lead, "Next · plays in 4 min");
  assert.equal(rows[1].lead, undefined);
  assert.equal(upNextRows(list, null)[0].lead, "Next · plays when this ends");
  assert.equal(playsIn(100, 340), "4 min");
  assert.equal(playsIn(300, 340), "40 s");
  assert.equal(playsIn(null, 340), null);
});

test("Now Playing's extended view fits at 1280 × 720: shorter top, total time on its own line, the left column scrolls", () => {
  const panel = read("./slotPanels.tsx");
  const np = panel.slice(panel.indexOf("function NowPlayingPanel"));
  assert.ok(np.includes("const leftCol = useKeepInView(focus)"), "the left column keeps the focused row in view");
  assert.match(np, /\{time\} in all/);
  assert.match(np, /\{clock\} this session · Started \{time\}/);
  const css = read("./widgets25.css");
  assert.match(css, /\.core-np-panel \.core-np-x \.core-xr-grid\.is-one \.core-xr \{ min-height: 3\.5rem;/);
});

test("Lossless Scaling's button left the bottom row (frame generation stays a Now Playing tile)", () => {
  const menu = read("../../components/QuickMenu.tsx");
  assert.ok(!menu.includes("useLosslessQuickItem"), "no Lossless Scaling quick item");
  assert.ok(read("./perfTiles.tsx").includes('label: "Frame generation"'));
});

test("dead tiles are left out, so the grid closes up", () => {
  const tiles = read("./perfTiles.tsx");
  assert.match(tiles, /id: "quality".*hidden: !state\?\.installed/);
  assert.match(tiles, /value: t\("Not yet"\), disabled: true, hidden: true/);
  assert.match(tiles, /return shownTiles\(\[/);
});
