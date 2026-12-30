// Core 4.0.0 (room slice, board M40Follow). Run with: node --test src/eternal/screens/room/followRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { SETTLE_MS, followData, followShows, rowsThatFit, sendDelay, settled } from "./followRules.ts";
import { pacedChannel } from "./paced.ts";

const now = new Date(2026, 11, 30, 21, 43);
const game = (extra = {}) => ({ kind: "game", facts: { key: "game:1", title: "Glasswing", adult: false, playedMinutes: 19 * 60, hltbHours: 27,
  achievements: { unlocked: 12, total: 40, last: "First Light" }, save: { when: "yesterday", where: "On Steam's cloud and your PC" },
  mods: { on: 3, updates: 1 }, ...extra } });

test("a Library game: the drawing's four lines", () => {
  const data = followData(game(), now, true);
  assert.equal(data.line, "You're 19 h in, about 8 h to go");
  assert.deepEqual(data.rows.map((row) => [row.main, row.second]), [["12 of 40 achievements", "Last: First Light"],
    ["Saved yesterday", "On Steam's cloud and your PC"], ["3 mods on", "One has an update"]]);
});

test("lines without data are left out, never made up", () => {
  const data = followData(game({ hltbHours: null, save: null, mods: null, achievements: null }), now, true);
  assert.equal(data.line, "You're 19 h in");
  assert.deepEqual(data.rows, []);
  assert.equal(followData(game({ hltbHours: null, save: null, mods: null, achievements: null, playedMinutes: 0 }), now, true), null, "nothing to say: no page");
  const store = followData({ kind: "store", facts: { key: "store:2", title: "Tide Runner II", adult: false, outSince: null, hltbHours: null, best: { price: "$29.99", shop: "GOG" },
    lowestSoFar: false, owned: null, friend: null } }, now, true);
  assert.equal(store.line, null);
  assert.deepEqual(store.rows.map((row) => row.main), ["$29.99 at GOG"]);
  assert.equal(store.rows[0].second, null, "no lowest-price line without the price history");
});

test("adult games are never followed", () => {
  assert.equal(followData(game({ adult: true }), now, true), null);
  assert.equal(followData({ kind: "store", facts: { key: "s", title: "x", adult: true, outSince: "Friday", hltbHours: 14, best: null, lowestSoFar: false, owned: false, friend: null } }, now, true), null);
});

test("the Store and a film, worded as drawn", () => {
  const store = followData({ kind: "store", facts: { key: "store:2", title: "Tide Runner II", adult: false, outSince: "Friday", hltbHours: 14,
    best: { price: "$29.99", shop: "GOG" }, lowestSoFar: true, owned: false, friend: { name: "Kai", hours: 6 } } }, now, true);
  assert.equal(store.line, "Out since Friday, 14 h long");
  assert.deepEqual(store.rows.map((row) => [row.main, row.second]), [["$29.99 at GOG", "Its lowest price so far"], ["You don't own it", "Checked in every store you use"], ["Kai plays it", "6 h this week"]]);
  const film = followData({ kind: "film", facts: { key: "film:1", title: "The Long Signal", runtimeMinutes: 124, stopped: null } }, now, true);
  assert.equal(film.line, "2 h 4 min, so it ends at 11:47 PM");
  const resumed = followData({ kind: "film", facts: { key: "film:1", title: "The Long Signal", runtimeMinutes: 124, stopped: { minutes: 41, day: "December 27" } } }, now, false);
  assert.equal(resumed.line, "2 h 4 min, so it ends at 23:06");
  assert.deepEqual([resumed.rows[0].main, resumed.rows[0].second], ["You stopped at 41 min", "On December 27"]);
});

test("it follows only once he stops, and never shows the TV's own item twice", () => {
  assert.equal(SETTLE_MS, 80);
  assert.ok(!settled(1000, 1079));
  assert.ok(settled(1000, 1080));
  assert.ok(!followShows({ monitor: true, gameRunning: false, where: "page" }), "the item's own page already shows all of it on the TV");
  assert.ok(!followShows({ monitor: true, gameRunning: true, where: "list" }), "never beside a game");
  assert.ok(!followShows({ monitor: false, gameRunning: false, where: "list" }), "no monitor, nothing");
  assert.ok(followShows({ monitor: true, gameRunning: false, where: "list" }));
});

test("bigger words mean fewer rows, never a bigger page", () => {
  assert.equal(rowsThatFit(1), 3);
  assert.equal(rowsThatFit(0.96), 3);
  assert.ok(rowsThatFit(1.3) < 3);
  assert.ok(rowsThatFit(1.45) >= 1);
});

test("a channel sends at most once a second, only on a change, and the last value wins", () => {
  assert.equal(sendDelay("a", 0, "a", 5000), null);
  assert.equal(sendDelay("a", 0, "b", 5000), 0);
  assert.equal(sendDelay("a", 4500, "b", 5000), 500);
  let clock = 0;
  const sent = [];
  const timers = [];
  const channel = pacedChannel("core-dock-follow", (name, data) => sent.push([name, data]), () => clock, (run, ms) => { timers.push({ run, at: clock + ms }); return timers.length; }, () => {});
  channel.push({ key: "a" });
  channel.push({ key: "a" });
  assert.equal(sent.length, 1, "the same data twice: once");
  clock = 200; channel.push({ key: "b" });
  clock = 300; channel.push({ key: "c" });
  assert.equal(sent.length, 1, "too soon: waits");
  clock = 1000; timers.shift().run();
  assert.deepEqual(sent[1], ["core-dock-follow", { key: "c" }], "only the latest goes");
});
