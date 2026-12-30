// Core 4.0.0 (play slice, board M40Gauges): the gauges page's rules. Run with: node --test src/eternal/achievements/gaugesModel.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { gaugesShow, lapText, lapTime, litSegments, ordinal, segmentTones, timeToShift, tireTone } from "./gaugesModel.ts";
import { FORZA_PORTS, forzaPortAllowed, isForzaGauges } from "./forzaGame.ts";

test("the revs bar fills white, then amber, then red, and red is time to shift", () => {
  assert.equal(litSegments(0), 0);
  assert.equal(litSegments(1), 30);
  const tones = segmentTones(25 / 30);
  assert.equal(tones.filter((tone) => tone === "white").length, 19);
  assert.equal(tones.filter((tone) => tone === "amber").length, 6);
  assert.equal(tones.filter((tone) => tone === "off").length, 5);
  assert.equal(timeToShift(25 / 30), false);
  assert.equal(timeToShift(27 / 30), true);
  assert.equal(segmentTones(1).filter((tone) => tone === "red").length, 4);
});

test("race words: position, best lap, lap", () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal), ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd"]);
  assert.equal(lapTime(102.63), "1:42.6");
  assert.equal(lapTime(65.04), "1:05.0");
  assert.equal(lapText(3), "Lap 3");
  assert.equal(lapText(null), null, "free roam: no lap");
});

test("tires and when the page shows", () => {
  assert.equal(tireTone(180), "ok");
  assert.equal(tireTone(241), "warm");
  assert.equal(tireTone(100), "warm");
  assert.equal(tireTone(280), "hot");
  assert.equal(gaugesShow(null), false);
  assert.equal(gaugesShow({ state: "waiting" }), true);
});

test("only Forza Horizon 6, and never Forza's own ports", () => {
  assert.equal(isForzaGauges("Forza Horizon 6"), true);
  assert.equal(isForzaGauges("Forza Horizon 6 Premium Edition"), true);
  assert.equal(isForzaGauges("Forza Horizon 5"), false);
  assert.equal(isForzaGauges("Forza Motorsport"), false);
  for (const port of [5200, 5250, 5300, 80]) assert.equal(forzaPortAllowed(port), false, String(port));
  assert.equal(forzaPortAllowed(5685), true);
  assert.ok(FORZA_PORTS.every(forzaPortAllowed));
});
