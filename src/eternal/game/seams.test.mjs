// Core 2.4.0 code clean-up: the game page reaches Forge and Core Control through plain imports, so a renamed export fails
// the build instead of quietly turning a button into a "not in this build" toast.
import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the game page's Forge and Controller buttons import their pages directly", () => {
  const tiles = source("./GameTiles.tsx");
  assert.match(tiles, /import \{ openForge \} from "\.\.\/forge\/tile";/);
  assert.match(tiles, /import \{ openControlFor \} from "\.\.\/control\/tile";/);
  assert.doesNotMatch(tiles, /import\.meta\.glob|isn't in this build/);
  assert.equal(existsSync(new URL("./tiles.ts", import.meta.url)), false, "the lazy loader is gone");
});
