// Core 3.4.0 (drawing 29, tour 29). Run with: node --test src/eternal/streams/episodesLeftRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { cardLine, cardMark, countable, due, episodeCounts, freshFirst, RECHECK_MS } from "./episodesLeftRules.ts";

const now = Date.parse("2027-01-09T12:00:00Z");
const ep = (s, e, released) => ({ id: `tt1:${s}:${e}`, season: s, episode: e, released });
const show = [
  ep(0, 1, "2026-01-01"),                 // a special: never counts
  ep(1, 1, "2026-01-01"), ep(1, 2, "2026-01-08"), ep(1, 3, "2026-01-15"),
  ep(2, 1, "2027-01-02"), ep(2, 2, "2027-01-07"),
  ep(2, 3, "2027-02-01"),                 // not out yet
  { id: "tt1:2:9", season: 2, episode: 9 }, // no date
];

test("only episodes that are out count, specials and undated ones don't", () => {
  assert.deepEqual(countable(show, now).map((v) => v.id), ["tt1:1:1", "tt1:1:2", "tt1:1:3", "tt1:2:1", "tt1:2:2"]);
});

test("left after the one he's on, and the new ones since he last watched", () => {
  assert.deepEqual(episodeCounts(show, "tt1:1:2", Date.parse("2026-12-30"), now), { left: 3, fresh: 2 });
  assert.deepEqual(episodeCounts(show, "tt1:2:2", 0, now), { left: 0, fresh: 0 });
});

test("it says nothing rather than guess", () => {
  assert.equal(episodeCounts(show, "tt1:7:1", 0, now), null);
  assert.equal(episodeCounts(undefined, "tt1:1:1", 0, now), null);
  assert.equal(episodeCounts(show, undefined, 0, now), null);
});

test("a card says New episode, 2 left or 1 left, and nothing else (drawing 56, note 22)", () => {
  assert.equal(cardMark({ left: 94, fresh: 0 }), null);
  assert.equal(cardMark({ left: 3, fresh: 0 }), null);
  assert.equal(cardMark({ left: 2, fresh: 0 }), "2 left");
  assert.equal(cardMark({ left: 1, fresh: 0 }), "1 left");
  assert.equal(cardMark({ left: 0, fresh: 0 }), null);
  assert.equal(cardMark({ left: 9, fresh: 2 }), "new");
  assert.equal(cardMark({ left: 1, fresh: 1 }), "new", "one mark at most: the news first");
  assert.equal(cardMark(null), null);
});

test("shows with new episodes move to the front, the rest keep their order", () => {
  assert.deepEqual(freshFirst(["a", "b", "c", "d"], (x) => x === "c"), ["c", "a", "b", "d"]);
});

test("one look a day", () => {
  assert.equal(due(undefined, now), true);
  assert.equal(due(now - RECHECK_MS + 1000, now), false);
  assert.equal(due(now - RECHECK_MS, now), true);
});

test("where he is shows once, under its card: the hero has no lines of its own (drawing 56, note 21)", async () => {
  const { readFileSync } = await import("node:fs");
  const tab = readFileSync(new URL("../../views/StreamingTab.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.doesNotMatch(tab, /HeroLeftOver|HeroLeftUnder/);
  assert.doesNotMatch(tab, /"\{n\} titles", \{ n: viewing\.length \}/, "note 25: no count of titles on Continue watching");
  const rules = readFileSync(new URL("./episodesLeftRules.ts", import.meta.url), "utf8");
  assert.doesNotMatch(rules, /more episodes are out|Last one/);
});

test("the one line under a Continue watching card, as drawn (drawing 56)", () => {
  assert.equal(cardLine({ videoId: "tt1:2:3", position: 600, duration: 2000, type: "series" }, "23 min left"), "S2 E3, 23 min left");
  assert.equal(cardLine({ videoId: "tt9", position: 0, duration: 2880, type: "movie" }, "48 min left"), "48 min left");
  assert.equal(cardLine({ videoId: "tt1:1:9", position: 0, duration: 0, type: "series" }, undefined), "S1 E9");
});
