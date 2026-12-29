// Core 3.4.0 (tour 21): a trailer with sound, never over other sound. Run with: node --test src/eternal/game/trailerSound.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { looksSilent, silentKey, trailerMayPlaySound } from "./trailerSound.ts";

test("a trailer with no sound track is found after two seconds; an unknown browser never counts", () => {
  assert.equal(looksSilent({ played: 2.5, decoded: 0, tracks: undefined }), true);
  assert.equal(looksSilent({ played: 1, decoded: 0, tracks: undefined }), false);
  assert.equal(looksSilent({ played: 3, decoded: 4096, tracks: undefined }), false);
  assert.equal(looksSilent({ played: 3, decoded: undefined, tracks: undefined }), false);
  assert.equal(looksSilent({ played: 0, decoded: undefined, tracks: 0 }), true);
  assert.equal(silentKey("https://video.steamstatic.com/a/b.webm?t=1#x"), "https://video.steamstatic.com/a/b.webm");
});

test("the trailer never sounds over music, a film, Stremio or another video", () => {
  const none = { music: false, pip: false, watching: false, otherMedia: false };
  assert.equal(trailerMayPlaySound(none), true);
  for (const key of Object.keys(none)) assert.equal(trailerMayPlaySound({ ...none, [key]: true }), false, key);
});
