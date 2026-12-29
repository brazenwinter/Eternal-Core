// Core 3.4.0 (drawing 27). Run with: node --test src/eternal/streams/top10Rules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { dayKey, rollDay, topMarks } from "./top10Rules.ts";

test("the day is this PC's calendar day", () => {
  assert.equal(dayKey(new Date(2027, 0, 9, 23, 59)), "2027-01-09");
});

test("no marks on the first day", () => {
  const saved = rollDay(null, "2027-01-09", ["a", "b", "c"]);
  assert.equal(saved.prev, undefined);
  assert.deepEqual(topMarks(saved.ids, saved.prev), [null, null, null]);
});

test("a new day compares with the last one seen; the same day keeps it", () => {
  const first = rollDay(null, "2027-01-08", ["a", "b", "c", "d"]);
  const next = rollDay(first, "2027-01-09", ["c", "a", "b", "e"]);
  assert.deepEqual(next.prev, { day: "2027-01-08", ids: ["a", "b", "c", "d"] });
  const again = rollDay(next, "2027-01-09", ["c", "a", "b", "e"]);
  assert.deepEqual(again.prev, next.prev);
  assert.deepEqual(topMarks(again.ids, again.prev), [{ kind: "up", by: 2 }, { kind: "down", by: 1 }, { kind: "down", by: 1 }, { kind: "new" }]);
});

test("only ten, and an unchanged place has no mark", () => {
  const ids = Array.from({ length: 14 }, (_, i) => `t${i}`);
  const saved = rollDay({ day: "2027-01-08", ids }, "2027-01-09", ids);
  assert.equal(saved.ids.length, 10);
  assert.ok(topMarks(saved.ids, saved.prev).every((mark) => mark === null));
});
