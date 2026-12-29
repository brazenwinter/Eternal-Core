// Core 3.5.0 (his 3.4.0 tour 19): Core keeps the list; every press moves the song shown; only the last one plays.
// Run with: node --test src/eternal/music/skipQueue.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { historyAfter, holdsScreen, listFrom, pressSkip, sentSkip, settleSkip, SKIP_KEEP_SHOWN_MS, SKIP_SETTLE_MS, songStaysOnMonitor, videoOfEntry } from "./skipQueue.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const song = (letter, extra = {}) => ({ id: `${letter.repeat(11)}#0`, uri: `/watch?v=${letter.repeat(11)}`, title: letter.toUpperCase(), art: `https://art/${letter}`, ...extra });
const [a, b, c, d, e] = ["a", "b", "c", "d", "e"].map((letter) => song(letter));

test("quick presses move the song shown at once; only where he stops is played", () => {
  let list = listFrom([a], b, [c, d, e]);
  assert.equal(list.shown, 1);
  list = pressSkip(list, 1);
  list = pressSkip(list, 1);
  list = pressSkip(list, 1);
  assert.equal(list.list[list.shown].title, "E", "three Nexts show three songs on, none dropped");
  assert.deepEqual(settleSkip(list, false), { kind: "jump", entry: e });
  const one = pressSkip(listFrom([a], b, [c, d]), 1);
  assert.deepEqual(settleSkip(one, false), { kind: "next" }, "the very next song uses the player's own Next");
  assert.deepEqual(settleSkip(one, true), { kind: "jump", entry: c }, "with a press on its way, a jump (Next would merge into it)");
  assert.equal(SKIP_SETTLE_MS, 350);
});

test("Previous never blocks Next, and going back plays the list again from that song", () => {
  let list = listFrom([a], b, [c]);
  list = pressSkip(list, 1);
  list = pressSkip(list, -1);
  assert.deepEqual(settleSkip(list, false), { kind: "none" }, "Next then Previous: back on the song playing, nothing sent");
  list = pressSkip(list, -1);
  assert.deepEqual(settleSkip(list, false), { kind: "open", index: 0 });
  assert.equal(pressSkip(list, -1), null, "the first song of Core's list: the player's own Previous takes it");
  const sent = sentSkip(pressSkip(listFrom([], b, [c]), 1));
  assert.equal(sent.playing, sent.shown);
});

test("the screen keeps the song asked for until it plays; uploads keep their mark", () => {
  const asked = { video: "c".repeat(11), at: 1000 };
  assert.equal(holdsScreen(asked, 2000, { video: "b".repeat(11), loading: false }), true, "the old song's answer doesn't come back on screen");
  assert.equal(holdsScreen(asked, 2000, { video: "c".repeat(11), loading: true }), true);
  assert.equal(holdsScreen(asked, 2000, { video: "c".repeat(11), loading: false }), false);
  assert.equal(holdsScreen(asked, 1000 + SKIP_KEEP_SHOWN_MS, { video: "b".repeat(11), loading: false }), false);
  assert.equal(holdsScreen(null, 2000, { video: "b".repeat(11), loading: false }), false);
  const upload = song("u", { upload: true });
  const list = pressSkip(listFrom([], b, [upload]), 1);
  assert.equal(list.list[list.shown].upload, true);
  assert.equal(videoOfEntry(upload), "u".repeat(11));
});

test("the songs before grow as the player moves on, and shrink when it goes back", () => {
  assert.deepEqual(historyAfter([a], b, "c".repeat(11)).map((x) => x.title), ["A", "B"]);
  assert.deepEqual(historyAfter([a, b], c, "b".repeat(11)).map((x) => x.title), ["A"]);
  assert.deepEqual(historyAfter([a], b, "b".repeat(11)).map((x) => x.title), ["A"]);
});

test("the monitor keeps the song while the next loads and a moment after", () => {
  assert.equal(songStaysOnMonitor("loading", 0, 99_999), true);
  assert.equal(songStaysOnMonitor("paused", 10_000, 13_000), true);
  assert.equal(songStaysOnMonitor("paused", 10_000, 16_000), false);
  assert.equal(songStaysOnMonitor(undefined, 10_000, 10_001), false);
  const dock = read("../screens/dock/DockFeed.tsx");
  assert.match(dock, /songStaysOnMonitor\(song\.state, songPlayedAt\.current, Date\.now\(\)\)/);
});

test("the engine: player answers go through the hold; presses go through Core's list", () => {
  const engine = read("./playerEngine.ts");
  assert.match(engine, /fromPlayer\(payload\); \/\/ 3\.5\.0/);
  assert.match(engine, /if \(now\) fromPlayer\(\{ now: now as unknown as YtmNow \}\);/);
  const control = engine.slice(engine.indexOf("function control("));
  assert.ok(control.indexOf("pressInList(") < control.indexOf("skipMerges(sentSkip"), "the list comes before the old merge");
  assert.match(engine, /startList\(at > 0 \? songs\.slice\(0, at\)\.map\(toEntry\) : \[\], toEntry\(chosen\)\);/);
});
