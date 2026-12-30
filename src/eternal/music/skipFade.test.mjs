// Core 4.0.0 (his 3.5.0 tour 14): the skip fade and saving Up next as a playlist.
// Run with: node --test src/eternal/music/skipFade.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fadeLevel, skipFadePlan, SKIP_FADE_MS } from "./skipFade.ts";
import { playlistName, playlistSongs, savedLine } from "./upNextPlaylist.ts";
import { SKIP_SETTLE_MS } from "./skipQueue.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("a skip changes the name at once and blends the sound over a third of a second; a song ending by itself doesn't fade", () => {
  assert.equal(SKIP_FADE_MS, 333);
  for (const what of ["next", "previous", "up next"]) assert.deepEqual(skipFadePlan(true, what), { nameAt: 0, outMs: 333, inMs: 333 });
  assert.equal(skipFadePlan(true, "song ended"), null);
  assert.equal(skipFadePlan(false, "next"), null);
  // The old song is down before the presses settle and the skip is sent.
  assert.ok(SKIP_FADE_MS <= SKIP_SETTLE_MS);
  assert.equal(fadeLevel(1, 0, 333, 0), 1);
  assert.equal(Math.round(fadeLevel(1, 0, 333, 166.5) * 100) / 100, 0.5);
  assert.equal(fadeLevel(1, 0, 333, 333), 0);
  assert.equal(fadeLevel(0, 1, 333, 400), 1);
  assert.equal(fadeLevel(0, 1, 0, 0), 1);
});

test("the press lowers the song, the skip carries the fade back up, and the switch is Settings › Music › Fades", () => {
  const engine = read("./playerEngine.ts");
  assert.match(engine, /if \(!skipping\) fadeOut\(direction > 0 \? "next" : "previous"\);/);
  assert.match(engine, /core<unknown>\("ytm_goto", \{ \.\.\.args, fadeIn \}\)/);
  assert.match(engine, /eternalSettings\(\)\.musicFades !== false/);
  const rows = read("./settingsRows.ts");
  assert.match(rows, /core-music-fades/);
});

test("the playlist is named for the day, holds Up next's songs once each and knows which are his uploads", () => {
  assert.equal(playlistName(new Date(2027, 0, 9, 22, 30)), "Saturday, January 9");
  assert.equal(playlistName(new Date(2026, 11, 30)), "Wednesday, December 30");
  const entry = (id, more = {}) => ({ id: `${id}#0`, uri: `https://music.youtube.com/watch?v=${id}`, title: id, ...more });
  const songs = playlistSongs([entry("aaaaaaaaaaa"), entry("uuuuuuuuuuu", { upload: true }), entry("aaaaaaaaaaa"), { id: "bad", uri: "", title: "x" }]);
  assert.deepEqual(songs, { videoIds: ["aaaaaaaaaaa", "uuuuuuuuuuu"], uploads: ["uuuuuuuuuuu"] });
  assert.equal(playlistSongs(Array.from({ length: 600 }, (_, i) => entry(String(i).padStart(11, "x")))).videoIds.length, 500);
});

test("the toast says where it went, and when uploads couldn't go in", () => {
  const name = "Saturday, January 9";
  assert.deepEqual(savedLine({ saved: true, count: 14, leftOut: 0 }, name), { ok: true, text: "Saved as “Saturday, January 9” in your YouTube Music" });
  assert.equal(savedLine({ saved: true, count: 12, leftOut: 2 }, name).text, "Saved as “Saturday, January 9”, without your 2 uploads: YouTube Music wouldn't take them");
  assert.equal(savedLine({ saved: false, why: "signed-out" }, name).ok, false);
  assert.equal(savedLine(null, name).text, "YouTube Music didn't save the playlist");
  for (const line of [savedLine({ saved: true, leftOut: 1 }, name).text, savedLine(null, name).text]) assert.ok(!line.includes("\u2014"));
});
