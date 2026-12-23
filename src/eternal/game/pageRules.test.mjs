// Core 3.0.0 (review B1): the trailers row is always reachable with Down, and the game page has no row of cards under
// its buttons any more (review L2).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { downIntoLastRow } from "./pageRules.ts";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("Down steps into the last row when it scrolls to the page's end", () => {
  assert.equal(downIntoLastRow({ direction: 1, zone: "actions", at: 0, target: 0, end: 0 }), true, "a page that doesn't scroll");
  assert.equal(downIntoLastRow({ direction: 1, zone: "reading", at: 200, target: 420, end: 420 }), true);
  assert.equal(downIntoLastRow({ direction: 1, zone: "reading", at: 420, target: 420, end: 420 }), true, "already at the end");
  assert.equal(downIntoLastRow({ direction: 1, zone: "shots", at: 420, target: 420, end: 420 }), true, "stays in the row");
});

test("Down halfway down a long page still reads first, and Up never jumps into the row", () => {
  assert.equal(downIntoLastRow({ direction: 1, zone: "actions", at: 0, target: 300, end: 900 }), false);
  assert.equal(downIntoLastRow({ direction: -1, zone: "reading", at: 900, target: 600, end: 900 }), false);
});

test("the game page uses the rule and draws no card row under its buttons", () => {
  const details = source("../../views/Details.tsx");
  assert.match(details, /downIntoLastRow\(/);
  assert.doesNotMatch(details, /LeftOffRow|useLeftOffCards|zone === "core"/);
  const leftOff = source("./leftOff.tsx");
  assert.doesNotMatch(leftOff, /t\("Latest achievement"\)/);
  assert.match(source("./options.tsx"), /useWalkthroughRow\(/, "Walkthrough moved into X Options");
});

test("the trailers row keeps about 72 px under it, tiles load black, tags are plain text", () => {
  const css = source("./leftOff.css");
  assert.match(css, /--shots-footer: max\(0rem, calc\(4\.5rem - var\(--shot-padding\)\)\)/, 'tiles end 72 px above the edge');
  assert.match(css, /\.details \.shot \{[^}]*background: #000/);
  assert.match(css, /\.details-tags span \{[^}]*background: none/);
  assert.doesNotMatch(css, /\.core-leftoff-card/);
});
