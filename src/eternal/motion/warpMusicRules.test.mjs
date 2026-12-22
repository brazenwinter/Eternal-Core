// Run with: node --experimental-strip-types --test src/eternal/motion/warpMusicRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { fadeLevel, WARP_FADE_MS, warpMusicChip, warpMusicHint, warpMusicMode, warpMusicShows } from "./warpMusicRules.ts";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the setting fades; each press of Y turns it round for this launch", () => {
  assert.equal(warpMusicMode(true, 0), "fade");
  assert.equal(warpMusicMode(true, 1), "keep");
  assert.equal(warpMusicMode(true, 2), "fade");
  assert.equal(warpMusicMode(false, 0), "keep");
  assert.equal(warpMusicMode(false, 1), "fade");
});

test("the card shows only for music that plays, with Warp on and no video in the middle", () => {
  assert.ok(warpMusicShows({ playing: true, pipActive: false, warpOn: true }));
  assert.ok(!warpMusicShows({ playing: false, pipActive: false, warpOn: true }));
  assert.ok(!warpMusicShows({ playing: true, pipActive: true, warpOn: true }));
  assert.ok(!warpMusicShows({ playing: true, pipActive: false, warpOn: false }));
});

test("the fade runs from the level it starts at down to silence", () => {
  assert.equal(fadeLevel(0), 1);
  assert.equal(fadeLevel(WARP_FADE_MS), 0);
  assert.equal(fadeLevel(WARP_FADE_MS * 2), 0);
  assert.ok(fadeLevel(WARP_FADE_MS / 2) < 0.5 && fadeLevel(WARP_FADE_MS / 2) > 0.1);
  assert.ok(fadeLevel(1000, 0.4) <= 0.4);
  for (let ms = 0; ms < WARP_FADE_MS; ms += 100) assert.ok(fadeLevel(ms + 100) <= fadeLevel(ms));
});

test("the card's words match the board", () => {
  assert.equal(warpMusicChip("fade", "fading"), "Fading out as the game starts");
  assert.equal(warpMusicChip("keep", "playing"), "Keeps playing into the game");
  assert.equal(warpMusicHint("fade"), "Keep the music");
  assert.equal(warpMusicHint("keep"), "Fade the music");
});

test("the setting is on by default, beside Warp", () => {
  assert.match(source("../settings.ts"), /warpFadeMusic: true,/);
  assert.match(source("./settingsRows.ts"), /Fade music while a game launches/);
});
