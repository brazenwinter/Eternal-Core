// Core 3.4.0 (drawing 24). Run with: node --test src/eternal/streams/skipRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { clock, stripTimes, wantedTimes } from "./skipRules.ts";

test("five pictures, ten seconds apart, around where he'd land", () => {
  assert.deepEqual(stripTimes(4110, 7200), [4090, 4100, 4110, 4120, 4130]);
  assert.deepEqual(stripTimes(4113, 7200), [4090, 4100, 4110, 4120, 4130]);
  assert.deepEqual(stripTimes(4, 7200), [0, 10, 20]);
  assert.deepEqual(stripTimes(7195, 7200), [7180, 7190, 7200]);
});

test("nearest first; a 4K film only asks for the pictures next to him; known ones aren't asked again", () => {
  const times = [4090, 4100, 4110, 4120, 4130];
  assert.deepEqual(wantedTimes(times, 4110, false, new Set()), [4110, 4100, 4120, 4090, 4130]);
  assert.deepEqual(wantedTimes(times, 4110, true, new Set()), [4110, 4100, 4120]);
  assert.deepEqual(wantedTimes(times, 4110, false, new Set([4110, 4100])), [4120, 4090, 4130]);
});

test("times read as the drawing shows them", () => {
  assert.equal(clock(4110), "1:08:30");
  assert.equal(clock(510), "8:30");
  assert.equal(clock(-3), "0:00");
});

// Core 3.5.0 (his 3.4.0 tour 27, "slow to load").
import { readFileSync } from "node:fs";
import { nearestPicture, notNow, roughTimes, ROUGH_MAX } from "./skipRules.ts";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("a nearby picture shows at once; a rough set spreads over the film; passed or limited pictures are asked again later", () => {
  assert.equal(nearestPicture([3000, 4080, 4300], 4110), 4080);
  assert.equal(nearestPicture([3000], 4110), undefined, "nothing within a minute");
  assert.equal(roughTimes(60).length, 0);
  const times = roughTimes(7200);
  assert.equal(times.length, ROUGH_MAX);
  assert.ok(times.every((time) => time % 10 === 0 && time < 7200));
  assert.equal(roughTimes(1500).length, 5);
  assert.equal(notNow("dropped"), true);
  assert.equal(notNow("busy"), true);
  assert.equal(notNow("No picture"), false);
});

test("the strip tells Core what it still wants, and the player makes the rough set", () => {
  const strip = source("./skipStrip.tsx");
  assert.match(strip, /core\("stremio_skip_want", \{ times \}\)/);
  assert.match(strip, /core\("stremio_skip_want", \{ times: \[\] \}\)/, "a closed strip wants nothing");
  assert.match(strip, /rough: true/);
  assert.match(source("../../views/MpvPlayback.tsx"), /useRoughPictures\(\{ link: data\.url, duration, on: started && !failure && !skip/);
  const rust = source("../../../src-tauri/src/eternal/skip_preview.rs");
  assert.match(rust, /pub fn stremio_skip_want/);
  assert.doesNotMatch(rust, /log::\w+\(&format!\([^)]*link/, "the link is never logged");
});
