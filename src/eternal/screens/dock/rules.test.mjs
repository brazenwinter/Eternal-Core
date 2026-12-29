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

// Core 3.4.0 (tour 10 to 12, M34Dock): the dock in his hands, and the speed check by itself.
test("dock stops: three cards, then each open window; moves stop at edges", async () => {
  const { dockStops, dockMove } = await import("./rules.ts");
  const rows = dockStops("game", { windows: [{ id: "game:1" }, { id: "film" }] });
  assert.deepEqual(rows, [["music", "friends", "notices"], ["window:game:1", "window:film"]]);
  assert.deepEqual(dockStops("game", { windows: [] }), [["music", "friends", "notices"]]);
  assert.deepEqual(dockMove(rows, { row: 0, col: 0 }, "right"), { row: 0, col: 1 });
  assert.equal(dockMove(rows, { row: 0, col: 0 }, "left"), null);
  assert.equal(dockMove(rows, { row: 0, col: 0 }, "up"), null);
  assert.deepEqual(dockMove(rows, { row: 0, col: 2 }, "down"), { row: 1, col: 1 });
  assert.deepEqual(dockMove(rows, { row: 1, col: 0 }, "up"), { row: 0, col: 0 });
});

test("the speed check runs by itself once, beside a game that has drawn a while, never when measured", async () => {
  const { autoCheckDue, AUTO_CHECK_AFTER_S } = await import("./rules.ts");
  const base = { on: true, monitor: true, game: true, playedSeconds: AUTO_CHECK_AFTER_S, measured: false, tried: false, measuring: false };
  assert.equal(autoCheckDue(base), true);
  assert.equal(autoCheckDue({ ...base, playedSeconds: 10 }), false);
  assert.equal(autoCheckDue({ ...base, measured: true }), false);
  assert.equal(autoCheckDue({ ...base, tried: true }), false);
  assert.equal(autoCheckDue({ ...base, measuring: true }), false);
  assert.equal(autoCheckDue({ ...base, on: false }), false);
});

// Core 3.5.0 (tour 3, board T34Dock): the monitor answers with or without a game.
test("every page a controller lands on has something selected", async () => {
  const { dockStops } = await import("./rules.ts");
  assert.deepEqual(dockStops("home", { windows: [], start: [{ id: "a" }, { id: "b" }] }), [["music", "friends", "notices"], ["start:a", "start:b"]]);
  assert.deepEqual(dockStops("home", { windows: [] }), [["music", "friends", "notices"]]);
  assert.deepEqual(dockStops("stremio", { windows: [] }), [["film"]]);
  for (const page of ["home", "game", "stremio"]) assert.ok(dockStops(page, { windows: [] }).flat().length > 0, page);
});

test("with a controller here the page is one it can work, never lyrics or the idle clock", async () => {
  const { pickPage, DIM_AFTER_MS } = await import("./rules.ts");
  const base = { pin: "", game: false, film: false, song: true, quietMs: DIM_AFTER_MS * 4, hands: true };
  assert.equal(pickPage(base), "home");
  assert.equal(pickPage({ ...base, pin: "music" }), "home");
  assert.equal(pickPage({ ...base, game: true }), "game");
  assert.equal(pickPage({ ...base, film: true }), "stremio");
  assert.equal(pickPage({ ...base, hands: false, quietMs: 0 }), "music", "without a controller nothing changes");
});

test("a controller shows the dock beside a game without waiting for the speed check", async () => {
  const { dockShows, autoCheckDue, AUTO_CHECK_AFTER_S } = await import("./rules.ts");
  assert.equal(dockShows({ on: true, monitor: true, game: true, gatePassed: false }), false);
  assert.equal(dockShows({ on: true, monitor: true, game: true, gatePassed: false, hands: true }), true);
  assert.equal(dockShows({ on: true, monitor: true, game: true, gatePassed: false, hands: true, taken: true }), false);
  assert.equal(dockShows({ on: false, monitor: true, game: false, gatePassed: true, hands: true }), false);
  const due = { on: true, monitor: true, game: true, playedSeconds: AUTO_CHECK_AFTER_S + 1, measured: false, tried: false, measuring: false };
  assert.equal(autoCheckDue({ ...due, hands: true }), false, "the check never hides the dock under a controller");
});

test("the monitor says why it can't take a controller", async () => {
  const { dockRefusal } = await import("./rules.ts");
  assert.equal(dockRefusal({ on: true, twoScreens: false }), "");
  assert.equal(dockRefusal({ on: false, twoScreens: false }), "dockOff");
  assert.equal(dockRefusal({ on: true, twoScreens: true }), "twoScreens");
});

test("X offers only the choices of what's focused", async () => {
  const { dockOptions } = await import("./rules.ts");
  assert.deepEqual(dockOptions("music", true).map((o) => o.label), ["Pause", "Next song", "Previous song"]);
  assert.deepEqual(dockOptions("start:42", false).map((o) => o.id), ["start:42", "page:42"]);
  assert.equal(dockOptions("nothing", false).length, 0);
});

test("Start on the TV: Quick Resume first, then the last played, three at most", async () => {
  const { startList, playedLine } = await import("./rules.ts");
  const now = new Date(2027, 0, 9, 21, 41).getTime();
  const day = 86_400;
  const game = (id, lastPlayed, extra = {}) => ({ id, name: id, installed: true, hidden: false, lastPlayed, playtimeMinutes: 41 * 60, ...extra });
  const games = [game("old", now / 1000 - 9 * day), game("yday", now / 1000 - day), game("app", now / 1000, { kind: "app" }),
    game("hid", now / 1000, { hidden: true }), game("never", null), game("glass", now / 1000 - 30 * day), game("gone", now / 1000, { installed: false })];
  const list = startList(games, ["glass"], now);
  assert.deepEqual(list.map((item) => item.game.id), ["glass", "yday", "old"]);
  assert.equal(list[0].line, "In Quick Resume");
  assert.equal(list[1].line, "Yesterday, 41 h");
  assert.equal(list[2].line, "Last week, 41 h");
  assert.equal(playedLine(now / 1000 - 60, 25, now), "Today, 25 min");
  assert.equal(playedLine(now / 1000 - 3 * day, 0, now), "3 days ago");
});
