// Core 2.4.0 (2.3.0 tour, "games not downloaded are not free to be different shapes"): a tile takes the shape of the art
// it shows. Its predicted shape (portrait for clean art, the console's box otherwise) gives way to the picture's own when
// they differ by more than 6%, so no tile shows blurred bars.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { shapeOf } from "./tileShape.ts";

test("the predicted shape stays when the picture matches", () => {
  assert.equal(shapeOf(2 / 3, undefined), 2 / 3);
  assert.equal(shapeOf(2 / 3, .68), 2 / 3);
});

test("a square DS scan in a portrait prediction takes its own square shape", () => {
  assert.equal(shapeOf(2 / 3, .98), .98);
});

test("emulation tiles are no longer all forced portrait", () => {
  const covers = readFileSync(new URL("../../emulationCovers.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.ok(!covers.includes("coreBoxPortrait()) return PORTRAIT_ASPECT"));
  assert.match(covers, /export function tileAspect/);
  const library = readFileSync(new URL("../../views/Library.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(library, /aspect=\{original \? tileAspect\(aspects, x\.game\)/);
});
