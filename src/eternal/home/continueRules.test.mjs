// Run with: node --experimental-strip-types --test src/eternal/home/continueRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { continueList, leftText, progressOf, shelfLabel } from "./continueRules.ts";

const meta = (id, type = "series") => ({ id, type, name: id.toUpperCase() });

test("Continue watching: newest first, one per title, finished ones left out", () => {
  const history = [
    { meta: meta("a"), videoId: "a:1:2", videoTitle: "S1 E2", position: 600, duration: 2400, updated: 100 },
    { meta: meta("b", "movie"), videoId: "b", videoTitle: "B", position: 5900, duration: 6000, updated: 300 },
    { meta: meta("a"), videoId: "a:1:1", videoTitle: "S1 E1", position: 10, duration: 2400, updated: 50 },
  ];
  const account = [
    { id: "c", type: "movie", name: "C", videoId: "c", position: 1200, duration: 6000, lastWatched: new Date(200).toISOString() },
    { id: "d", type: "movie", name: "D", videoId: "d", position: 5998, duration: 6000, lastWatched: new Date(400).toISOString() },
    { id: "e", type: "movie", name: "E" },
  ];
  const list = continueList(history, account);
  assert.deepEqual(list.map((entry) => entry.meta.id), ["c", "a"]);
  assert.equal(list[1].videoId, "a:1:2");
  assert.equal(continueList(history, account, 1).length, 1);
  assert.deepEqual(continueList([], []), []);
});

test("time left and progress", () => {
  assert.deepEqual(leftText({ position: 600, duration: 2400 }), { h: 0, m: 30 });
  assert.deepEqual(leftText({ position: 0, duration: 3900 }), { h: 1, m: 5 });
  assert.equal(progressOf({ position: 600, duration: 2400 }), 0.25);
  assert.equal(progressOf({ position: 5, duration: 0 }), 0);
});

test("Home's own row: Quick Resume for a suspended game, no label otherwise (2.5.0)", () => {
  assert.equal(shelfLabel(true), "Quick Resume");
  assert.equal(shelfLabel(false), null);
});

// 3.0.0 (2.5.0 tour, review L3): back to 2.4.0's Continue watching: a peek at rest, Holiday picks first, the row rises
// from the bottom and sinks back, and Home's shelf and hero never move for it.
test("Continue watching is 2.4.0's again (3.0.0)", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const home = read("../../views/Home.tsx");
  assert.match(home, /return corePicksDown\(\) \|\| coreContinueDown\(\) \|\| "edge";/);
  const css = read("./continue.css");
  assert.match(css, /\.core-cw-peek \{ position: fixed;[^}]*right: 4\.5rem; bottom: (?:1\.4rem|calc\(1\.4rem \+ var\(--core-np-strip-room, 0rem\)\));/);
  assert.match(css, /@keyframes core-cw-rise/);
  assert.match(css, /@keyframes core-cw-sink/);
  assert.doesNotMatch(css, /core-home-cw|--home-shelf-bottom/, "the shelf and the hero never move for it");
  const row = read("./continueWatching.tsx");
  assert.match(row, /className="core-cw-peek"/);
  assert.match(row, /case "up": return close\(\);/);
  assert.match(read("../motion/canon.tsx"), /case "down": if \(!repeat && coreContinueDown\(\)\) \{ close\(\); return; \} return "edge";/);
});
