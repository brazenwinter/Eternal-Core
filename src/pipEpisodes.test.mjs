// Tests of the episode picture in picture plays next (eternal/media/pipEpisodes.ts). Run with Node's own runner:
//   node --experimental-strip-types --test src/pipEpisodes.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { episodeAfter, episodeOrder } from "./eternal/media/pipEpisodes.ts";

const ep = (season, episode, fields = {}) => ({ id: `s${season}e${episode}`, season, episode, ...fields });

test("episodes come once each, seasons in order, specials last", () => {
  const list = [ep(2, 1), ep(0, 1), ep(1, 2), ep(1, 1), ep(1, 1)];
  assert.deepEqual(episodeOrder(list).map((video) => video.id), ["s1e1", "s1e2", "s2e1", "s0e1"]);
});

test("the next episode is the next in the season, then the next season's first", () => {
  const list = [ep(1, 1), ep(1, 2), ep(2, 1), ep(0, 1)];
  assert.equal(episodeAfter(list, "s1e1")?.id, "s1e2");
  assert.equal(episodeAfter(list, "s1e2")?.id, "s2e1");
  assert.equal(episodeAfter(list, "s2e1"), undefined, "never from the series into the specials");
  assert.equal(episodeAfter(list, "missing"), undefined);
});

test("an episode that isn't out yet is never next", () => {
  const now = Date.parse("2026-12-21T12:00:00Z");
  const list = [ep(1, 1), ep(1, 2, { released: "2027-01-05T00:00:00Z" })];
  assert.equal(episodeAfter(list, "s1e1", now), undefined);
  assert.equal(episodeAfter(list, "s1e1", Date.parse("2027-02-01T00:00:00Z"))?.id, "s1e2");
});
