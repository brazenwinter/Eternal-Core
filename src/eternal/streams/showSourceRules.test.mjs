// Core 3.5.0 (his 3.4.0 tour, note 24). Run with: node --test src/eternal/streams/showSourceRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { COARSE_FAILS, MAX_SHOWS, SHOW_FAILED_FOR_MS, freshMemory, noteFailed, noteWorked, orderByShow, sourceKeys, trimShows, verdict } from "./showSourceRules.ts";

const now = Date.parse("2027-01-09T03:00:00Z");
const dead = sourceKeys({ provider: "AIOStreams", bingeGroup: "aio|RD|2160p|GROUPA" });
const good = sourceKeys({ provider: "AIOStreams", bingeGroup: "aio|TB|1080p|GROUPB" });

test("a source is its add-on and release, by names only, the same on every episode", () => {
  assert.deepEqual(sourceKeys({ provider: "AIOStreams", bingeGroup: " AIO|RD|2160p|GROUPA " }), dead);
  const withoutGroup = sourceKeys({ provider: "Torrentio", service: "Real-Debrid", releaseGroup: "NTb", quality: "4K" });
  assert.equal(withoutGroup.fine, "s:torrentio|real-debrid|ntb|4k");
  assert.equal(withoutGroup.coarse, "c:torrentio|real-debrid");
});

test("the night in his log: the dead source fails once, then the one that worked leads every next episode", () => {
  let memory = noteFailed(undefined, dead, now);
  memory = noteWorked(memory, good, now + 60_000);
  const judge = (keys) => verdict(memory, keys, now + 3_600_000);
  assert.deepEqual(judge(dead), { failed: true, worked: false, workedService: false });
  assert.deepEqual(judge(good), { failed: false, worked: true, workedService: false });
  const order = orderByShow(["dead", "other", "good"], (name) => judge(name === "dead" ? dead : name === "good" ? good : sourceKeys({ provider: "X" })));
  assert.deepEqual(order, ["good", "other", "dead"]);
});

test("a failure is forgotten after three days, or as soon as that source plays for real", () => {
  const memory = noteFailed(undefined, dead, now);
  assert.equal(verdict(memory, dead, now + SHOW_FAILED_FOR_MS + 1).failed, false);
  assert.equal(verdict(noteWorked(memory, dead, now + 1000), dead, now + 2000).failed, false);
});

test("the source that worked loses its place when it fails in turn", () => {
  const memory = noteFailed(noteWorked(undefined, good, now), good, now + 1000);
  assert.equal(memory.worked, undefined);
  assert.equal(verdict(memory, good, now + 2000).failed, true);
});

test("two different releases dying through the same service sink that service for the show", () => {
  const a = sourceKeys({ provider: "Torrentio", service: "Real-Debrid", releaseGroup: "A", quality: "4K" });
  const b = sourceKeys({ provider: "Torrentio", service: "Real-Debrid", releaseGroup: "B", quality: "4K" });
  const c = sourceKeys({ provider: "Torrentio", service: "Real-Debrid", releaseGroup: "C", quality: "1080p" });
  let memory = noteFailed(undefined, a, now);
  assert.equal(verdict(memory, c, now).failed, false);
  memory = noteFailed(memory, b, now + 1);
  assert.equal(COARSE_FAILS, 2);
  assert.equal(verdict(memory, c, now + 2).failed, true);
  // The same release failing twice is one failure, not two.
  const twice = noteFailed(noteFailed(undefined, a, now), a, now + 5);
  assert.equal(verdict(twice, c, now + 6).failed, false);
});

test("a memory from storage that is broken or too old reads as empty", () => {
  assert.deepEqual(freshMemory(null, now), { failed: {}, coarseFailed: {}, at: now });
  assert.deepEqual(freshMemory({ failed: { x: "soon" }, coarseFailed: { y: "no" } }, now).failed, {});
});

test("at most 200 shows are kept, the most recent", () => {
  const shows = {};
  for (let index = 0; index < MAX_SHOWS + 20; index++) shows[`s${index}`] = noteFailed(undefined, dead, now - index);
  const kept = trimShows(shows, now);
  assert.equal(Object.keys(kept).length, MAX_SHOWS);
  assert.ok("s0" in kept && !(`s${MAX_SHOWS + 5}` in kept));
});

test("the chain uses it: next episode, Best match, Ways to watch and picture in picture", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const chain = read("./useNextEpisode.ts");
  assert.match(chain, /markShowSourceFailed\(show, way/);
  assert.match(chain, /markShowSourceWorked\(hostRef\.current\.meta\?\.id, way/);
  assert.match(chain, /showJudge\(hostRef\.current\.meta\?\.id, language\(\)\)\);/);
  assert.match(chain, /length\(url: string, duration: number\): boolean/);
  assert.match(read("./nextUp.ts"), /show\?: ShowJudge/);
  assert.match(read("./useWaysToWatch.ts"), /judged\[index\]\?\.failed/);
  assert.match(read("../media/pipSeries.ts"), /showJudge\(this\.series\.meta\.id/);
  const store = read("./showSources.ts");
  assert.doesNotMatch(store, /\.url\b/, "no link is ever read into the show's memory");
  assert.match(read("../../views/StreamingTab.tsx"), /onLength=\{\(duration\) => nextUp\.length\(playing\.url, duration\)\}/);
  assert.match(read("../../views/MpvPlayback.tsx"), /lengthRef\.current\?\.\(value\)/);
});
