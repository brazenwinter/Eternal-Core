// Core 4.0.0 (his 3.5.0 tour 12 and 13): Core's list is the only one. Next always plays the song Core shows, by its id,
// whether or not YouTube Music's queue holds it; no radio while Core has a next song; a song that ends outside the queue
// starts the next one.
// Run with: node --test src/eternal/music/oneList.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ENDED_GRACE_MS, gotoArgs, queueToShow, songEnded, startsNext, videoOf } from "./oneList.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const song = (letter, extra = {}) => ({ id: `${letter.repeat(11)}#0`, uri: `/watch?v=${letter.repeat(11)}`, title: letter.toUpperCase(), ...extra });
const [a, b, c, d, r] = ["a", "b", "c", "d", "r"].map((letter) => song(letter));

test("Up next stays Core's own where YouTube Music's queue doesn't follow the song playing", () => {
  const core = { current: a, next: [b, c] };
  // His log's case: YouTube Music's queue holds a leftover list that doesn't hold the song playing.
  const leftover = { current: null, next: [r, d], follows: false };
  assert.deepEqual(queueToShow(core, leftover, videoOf(a)).next.map(videoOf), [videoOf(b), videoOf(c)]);
  // The player went on by itself to the song Core had next: Core's list moves on by one.
  const moved = queueToShow(core, leftover, videoOf(b));
  assert.deepEqual([videoOf(moved.current), moved.next.map(videoOf)], [videoOf(b), [videoOf(c)]]);
  // A queue that follows the song playing is Core's list (every start sets it from Core's): it is shown as it is.
  const follows = { current: a, next: [c, b], follows: true };
  assert.equal(queueToShow(core, follows, videoOf(a)), follows);
  // The player went somewhere Core didn't know: what the player says.
  assert.equal(queueToShow(core, leftover, videoOf(r)), leftover);
  // No queue in the event: nothing changes.
  assert.equal(queueToShow(core, undefined, videoOf(a)), undefined);
});

test("Next always names the song Core shows, by its id, with Core's list around it", () => {
  const list = [a, b, song("x", { uri: "", id: "album" }), c, b];
  // The second copy of b: its place picks it, and the item without an id is left out.
  const args = gotoArgs(list, 4, "next");
  assert.equal(args.target, videoOf(b));
  assert.deepEqual(args.list.map((item) => item.id), [videoOf(a), videoOf(b), videoOf(c), videoOf(b)]);
  assert.equal(args.index, 3);
  assert.equal(args.list[args.index].path, `/watch?v=${videoOf(b)}`);
  assert.equal(gotoArgs(list, 2, "next"), null);
  assert.equal(gotoArgs([a, song("u", { upload: true })], 1, "previous").list[1].upload, true);
});

test("a song that ended with nothing after it starts the next one; a pause on purpose doesn't", () => {
  assert.equal(songEnded({ playing: false, loading: false, elapsed: 184.2, duration: 185 }), true);
  assert.equal(songEnded({ playing: false, loading: false, elapsed: 60, duration: 185 }), false);
  assert.equal(songEnded({ playing: true, elapsed: 185, duration: 185 }), false);
  assert.equal(songEnded({ playing: false, elapsed: 185, duration: 185, repeat: "one" }), false);
  const base = { ended: true, endedAt: 1000, at: 1000 + ENDED_GRACE_MS, hasNext: true, pausedOnPurpose: false, alreadyFor: null, video: videoOf(a) };
  assert.equal(startsNext(base), true);
  assert.equal(startsNext({ ...base, at: 1000 + ENDED_GRACE_MS - 1 }), false, "the page gets its own chance first");
  assert.equal(startsNext({ ...base, hasNext: false }), false, "nothing after it: the radio that follows a list takes over");
  assert.equal(startsNext({ ...base, pausedOnPurpose: true }), false);
  assert.equal(startsNext({ ...base, alreadyFor: videoOf(a) }), false, "once per song");
});

test("the engine sends every skip through the play-this-id command, and keeps Core's list on screen", () => {
  const engine = read("./playerEngine.ts");
  const send = engine.slice(engine.indexOf("function sendList("));
  assert.match(send, /core<unknown>\("ytm_goto", \{ \.\.\.args, fadeIn \}\)/);
  // The old ways that let the page pick a song by itself are gone from the list's path.
  const settle = engine.slice(engine.indexOf("function settle()"), engine.indexOf("function sendList("));
  assert.doesNotMatch(settle, /youtubeMusicPlayer\(\{ action: "next" \}\)/);
  assert.doesNotMatch(settle, /action: "jump"/);
  assert.match(engine, /queueToShow\(useYtmPlayer\.getState\(\)\.queue, event\.queue, video\)/);
  // Also when YouTube Music's queue doesn't hold the song playing.
  const listSkips = engine.slice(engine.indexOf("function listSkips("), engine.indexOf("function entryOfNow("));
  assert.doesNotMatch(listSkips, /queue\?\.current/);
  // A song picked in Up next is asked for by its id too.
  assert.match(engine, /sendList\(\{ \.\.\.list, shown: list\.shown \+ 1 \+ index \}, "up next", 1\)/);
  // A song that ended with nothing after it: Core starts the next itself.
  assert.match(engine, /sendList\(\{ \.\.\.list, shown: list\.shown \+ 1 \}, "song ended", 0\)/);
});
