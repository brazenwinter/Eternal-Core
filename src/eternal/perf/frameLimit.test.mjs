// Core 3.4.0: the frame limit for each game (board M34Frames) and room for Lossless Scaling.
import assert from "node:assert/strict";
import test from "node:test";
import { addedDelayMs, chillPlan, chillRestore, roomStart, roomStep } from "./frameLimitRules.ts";

test("Chill's lowest and highest both go to the limit, never crossing", () => {
  assert.deepEqual(chillPlan({ on: false, min: 30, max: 60 }, 90), [{ id: "chill_max", value: 90 }, { id: "chill_min", value: 90 }, { id: "chill", value: true }]);
  assert.deepEqual(chillPlan({ on: true, min: 60, max: 120 }, 48), [{ id: "chill_min", value: 48 }, { id: "chill_max", value: 48 }]);
  assert.deepEqual(chillPlan({ on: true, min: 60, max: 60 }, 60), []);
});

test("closing the game puts Chill back as it was", () => {
  assert.deepEqual(chillRestore({ on: true, min: 54, max: 54 }, { on: false, min: 30, max: 144 }),
    [{ id: "chill_max", value: 144 }, { id: "chill_min", value: 30 }, { id: "chill", value: false }]);
  assert.deepEqual(chillRestore({ on: true, min: 90, max: 90 }, { on: true, min: 40, max: 60 }),
    [{ id: "chill_min", value: 40 }, { id: "chill_max", value: 60 }]);
});

test("room starts from his limit, else the TV's rate shared by the multiplier", () => {
  assert.equal(roomStart(60, 120, "x2"), 60);
  assert.equal(roomStart(undefined, 120, "x2"), 60);
  assert.equal(roomStart(0, 120, "x3"), 40);
});

test("a full card lowers the limit a little, then Core stops", () => {
  assert.deepEqual(roomStep([99, 98, 97, 99, 96, 98], 60), { limit: 57, settled: false });
  assert.deepEqual(roomStep([99, 98, 88, 99, 96, 98], 57), { limit: 57, settled: true });
  assert.deepEqual(roomStep([99, 98], 57), { limit: 57, settled: false });
  assert.deepEqual(roomStep([99, 99, 99, 99, 99, 99], 30), { limit: 30, settled: true });
});

test("the added delay is about one real frame", () => {
  assert.equal(addedDelayMs(60), 17);
  assert.equal(addedDelayMs(0), null);
});

test("Core 3.4.0 (M34Motion3): the frame limit's line keeps its last twelve points and clears when the limit goes", async () => {
  const { nextHistory } = await import("./frameLimitRules.ts");
  assert.deepEqual(nextHistory([60, 57], 54), [60, 57, 54]);
  assert.deepEqual(nextHistory(Array.from({ length: 12 }, (_, i) => i), 99).length, 12);
  assert.deepEqual(nextHistory([60], null), []);
});
