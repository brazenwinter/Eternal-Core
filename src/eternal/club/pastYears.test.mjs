// Core 3.4.0 (tour 25, M34Club). Run with: node --test src/eternal/club/pastYears.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { movePastYears, newestFocus, pastYears } from "./pastYears.ts";

const at = (y, m) => Date.UTC(y, m, 10);
const picks = [
  { t: "Okami", at: at(2026, 1) }, { t: "FF6", at: at(2026, 0) }, { t: "SotC", at: at(2026, 7) }, { t: "Banjo", at: at(2026, 7) },
  { t: "Chrono", at: at(2025, 10) }, { t: "Old", at: null },
];
const years = pastYears(picks, (p) => p.at);

test("years newest first, picks January to December, two in a month side by side, undated last", () => {
  assert.deepEqual(years.map((y) => y.year), ["2026", "2025", ""]);
  assert.deepEqual(years[0].games.map((p) => p.t), ["FF6", "Okami", "SotC", "Banjo"]);
  assert.equal(years[0].months[0], 0);
  assert.equal(years[0].months[7], 2);
  assert.equal(years[0].months[3], null);
});

test("starts on the newest pick; up to the months, sideways by month, up again changes year", () => {
  const start = newestFocus(years);
  assert.deepEqual(start, { year: 0, pick: 3, months: false });
  const onMonths = movePastYears(years, start, "up");
  assert.deepEqual(onMonths, { year: 0, pick: 3, months: true });
  assert.deepEqual(movePastYears(years, onMonths, "left"), { year: 0, pick: 1, months: true }, "August back to February");
  assert.equal(movePastYears(years, onMonths, "right"), null);
  assert.equal(movePastYears(years, onMonths, "up"), null, "no newer year");
  assert.deepEqual(movePastYears(years, { year: 0, pick: 0, months: false }, "down"), { year: 1, pick: 0, months: true });
  assert.deepEqual(movePastYears(years, { year: 1, pick: 0, months: true }, "up"), { year: 0, pick: 3, months: true });
  assert.deepEqual(movePastYears(years, { year: 1, pick: 0, months: false }, "down"), { year: 2, pick: 0, months: false });
});
