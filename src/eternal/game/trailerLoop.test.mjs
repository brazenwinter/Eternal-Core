// Core 3.5.0 (his 3.4.0 tour 8): the background trailer carries its sound, and both tracks loop together.
// Run with: node --test src/eternal/game/trailerLoop.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loopPlan, passWindow, soundStartChunk } from "./trailerLoop.ts";
import { countsAsOtherSound, trailerSoundStep } from "./trailerSound.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("every pass of the loop sits at the same place and window in both tracks", () => {
  const loop = loopPlan(150.4, 5);
  assert.deepEqual(loop, { from: 5, length: 145.4 });
  assert.deepEqual(passWindow(loop, 0), { offset: -5, start: 0, end: 145.4 });
  const second = passWindow(loop, 1);
  assert.equal(second.start, 145.4);
  assert.equal(second.offset, 140.4, "the start chunk (5 s in) lands where the first pass ended");
  assert.equal(loopPlan(20, 0).length, 20);
  assert.equal(loopPlan(0.2, 6).from, 0, "a trailer too short to skip into starts at its start");
});

test("the sound starts a chunk early so it already covers the picture's first frame", () => {
  assert.equal(soundStartChunk(5, 5), 0);
  assert.equal(soundStartChunk(10, 2), 4);
  assert.equal(soundStartChunk(0, 2), 0);
  assert.equal(soundStartChunk(5, 0), 0);
});

test("the game's theme and the soundtrack never count as other sound; the trailer looks again when sound stops", () => {
  const playing = { self: false, paused: false, muted: false, volume: 1, theme: false, soundtrack: false };
  assert.equal(countsAsOtherSound(playing), true);
  assert.equal(countsAsOtherSound({ ...playing, theme: true }), false);
  assert.equal(countsAsOtherSound({ ...playing, soundtrack: true }), false);
  assert.equal(countsAsOtherSound({ ...playing, self: true }), false);
  assert.equal(countsAsOtherSound({ ...playing, muted: true }), false);
  assert.equal(countsAsOtherSound({ ...playing, paused: true }), false);
  const base = { sounding: false, claiming: false, others: false, now: 10_000, retryAt: 0 };
  assert.equal(trailerSoundStep(base), "claim");
  assert.equal(trailerSoundStep({ ...base, others: true }), "wait", "music plays: wait, never give up for good");
  assert.equal(trailerSoundStep({ ...base, sounding: true, others: true }), "silence");
  assert.equal(trailerSoundStep({ ...base, sounding: true }), "keep");
  assert.equal(trailerSoundStep({ ...base, retryAt: 12_000 }), "wait");
});

test("the background trailer feeds the sound track too, muted until the trailer view lifts it", () => {
  const trailer = read("../../trailer.ts");
  const stream = trailer.slice(trailer.indexOf("export async function streamTrailer"));
  assert.match(stream, /manifestTrack\(doc, url, 0, "audio"\)/);
  assert.match(stream, /feeds\.push\(feed\(sound, soundStartChunk\(/);
  assert.doesNotMatch(stream, /buffer\.mode = "sequence"/, "sequence mode let the two tracks drift apart");
  assert.match(read("../../components/Background.tsx"), /className=\{"bg-trailer"[^\n]*\n\s*preload="auto"\n\s*muted/);
  const follow = read("./trailerSoundFollow.ts");
  assert.match(follow, /data-game-theme/);
  assert.match(follow, /data-interface-music/);
  assert.match(follow, /window\.setInterval\(look, 500\)/);
  assert.match(read("../../views/Details.tsx"), /followTrailerSound\(player, \{ others: \(\) => otherSoundNow\(player, pipActiveNow, true\)/);
});
