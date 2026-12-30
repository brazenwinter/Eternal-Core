// Core 4.0.0 (drawing 71, board T35Stremio; his 3.5.0 tour note 17). Run with: node --test src/eternal/streams/fitRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import {
  addFinished, addNotThis, afterCredits, dropBase, episodeCode, finishedAt, finishedWhen, fitFilterOf, fitMinutes, fitPool, fitRow,
  fits, isFinale, lengthSeconds, likeBase, likeGenres, nextLengthUp, notThisOf, pickLikeSources, rankLike, rowFocus, secondsLeft,
  NO_NOT_THIS,
} from "./fitRules.ts";

const min = (m) => m * 60;
const begun = (id, type, left, extra = {}) => ({ id, type, begun: true, seconds: left === null ? null : min(left), ...extra });
const fresh = (id, type, length) => ({ id, type, begun: false, seconds: length === null ? null : min(length) });

test("half watched: the time left counts, not the whole length", () => {
  assert.equal(secondsLeft(min(97), min(120)), min(23));
  assert.equal(secondsLeft(min(10), 0), null);
  // 23 minutes left of a two hour film fits under 30 minutes; the film's whole length wouldn't.
  assert.equal(fits(begun("movie:a", "movie", 23), "30"), true);
  assert.equal(fits(fresh("movie:b", "movie", 120), "30"), false);
  assert.equal(fits(begun("series:c", "series", 41), "60"), true);
  assert.equal(fits(begun("series:c", "series", 41), "30"), false);
});

test("lengths read from the catalog: '118 min', '1 h 58 min', a number of minutes; anything else is unknown", () => {
  assert.equal(lengthSeconds("118 min"), min(118));
  assert.equal(lengthSeconds("1 h 58 min"), min(118));
  assert.equal(lengthSeconds(44), min(44));
  assert.equal(lengthSeconds("about an hour"), null);
  assert.equal(lengthSeconds(undefined), null);
  // Unknown lengths show only under Any length.
  assert.equal(fits(fresh("movie:x", "movie", null), "60"), false);
  assert.equal(fits(fresh("movie:x", "movie", null), "any"), true);
});

test("films versus episodes: A film shows films only, whatever their length", () => {
  assert.equal(fits(fresh("movie:long", "movie", 190), "film"), true);
  assert.equal(fits(begun("series:short", "series", 6), "film"), false);
  assert.equal(fits(fresh("series:ep", "series", 22), "30"), true);
});

test("begun titles first, in Continue watching's order; then the rest; each title once", () => {
  const pool = fitPool(
    [begun("series:long-signal", "series", 23), begun("series:rooftops", "series", 6), begun("series:low-orbit", "series", 41)],
    [fresh("movie:winter-line", "movie", 98), fresh("series:rooftops", "series", 30), fresh("movie:north", "movie", 112)],
    new Set(), NO_NOT_THIS);
  assert.deepEqual(pool.map((entry) => entry.id), ["series:long-signal", "series:rooftops", "series:low-orbit", "movie:winter-line", "movie:north"]);
  assert.deepEqual(pool.map((entry) => entry.begun), [true, true, true, false, false]);
  const row = fitRow(pool, "60");
  assert.deepEqual(row.items.map((entry) => entry.id), ["series:long-signal", "series:rooftops", "series:low-orbit"]);
  assert.equal(row.offer, null);
});

test("finished things never come back in these rows", () => {
  const pool = fitPool([begun("movie:done", "movie", 3)], [fresh("movie:done", "movie", 100), fresh("movie:new", "movie", 90)],
    new Set(["movie:done"]), NO_NOT_THIS);
  assert.deepEqual(pool.map((entry) => entry.id), ["movie:new"]);
  const base = { id: "movie:glass", type: "movie", name: "The Glass Orchard", at: 1, genres: ["Drama"], year: 2024 };
  const like = rankLike(base, [
    { id: "glass", type: "movie", name: "The Glass Orchard", genres: ["Drama"] },
    { id: "done", type: "movie", name: "Done", genres: ["Drama"] },
    { id: "quiet", type: "movie", name: "North of Quiet", genres: ["Drama"] },
  ], new Set(["movie:done"]), NO_NOT_THIS);
  assert.deepEqual(like.map((item) => item.id), ["quiet"]);
});

test("nothing fits: the row says so and offers the next length up", () => {
  const pool = fitPool([], [fresh("movie:long", "movie", 140)], new Set(), NO_NOT_THIS);
  const short = fitRow(pool, "30");
  assert.deepEqual(short.items, []);
  // Nothing under an hour either, so the offer goes on to the next length that has something: a film.
  assert.equal(short.offer, "film");
  assert.equal(fitRow(fitPool([], [fresh("series:ep", "series", 50)], new Set(), NO_NOT_THIS), "30").offer, "60");
  assert.equal(nextLengthUp("30"), "60");
  assert.equal(nextLengthUp("60"), "film");
  assert.equal(nextLengthUp("film"), "any");
  assert.equal(nextLengthUp("any"), null);
  // An empty pool offers simply the next one up.
  assert.equal(fitRow([], "30").offer, "60");
});

test("the last pick is remembered as one of the four, anything else reads as Any length", () => {
  assert.equal(fitFilterOf("60"), "60");
  assert.equal(fitFilterOf("film"), "film");
  assert.equal(fitFilterOf("15"), "any");
  assert.equal(fitFilterOf(undefined), "any");
});

test("X: 'Not this one' hides the title from both rows; dropping the base moves More like to the next finished title", () => {
  let state = notThisOf(undefined);
  assert.deepEqual(state, { titles: [], bases: [] });
  state = addNotThis(state, "movie:north");
  const pool = fitPool([], [fresh("movie:north", "movie", 100), fresh("movie:paper", "movie", 95)], new Set(), state);
  assert.deepEqual(pool.map((entry) => entry.id), ["movie:paper"]);
  const finished = [
    { id: "movie:glass", type: "movie", name: "The Glass Orchard", at: 300, genres: ["Drama"] },
    { id: "series:salt", type: "series", name: "Saltwater Years", at: 200, genres: ["Drama"] },
  ];
  assert.equal(likeBase(finished, state)?.id, "movie:glass");
  state = dropBase(state, "movie:glass");
  assert.equal(likeBase(finished, state)?.id, "series:salt");
  state = dropBase(state, "series:salt");
  assert.equal(likeBase(finished, state), null);
  const like = rankLike(finished[0], [{ id: "north", type: "movie", name: "North of Quiet", genres: ["Drama"] }, { id: "paper", type: "movie", name: "Paper Moonlight", genres: ["Drama"] }],
    new Set(), state);
  assert.deepEqual(like.map((item) => item.id), ["paper"]);
  // The lists stay bounded and newest first.
  let many = NO_NOT_THIS;
  for (let i = 0; i < 400; i++) many = addNotThis(many, `movie:${i}`);
  assert.equal(many.titles.length, 300);
  assert.equal(many.titles[0], "movie:399");
});

test("finished: past the credits (the last 7 %, at least 5 s, at most 8 minutes)", () => {
  assert.equal(finishedAt(min(113), min(120)), true);   // 7 minutes before the end of a two hour film
  assert.equal(finishedAt(min(100), min(120)), false);
  assert.equal(finishedAt(min(150 - 7.9), min(150)), true); // at most 8 minutes of credits
  assert.equal(finishedAt(min(150 - 9), min(150)), false);
  assert.equal(finishedAt(min(43), min(45)), true);
  assert.equal(finishedAt(30, 50), false); // too short to count
});

test("the screen after the credits: only for a film or a show's last episode", () => {
  const now = Date.parse("2027-01-09T12:00:00Z");
  const videos = [
    { id: "tt1:1:1", season: 1, episode: 1, released: "2026-01-01" },
    { id: "tt1:1:2", season: 1, episode: 2, released: "2026-01-08" },
    { id: "tt1:2:1", season: 2, episode: 1, released: "2026-12-01" },
    { id: "tt1:2:2", season: 2, episode: 2, released: "2027-03-01" }, // not out yet
    { id: "tt1:0:1", season: 0, episode: 1, released: "2026-02-01" }, // a special
  ];
  assert.equal(isFinale(videos, "tt1:2:1", now), true);
  assert.equal(isFinale(videos, "tt1:1:2", now), false);
  assert.equal(isFinale(videos, undefined, now), false);
  assert.equal(afterCredits("movie", false), true);
  assert.equal(afterCredits("series", true), true);
  assert.equal(afterCredits("series", false), false);
  assert.equal(afterCredits("tv", true), false);
});

test("finished titles: newest first, once each", () => {
  let list = addFinished([], { id: "movie:a", type: "movie", name: "A", at: 1 });
  list = addFinished(list, { id: "movie:b", type: "movie", name: "B", at: 2 });
  list = addFinished(list, { id: "movie:a", type: "movie", name: "A", at: 3 });
  assert.deepEqual(list.map((item) => item.id), ["movie:a", "movie:b"]);
});

test("'You finished it on Tuesday': today, yesterday, a weekday within the week, else a date", () => {
  const now = new Date(2027, 0, 9, 21, 41).getTime(); // a Saturday evening
  assert.equal(finishedWhen(new Date(2027, 0, 9, 8).getTime(), now).kind, "today");
  assert.equal(finishedWhen(new Date(2027, 0, 8, 23).getTime(), now).kind, "yesterday");
  assert.equal(finishedWhen(new Date(2027, 0, 5, 20).getTime(), now).kind, "weekday");
  assert.equal(finishedWhen(new Date(2027, 0, 5, 20).getTime(), now).day.getDay(), 2); // Tuesday
  assert.equal(finishedWhen(new Date(2026, 11, 20).getTime(), now).kind, "date");
});

test("More like: most genres in common, then nearest in years; never the base, never one he's in the middle of", () => {
  const base = { id: "movie:glass", type: "movie", name: "The Glass Orchard", at: 1, genres: ["Drama", "Mystery"], year: 2020 };
  const items = [
    { id: "a", type: "movie", name: "A", genres: ["Drama"], year: 2021 },
    { id: "b", type: "movie", name: "B", genres: ["Drama", "Mystery"], releaseInfo: "1999" },
    { id: "c", type: "movie", name: "C", genres: ["Drama", "Mystery"], year: 2019 },
    { id: "d", type: "movie", name: "D", genres: ["Comedy"], year: 2020 },
    { id: "e", type: "series", name: "E", genres: ["Drama", "Mystery"], year: 2020 },
    { id: "f", type: "movie", name: "F", genres: ["Drama"], year: 2020 },
  ];
  assert.deepEqual(rankLike(base, items, new Set(["movie:f"]), NO_NOT_THIS).map((item) => item.id), ["c", "b", "a"]);
});

test("More like asks the catalogs Core already reads: Cinemeta first, by the base's genres, a few asks at most", () => {
  const cinemeta = { url: "https://v3-cinemeta.strem.io/manifest.json", manifest: { id: "com.linvo.cinemeta", catalogs: [
    { id: "top", type: "movie", extra: [{ name: "genre", options: ["Action", "Drama", "Mystery"] }, { name: "skip" }] },
    { id: "year", type: "movie", extra: [{ name: "genre", isRequired: true, options: ["2026", "2025"] }] },
    { id: "top", type: "series", extra: [{ name: "genre", options: ["Drama"] }] },
  ] } };
  const other = { url: "https://example.org/manifest.json", manifest: { id: "org.other", catalogs: [
    { id: "search", type: "movie", extra: [{ name: "search", isRequired: true }] },
    { id: "popular", type: "movie", extra: [{ name: "genre", options: ["drama"] }] },
  ] } };
  const picks = pickLikeSources([other, cinemeta], { type: "movie", genres: ["Drama", "Mystery", "Romance"] });
  assert.deepEqual(picks.map((pick) => `${pick.addon.manifest.id}/${pick.catalog.id}/${pick.genre}`),
    ["com.linvo.cinemeta/top/Drama", "com.linvo.cinemeta/top/Mystery", "org.other/popular/drama"]);
  assert.deepEqual(likeGenres({ genres: ["Sci-Fi"] }, ["Drama"]), []);
  assert.equal(pickLikeSources([cinemeta], { type: "movie", genres: ["Drama", "Mystery"] }, 1).length, 1);
});

test("the card's line: episode code and minutes", () => {
  assert.equal(episodeCode("tt0903747:2:3"), "S2 E3");
  assert.equal(episodeCode("tt0903747"), undefined);
  assert.deepEqual(fitMinutes(min(98)), { h: 1, m: 38 });
  assert.deepEqual(fitMinutes(20), { h: 0, m: 1 });
  assert.equal(fitMinutes(null), null);
});

test("the redraw rule: a row hears a focus only while he's in it and the page takes input", () => {
  const rowOf = (focus) => focus.startsWith("history:") ? "history" : focus.slice(0, focus.lastIndexOf("|"));
  assert.equal(rowFocus(true, "top|movie:tt1", "top", rowOf), "top|movie:tt1");
  assert.equal(rowFocus(true, "top|movie:tt1", "other", rowOf), "");
  // The Control Center over the page: every row gets the same "" it had, so none is drawn again.
  assert.equal(rowFocus(false, "top|movie:tt1", "top", rowOf), "");
  assert.equal(rowFocus(true, "history:movie:tt2", "history", rowOf), "history:movie:tt2");
  assert.equal(rowFocus(true, "", "top", rowOf), "");
});
