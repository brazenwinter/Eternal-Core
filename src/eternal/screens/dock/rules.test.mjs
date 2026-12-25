// Core 3.3.0 (S3): the dock's rules. Run with: node --test src/eternal/screens/dock/rules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { BLACK_AFTER_MS, DIM_AFTER_MS, clockText, dockDraws, dockShows, dockWord, endsAt, frameLine, gateLine, idleStage, pickPage, playingFor, timeLeft, tintFrom, troubleShows } from "./rules.ts";

const quiet = (ms) => ({ pin: "", game: false, film: false, song: false, quietMs: ms });

test("the page follows the TV: a game, a film, a song, then Home", () => {
  assert.equal(pickPage({ ...quiet(0), game: true, song: true }), "game");
  assert.equal(pickPage({ ...quiet(0), film: true, song: true }), "stremio");
  assert.equal(pickPage({ ...quiet(0), song: true }), "music");
  assert.equal(pickPage(quiet(0)), "home");
});

test("a pinned page stays while it has something to show", () => {
  assert.equal(pickPage({ ...quiet(0), pin: "music", game: true, song: true }), "music");
  assert.equal(pickPage({ ...quiet(0), pin: "music", game: true }), "game");
  assert.equal(pickPage({ ...quiet(DIM_AFTER_MS), pin: "home" }), "home");
});

test("nothing happening: a dim clock after 10 minutes, black after 30, never beside a game", () => {
  assert.equal(pickPage(quiet(DIM_AFTER_MS)), "idle");
  assert.equal(idleStage("idle", DIM_AFTER_MS), "dim");
  assert.equal(idleStage("idle", BLACK_AFTER_MS), "black");
  assert.equal(pickPage({ ...quiet(BLACK_AFTER_MS), game: true }), "game");
  assert.equal(idleStage("game", BLACK_AFTER_MS), "awake");
});

test("time left and the end time", () => {
  assert.equal(timeLeft(600, 2460), "31 min left");
  assert.equal(timeLeft(0, 3840), "1 h 4 min left");
  assert.equal(timeLeft(undefined, 100), null);
  assert.equal(endsAt(0, 1860, new Date(2026, 11, 25, 21, 41), true), "Ends at 10:12 PM");
  assert.equal(endsAt(0, 1860, new Date(2026, 11, 25, 21, 41), false), "Ends at 22:12");
});

test("the clock follows his 12 or 24 hours", () => {
  assert.equal(clockText(new Date(2026, 11, 25, 9, 41), true, false), "9:41");
  assert.equal(clockText(new Date(2026, 11, 25, 0, 5), true), "12:05 AM");
  assert.equal(clockText(new Date(2026, 11, 25, 21, 41), false), "21:41");
});

test("the game page's lines", () => {
  assert.equal(frameLine(117, 98, 8.5), "Steady · 1% low 98 · 8.5 ms");
  assert.equal(frameLine(60, 30, null), "Uneven · 1% low 30");
  assert.equal(frameLine(null, null, null), null);
  assert.equal(playingFor(72), "Playing · 1 h 12 min");
  assert.equal(playingFor(5), "Playing · 5 min");
});

test("the dock shows only with the monitor, and beside a game only after the check passed", () => {
  assert.equal(dockShows({ on: true, monitor: false, game: false, gatePassed: true }), false);
  assert.equal(dockShows({ on: true, monitor: true, game: false, gatePassed: false }), true);
  assert.equal(dockShows({ on: true, monitor: true, game: true, gatePassed: false }), false);
  assert.equal(dockShows({ on: true, monitor: true, game: true, gatePassed: true }), true);
  assert.equal(dockShows({ on: false, monitor: true, game: false, gatePassed: true }), false);
});

test("the card's words", () => {
  assert.equal(dockWord("home", false), "Home");
  assert.equal(dockWord("music", true), "Music (pinned)");
  assert.equal(gateLine(null), "Off beside games until Core checks it on your PC");
  assert.equal(gateLine({ passed: true, cost: 0.42 }), "Beside games: costs 0.4% of a frame");
  assert.equal(gateLine({ passed: false, cost: 2.31 }), "Off beside games: it cost 2.3%");
  assert.equal(gateLine({ passed: true, cost: -0.2 }), "Beside games: costs 0.0% of a frame");
});

test("the game look's colour stays dark", () => {
  assert.equal(tintFrom(200, 100, 50), "rgb(90 45 23)");
  assert.equal(tintFrom(40, 20, 10), "rgb(40 20 10)");
});

test("the dock leaves the monitor to what plays there", () => {
  const all = { on: true, monitor: true, game: false, gatePassed: true };
  assert.equal(dockShows(all), true);
  assert.equal(dockShows({ ...all, taken: true }), false);
  assert.equal(dockShows({ ...all, game: true, taken: true }), false);
});

test("the frame-cost check measures the dock drawing, and nothing of it while it's hidden", () => {
  assert.equal(dockDraws({ shows: false, measuring: true, shown: true }), true);
  assert.equal(dockDraws({ shows: true, measuring: true, shown: false }), false);
  assert.equal(dockDraws({ shows: false, measuring: false, shown: true }), false);
  assert.equal(dockDraws({ shows: true, measuring: false, shown: false }), true);
});

test("a TV notice leaves the dock after a minute", () => {
  assert.equal(troubleShows(undefined, 1000), false);
  assert.equal(troubleShows(1000, 1000 + 59_000), true);
  assert.equal(troubleShows(1000, 1000 + 60_000), false);
});
