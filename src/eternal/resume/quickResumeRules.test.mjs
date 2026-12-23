// Run with: node --experimental-strip-types --test src/eternal/resume/quickResumeRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { gridStep, heldText, lastScreenshotOf, leftOffChoice, newestFirst } from "./quickResumeRules.ts";

test("the last screenshot is the newest screenshot of that game, never a clip", () => {
  const list = [
    { kind: "screenshot", gameId: "a", at: 1 }, { kind: "clip", gameId: "a", at: 9 },
    { kind: "screenshot", gameId: "a", at: 5 }, { kind: "screenshot", gameId: "b", at: 7 },
  ];
  assert.equal(lastScreenshotOf(list, "a").at, 5);
  assert.equal(lastScreenshotOf(list, "c"), null);
  assert.equal(lastScreenshotOf(null, "a"), null);
});

test("the grid is four to a line with Close all as its last place", () => {
  // 5 games + Close all = 6 places: 0 1 2 3 / 4 5
  assert.equal(gridStep(0, 5, "right"), 1);
  assert.equal(gridStep(3, 5, "right"), 3);
  assert.equal(gridStep(1, 5, "down"), 5);
  assert.equal(gridStep(3, 5, "down"), 5);
  assert.equal(gridStep(5, 5, "up"), 1);
  assert.equal(gridStep(5, 5, "right"), 5);
  assert.equal(gridStep(0, 0, "right"), 0);
});

test("held memory and order", () => {
  assert.equal(heldText(0), "");
  assert.equal(heldText(1.5 * 1024 ** 3), "1.5 GB");
  assert.equal(heldText(300 * 1024 ** 2), "300 MB");
  assert.deepEqual(newestFirst([{ suspendedAt: 1 }, { suspendedAt: 3 }]).map((g) => g.suspendedAt), [3, 1]);
});

test("where you left off: this suspend's picture, else the newer of the old picture and the last screenshot (2.5.0)", () => {
  const minute = 60_000;
  assert.deepEqual(leftOffChoice({ at: 10 * minute }, { at: 20 * minute }, 10 * minute), { from: "picture", kind: "suspended" });
  // Suspended again, but this time no picture was taken: the old one isn't "Suspended".
  assert.deepEqual(leftOffChoice({ at: 1 * minute }, { at: 2 * minute }, 30 * minute), { from: "shot", kind: "screenshot" });
  assert.deepEqual(leftOffChoice({ at: 5 * minute }, { at: 2 * minute }, null), { from: "picture", kind: "stopped" });
  assert.deepEqual(leftOffChoice({ at: 5 * minute }, null, null), { from: "picture", kind: "stopped" });
  assert.deepEqual(leftOffChoice(null, { at: 2 * minute }, 3 * minute), { from: "shot", kind: "screenshot" });
  assert.equal(leftOffChoice(null, null, null), null);
});
