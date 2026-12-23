// Core 2.4.0: the one player's pure parts (highlight readiness, Up next changes, item shapes).
// Run with: node --test src/eternal/music/musicPlay.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { createHighlighter } from "./highlight.ts";
import { applyQueueChange } from "./queueOps.ts";
import { fromRaw, fromRawList } from "./ytmItem.ts";
import { videoIdOf } from "./item.ts";

function fakeTimers() {
  let now = 0;
  const due = [];
  let next = 1;
  const timers = {
    set: (run, ms) => { const id = next++; due.push({ at: now + ms, run, id }); return id; },
    clear: (handle) => { const at = due.findIndex((entry) => entry.id === handle); if (at >= 0) due.splice(at, 1); },
  };
  const advance = (ms) => {
    now += ms;
    for (const entry of [...due].sort((a, b) => a.at - b.at)) if (entry.at <= now) { due.splice(due.indexOf(entry), 1); entry.run(); }
  };
  return { timers, advance };
}

test("a highlight is readied a moment later; a newer highlight cancels the last; only one lookup at a time", () => {
  const { timers, advance } = fakeTimers();
  const asked = [];
  const highlight = createHighlighter((id) => asked.push(id), 250, timers);
  highlight("aaaaaaaaaaa");
  advance(100);
  highlight("bbbbbbbbbbb"); // moved on before the moment passed: A is never looked up
  advance(100);
  highlight("ccccccccccc");
  advance(249);
  assert.deepEqual(asked, []);
  advance(1);
  assert.deepEqual(asked, ["ccccccccccc"]);
  highlight("ccccccccccc"); // the same song again: no second lookup
  advance(500);
  assert.deepEqual(asked, ["ccccccccccc"]);
  highlight(null); // an album or a button: nothing to ready
  highlight("ddddddddddd");
  highlight(null);
  advance(500);
  assert.deepEqual(asked, ["ccccccccccc"]);
});

const entry = (id) => ({ id, uri: `/watch?v=${id}` });

test("Up next: play next, add, move, remove and jump keep everything else in order", () => {
  let queue = { current: entry("A0000000000"), next: ["B", "C", "D"].map((letter) => entry(letter.repeat(11))) };
  queue = applyQueueChange(queue, { action: "next", id: "N".repeat(11), uri: "/watch?v=NNNNNNNNNNN", entry: entry("N".repeat(11)) });
  assert.deepEqual(queue.next.map((item) => item.id[0]), ["N", "B", "C", "D"]);
  queue = applyQueueChange(queue, { action: "add", id: "Z".repeat(11), uri: "/watch?v=ZZZZZZZZZZZ", entry: entry("Z".repeat(11)) });
  assert.deepEqual(queue.next.map((item) => item.id[0]), ["N", "B", "C", "D", "Z"]);
  queue = applyQueueChange(queue, { action: "move", ...entry("Z".repeat(11)), to: 1 });
  assert.deepEqual(queue.next.map((item) => item.id[0]), ["N", "Z", "B", "C", "D"]);
  queue = applyQueueChange(queue, { action: "remove", ...entry("C".repeat(11)) });
  assert.deepEqual(queue.next.map((item) => item.id[0]), ["N", "Z", "B", "D"]);
  queue = applyQueueChange(queue, { action: "jump", ...entry("B".repeat(11)) });
  assert.equal(queue.current?.id[0], "B");
  assert.deepEqual(queue.next.map((item) => item.id[0]), ["D"]);
  const same = applyQueueChange(queue, { action: "remove", ...entry("Q".repeat(11)) });
  assert.equal(same, queue);
});

test("page items become MusicItems: uploads keep their mark, bad rows and repeats are left out", () => {
  const song = fromRaw({ kind: "song", id: "u0000000001", title: " Sample Song ", artist: "Sample Artist", album: "Sample Album", seconds: 181, upload: true });
  assert.equal(song.key, "ytm:song:u0000000001");
  assert.equal(song.title, "Sample Song");
  assert.equal(song.isUpload, true);
  assert.equal(song.duration, 181);
  assert.equal(song.path, "/watch?v=u0000000001");
  assert.equal(videoIdOf(song), "u0000000001");
  const album = fromRaw({ kind: "album", id: "MPREb_sample", title: "Sample Album", subtitle: "Album · 2019" });
  assert.equal(album.browseId, "MPREb_sample");
  assert.equal(album.artist, "Album · 2019");
  assert.equal(videoIdOf(album), null);
  const list = fromRawList([{ kind: "song", id: "bad", title: "x" }, { kind: "song", id: "u0000000002", title: "Two" }, { kind: "song", id: "u0000000002", title: "Two" }], true);
  assert.equal(list.length, 1);
  assert.equal(list[0].isUpload, true);
});
