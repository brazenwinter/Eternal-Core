// Core 2.4.0: clean art is looked up by the plain English title.
import assert from "node:assert/strict";
import test from "node:test";
import { artTitles, plainTitle } from "./plainTitle.ts";

test("region, revision, disc tags and file types go", () => {
  assert.equal(plainTitle("Pokemon - Black Version (USA, Europe) (NDSi Enhanced).nds"), "Pokemon Black Version");
  assert.equal(plainTitle("Final Fantasy VII (Disc 1) [!]"), "Final Fantasy VII");
  assert.equal(plainTitle("Super Mario World (Rev 1)"), "Super Mario World");
  assert.equal(plainTitle("Bleach DS"), "Bleach DS");
});

test("a trailing article moves to the front", () => {
  assert.equal(plainTitle("Legend of Zelda, The - A Link to the Past (USA)"), "The Legend of Zelda A Link to the Past");
});

test("the file name is a second try, without repeats", () => {
  assert.deepEqual(artTitles("BLEACH DS 5", "Bleach - Dark Souls (Europe).nds"), ["BLEACH DS 5", "Bleach Dark Souls"]);
  assert.deepEqual(artTitles("Sonic Rush (USA)"), ["Sonic Rush"]);
});
