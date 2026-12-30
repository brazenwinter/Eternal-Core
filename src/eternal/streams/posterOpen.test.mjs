// Core 3.5.0 (drawing 56 T34Stremio, his 3.4.0 tour notes 23 and 35). Run with: node --test src/eternal/streams/posterOpen.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const css = read("./poster-open.css");
const hook = read("./posterOpen.ts");
const tab = read("../../views/StreamingTab.tsx");

test("the wide picture is fetched when the poster is focused, not after the quarter second, and the neighbours load ahead", () => {
  assert.match(hook, /const ready = wideReady\(wide, logo\); \/\/ fetched now/);
  assert.match(hook, /export function warmWide/);
  // Core 4.0.0 (tour item 16): a row's focusedId is "" unless he's in it and the page takes input (rowFocus), so the
  // neighbours load only then, as `active &&` did before.
  assert.match(tab, /useWarmNeighbours\(!history, focusedId, group, items\)/);
  assert.match(tab, /useWarmNeighbours\(true, focusedId, group, items\)/);
});

test("it opens and closes the same way: the window stays mounted while it closes", () => {
  assert.match(hook, /setOpen\(false\);\n\s+const timer = window\.setTimeout\(\(\) => setUrl\(null\), CLOSE_MS\)/);
  assert.match(tab, /data-open=\{opened \|\| undefined\}/);
  assert.match(tab, /opened \? " is-open" : wide \? " is-closing" : ""/);
});

test("the drawing's timings, transforms and opacity only", () => {
  assert.match(css, /\.core-open-pic \{[^}]*transform: scaleX\(\.375\); opacity: 0;[^}]*transition: transform 360ms var\(--core-open-ease\), opacity 60ms 360ms/);
  assert.match(css, /\.core-open\[data-open\] \.core-open-pic \{ transform: none; opacity: 1;\n\s+transition: opacity 60ms var\(--core-open-fade\), transform 360ms 60ms/);
  assert.match(css, /--core-open-ease: cubic-bezier\(\.16, 1, \.3, 1\)/);
  assert.match(css, /\.cinema-card\.is-open \.cinema-poster \{ opacity: 0; transition: opacity 220ms/);
  assert.match(css, /\.cinema-card\.is-closing \.cinema-poster \{ transition: opacity 240ms 180ms/);
  assert.match(css, /opacity 340ms 160ms/);
  assert.match(css, /transition: transform 420ms var\(--core-open-ease\)/);
  const transitioned = [...css.matchAll(/transition:([^;]+);/g)].flatMap((m) => m[1].split(",").map((part) => part.trim().split(/\s+/)[0]));
  assert.deepEqual([...new Set(transitioned)].sort(), ["opacity", "transform"]);
  assert.doesNotMatch(css, /:has\(/);
});

test("the outline never disappears and the logo never stretches: both sit outside the growing picture", () => {
  assert.match(tab, /<\/span>\n\s+<span className="core-open-ring" \/>\n\s+\{safeMediaUrl\(item\.meta\.logo\)/);
  assert.match(css, /\.core-open\[data-open\] \.core-open-ring \{ transform: none; opacity: 1;/);
  assert.match(css, /--core-poster-r: 1rem/);
});

test("Top 10 rows follow the focus to number 10 (note 35)", () => {
  assert.match(tab, /className=\{"core-top10-cell" \+ \(openId === id \? " is-open" : ""\) \+ \(here \? " is-focused" : ""\)\}/);
  const rail = read("../../components/ShelfRail.tsx");
  assert.match(rail, /querySelector<HTMLElement>\(":scope > \.is-focused"\)/, "the row looks for the focused child of its track");
});

test("Continue watching in Core's look: the wide card, one line under it, no count beside the row (notes 21, 22, 25)", () => {
  assert.match(tab, /cw && progress \? <ContinueCard meta=\{item\.meta\}/);
  assert.match(tab, /className="core-scw-line">\{cardLine\(/);
  const card = read("./continue-card.css");
  assert.match(card, /flex-basis: calc\(var\(--shelf-slot\) \* 1\.856\)/);
  assert.match(card, /aspect-ratio: 16 \/ 9; border-radius: 1rem/);
});
