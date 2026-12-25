// Run with: node --test src/eternal/controlCenter/playerDpad.test.mjs
// Core 3.3.0 (M2, decided 25 Dec): the Player widget's compact card, left and right skip songs; long items keep 10 s.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { dpadLabels, dpadMode, LONG_SECONDS } from "./playerDpad.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("songs skip; videos, episodes and anything over 20 minutes seek 10 s", () => {
  assert.equal(dpadMode({ duration: 214 }), "skip");
  assert.equal(dpadMode({ duration: 0 }), "skip");
  assert.equal(dpadMode({}), "skip");
  assert.equal(dpadMode({ duration: LONG_SECONDS }), "skip");
  assert.equal(dpadMode({ duration: LONG_SECONDS + 1 }), "seek");
  assert.equal(dpadMode({ episode: true, duration: 600 }), "seek");
  assert.equal(dpadMode({ video: true }), "seek");
  assert.deepEqual(dpadLabels("skip"), { hint: "Previous / Next", back: "Previous", on: "Next" });
  assert.equal(dpadLabels("seek").hint, "10 s");
});

test("the compact card seeks only where the item is long, and skips otherwise", () => {
  const card = read("./player.tsx");
  assert.ok(card.includes('const seeksMusic = !!player.seek && player.dpad === "seek";'));
  assert.ok(card.includes("if (seeksMusic) { player.seek!("));
  assert.ok(!card.includes("canSeekMusic"), "a song that can seek no longer seeks on left and right");
  const model = read("./playerModel.ts");
  assert.ok(model.includes("dpadMode({ episode: now.podcast || followsEpisode(now.videoId), duration: now.duration })"));
});
