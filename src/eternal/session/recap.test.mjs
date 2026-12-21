// Run with: node --experimental-strip-types --test src/eternal/session/recap.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { durationText, recapLine, weekStart, worthRecap } from "./recap.ts";

test("duration reads in seconds, minutes and hours", () => {
  assert.equal(durationText(30), "30 sec");
  assert.equal(durationText(65), "1 min");
  assert.equal(durationText(20 * 60), "20 min");
  assert.equal(durationText(3600), "1 hour");
  assert.equal(durationText(4800), "1 hour 20 min");
  assert.equal(durationText(2 * 3600 + 5 * 60), "2 hours 5 min");
  assert.equal(durationText(0), "0 sec");
});

test("the recap line names the game and the week's count", () => {
  assert.equal(recapLine({ name: "Hades", seconds: 4800, week: 3 }),
    "Played 1 hour 20 min of Hades · 3 sessions this week");
  assert.equal(recapLine({ name: "Hades", seconds: 120, week: 1 }),
    "Played 2 min of Hades · 1 session this week");
  assert.equal(recapLine({ name: "Hades", seconds: 120, week: null }), "Played 2 min of Hades");
  assert.equal(recapLine({ name: null, seconds: 120, week: null }), "Played for 2 min");
});

test("a session has to be a real game and last a few seconds", () => {
  assert.equal(worthRecap(30, true), true);
  assert.equal(worthRecap(4, true), false);
  assert.equal(worthRecap(30, false), false);
  assert.equal(worthRecap(undefined, true), false);
  assert.equal(worthRecap(NaN, true), false);
});

test("the week starts on Monday before the given time", () => {
  // Monday 21 Dec 2026 itself is week start, and the Sunday before belongs to the prior week.
  const monday = new Date(2026, 11, 21, 0, 0, 0);
  const start = new Date(weekStart(monday) * 1000);
  assert.equal(start.getDay(), 1);
  assert.equal(start.getDate(), 21);
  assert.equal(start.getHours(), 0);
  const sunday = new Date(2026, 11, 20, 23, 59, 0);
  const prev = new Date(weekStart(sunday) * 1000);
  assert.equal(prev.getDay(), 1);
  assert.equal(prev.getDate(), 14);
  assert.equal(prev.getHours(), 0);
});
