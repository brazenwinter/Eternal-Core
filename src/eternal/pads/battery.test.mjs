// Core 3.1.0 (A3): the battery chip's words and its two notices, once each per run down.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { chipFor, createNoticeTracker, LOW_PERCENT, noticeLine } from "./battery.ts";

const pct = (percent, charging = false) => ({ kind: "percent", percent, charging, source: "sdl" });

test("a chip says the percent, amber under 20%, a bolt while charging, Wired with no number", () => {
  assert.deepEqual(chipFor(pct(58)), { text: "58%", fill: 58, charging: false, low: false, wired: false });
  assert.equal(chipFor(pct(LOW_PERCENT - 1)).low, true);
  assert.equal(chipFor(pct(LOW_PERCENT)).low, false);
  assert.equal(chipFor(pct(12, true)).low, false, "charging is never amber");
  assert.equal(chipFor(pct(12, true)).charging, true);
  assert.deepEqual(chipFor({ kind: "wired" }), { text: "Wired", fill: null, charging: false, low: false, wired: true });
  assert.equal(chipFor({ kind: "noBattery" }).wired, true);
  assert.equal(chipFor({ kind: "unknown" }).text, "");
  assert.equal(chipFor({ kind: "level", level: "low", source: "xinput" }).low, true);
  assert.equal(chipFor(pct(57.9)).text, "57%");
});

test("the notices come at 15% and 5%, once each per charge", () => {
  const seen = createNoticeTracker();
  const run = (values) => values.map((value) => seen(1, typeof value === "number" ? pct(value) : value) ?? null);
  assert.deepEqual(run([30, 20, 16, 15, 14, 12, 6, 5, 4, 3]), [null, null, null, 15, null, null, null, 5, null, null]);
  // Charging re-arms both; a reading that wobbles round 15 doesn't tell twice.
  assert.deepEqual(run([pct(4, true), 18, 15, 16, 15, 14]), [null, null, 15, null, null, null]);
  // Back above 25% re-arms too; a pad first seen at 4% says 5% only.
  assert.deepEqual(run([40, 15]), [null, 15]);
  const fresh = createNoticeTracker();
  assert.equal(fresh(2, pct(4)), 5);
  assert.equal(fresh(2, pct(3)), undefined);
  // A wired pad never tells.
  assert.equal(fresh(3, { kind: "wired" }), undefined);
});

test("notice words vary and name the pad and the percent; no em dashes", () => {
  const lines = new Set([0, .4, .8].map((pick) => noticeLine("Steam Controller", 15, 15, pick)));
  assert.equal(lines.size, 3);
  for (const line of lines) assert.match(line, /Steam Controller.*15%/);
  assert.match(noticeLine("DualSense", 5, 5, 0), /5%/);
  const source = readFileSync(new URL("./battery.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.ok(!source.includes("—"));
});
