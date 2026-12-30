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
  // 4.0.0 (tour 7): Down from the covers lands on the nearest cover in the older year, never on its months.
  assert.deepEqual(movePastYears(years, { year: 0, pick: 0, months: false }, "down"), { year: 1, pick: 0, months: false });
  assert.deepEqual(movePastYears(years, { year: 1, pick: 0, months: true }, "up"), { year: 0, pick: 3, months: true });
  assert.deepEqual(movePastYears(years, { year: 1, pick: 0, months: false }, "down"), { year: 2, pick: 0, months: false });
});

test("4.0.0: Down goes straight to the nearest cover in the next year, and each month sits over its own covers", async () => {
  const { monthColumns, nearestPick, monthOf } = await import("./pastYears.ts");
  const list = [
    { t: "Jan26", at: at(2026, 0) }, { t: "Aug26", at: at(2026, 7) }, { t: "Nov26", at: at(2026, 10) },
    { t: "Feb25", at: at(2025, 1) }, { t: "Jul25", at: at(2025, 6) }, { t: "Jul25b", at: at(2025, 6) }, { t: "Dec25", at: at(2025, 11) },
  ];
  const y = pastYears(list, (p) => p.at);
  // From August 2026 the nearest 2025 cover is July (one month off), not February, the year's first pick.
  const down = movePastYears(y, { year: 0, pick: 1, months: false }, "down");
  assert.deepEqual(down, { year: 1, pick: 1, months: false });
  assert.equal(y[1].games[down.pick].t, "Jul25");
  // From November 2026: December 2025 (one off) beats July.
  assert.equal(y[1].games[movePastYears(y, { year: 0, pick: 2, months: false }, "down").pick].t, "Dec25");
  assert.equal(nearestPick(y[1], 0, 0), 0, "January finds February");
  assert.equal(monthOf(y[1], 2), 6);
  // The month columns: twelve, each holding the covers of its month in order, empty ones holding none.
  const columns = monthColumns(y[1]);
  assert.equal(columns.length, 12);
  assert.deepEqual(columns[6].picks, [1, 2], "two picks in July sit side by side under July");
  assert.deepEqual(columns[1].picks, [0]);
  assert.deepEqual(columns[3].picks, []);
  assert.deepEqual(columns.flatMap((column) => column.picks), [0, 1, 2, 3], "every cover once, in order");
});
