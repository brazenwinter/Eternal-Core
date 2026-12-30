// Core 4.0.0 (his 3.5.0 tour 28: Library tabs at 49 frames a second, Emulation at 90): the covers of the tabs either side are
// decoded ahead. Run with: node --test src/eternal/libraryTabs40.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { neighbourTabGames } from "./libraryAhead.ts";

const tabs = [{ games: ["a1", "a2", "a3"] }, { games: ["b1", "b2"] }, { games: ["c1", "c2", "c3", "c4"] }];

test("the next tab's first screen comes first, then the previous one's, each game once", () => {
  assert.deepEqual(neighbourTabGames(tabs, 1, 2), ["c1", "c2", "a1", "a2"]);
  assert.deepEqual(neighbourTabGames(tabs, 0, 2), ["b1", "b2", "c1", "c2"], "L1 from the first tab goes round to the last");
  assert.deepEqual(neighbourTabGames([{ games: ["x", "y"] }, { games: ["y", "z"] }], 0, 5), ["y", "z"], "a game in both is asked once");
  assert.deepEqual(neighbourTabGames(tabs.slice(0, 1), 0, 9), [], "one tab: nothing to load ahead");
  assert.deepEqual(neighbourTabGames(tabs, 1, 0), []);
});

test("the Library decodes them at the lowest priority, after the tab on screen has settled", () => {
  const library = readFileSync(new URL("../views/Library.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(library, /neighbourTabGames\(filters, f, screenful\)/);
  assert.match(library, /preloadImages\(ahead\.map\(\(entry\) => coverPreloadSrc\(entry, square, tileEdge\)\), Priority\.preload, "library-next"\)/);
  assert.match(library, /}, 500\);/, "after the tab's own slide and covers");
});
