// Core 3.2.0 (V3, join review): the starting screen names only the way a chain is opening. Run with:
// node --test src/eternal/streams/startingWay.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

test("a player opened outside a chain clears the starting screen's way (no stale service or add-on)", () => {
  const source = readFileSync(new URL("./useNextEpisode.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(source, /playerStarted\(url: string, torrent: boolean\) \{\n(?:\s*(?:playingUrl|clips)\.current.*\n)*\s*const current = chain\.current;\n(\s*\/\/.*\n)*\s*if \(!current\) \{ setStartingWay\(null\); return; \}/);
});
