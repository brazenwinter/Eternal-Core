// Run with: node --experimental-strip-types --test src/eternal/game/cleanArtRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { cleanCount, cleanLine, MISS_MS, needsAsk } from "./cleanArtRules.ts";

const BOX = "https://thumbnails.libretro.com/Nintendo - Super Nintendo Entertainment System/Named_Boxarts/x.png";
const CLEAN = "https://cdn2.steamgriddb.com/grid/abc.png";

test("clean art found is kept; a key brings scans and misses back to be asked (2.5.0)", () => {
  assert.equal(needsAsk(undefined, false, 0), true);
  assert.equal(needsAsk({ url: CLEAN, at: 0 }, true, 1e12), false);
  assert.equal(needsAsk({ url: BOX, at: 0 }, false, 1e12), false);
  assert.equal(needsAsk({ url: BOX, at: 0 }, true, 1), true);
  assert.equal(needsAsk({ url: BOX, at: 0, keyed: true }, true, 1e12), false);
  assert.equal(needsAsk({ url: "", at: 0, keyed: true }, true, MISS_MS - 1), false);
  assert.equal(needsAsk({ url: "", at: 0, keyed: true }, true, MISS_MS), true);
  assert.equal(needsAsk({ url: "", at: 0 }, true, 5), true);
});

test("the log counts clean art among the games asked about, and never names the key", () => {
  const saved = { a: { url: CLEAN, at: 0 }, b: { url: BOX, at: 0 }, c: { url: "", at: 0 } };
  const count = cleanCount(["a", "b", "c", "d"], saved);
  assert.deepEqual(count, { clean: 1, of: 4 });
  assert.equal(cleanLine(count, true), "[core:boxart] clean art for 1 of 4 (SteamGridDB key: yes)");
  assert.equal(cleanLine({ clean: 0, of: 2 }, false), "[core:boxart] clean art for 0 of 2 (SteamGridDB key: no)");
});
