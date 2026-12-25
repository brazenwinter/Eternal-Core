import assert from "node:assert/strict";
import test from "node:test";
import { coreScreen, keptPatch, placeScreens, screenLine, screenNames, secondsLeft, sizeWord, stacked } from "./rules.ts";

const tv = { id: "1|tv", name: "LG TV", device: "1", primary: false, x: 2560, y: -300, width: 3840, height: 2160, hz: 120, hdr: true };
const desk = { id: "2|desk", name: "Desk monitor", device: "2", primary: true, x: 0, y: 0, width: 2560, height: 1440, hz: 165, hdr: false };

test("a screen's line says its size, rate and HDR only while it's on", () => {
  assert.equal(screenLine(tv), "4K · 120 Hz · HDR");
  assert.equal(screenLine(desk), "1440p · 165 Hz");
  assert.equal(sizeWord(3440, 1440), "3440 × 1440");
  assert.equal(sizeWord(1920, 1080), "1080p");
});

test("two of the same model are told apart", () => {
  const names = screenNames([{ id: "a", name: "LG TV" }, { id: "b", name: "LG TV" }, { id: "c", name: "Dell" }]);
  assert.deepEqual([...names.values()], ["LG TV (1)", "LG TV (2)", "Dell"]);
});

test("Core's screen is the chosen one, else Windows' main one", () => {
  const status = { screens: [desk, tv], chosen: tv.id, away: false, trying: null };
  assert.equal(coreScreen(status), tv);
  assert.equal(coreScreen({ ...status, chosen: null }), desk);
  assert.equal(coreScreen({ ...status, screens: [] }), undefined);
});

test("the picture keeps Windows' arrangement, inside the box, nobody overlapping", () => {
  const box = { width: 700, height: 140 };
  const [a, b] = placeScreens([desk, tv], box);
  assert.ok(a.left < b.left && b.top < a.top, "the desk monitor is left of the TV and a little lower");
  assert.ok(a.left + a.width < b.left);
  for (const place of [a, b]) {
    assert.ok(place.left >= 0 && place.top >= 0 && place.left + place.width <= box.width && place.top + place.height <= box.height);
  }
  assert.ok(Math.abs(b.width / a.width - 1.5) < 1e-9);
  assert.deepEqual(placeScreens([], box), []);
});

test("only screens above one another put their words inside", () => {
  assert.equal(stacked([desk, tv]), false);
  assert.equal(stacked([desk, { ...tv, x: 0, y: -2160 }]), true);
});

test("the countdown never goes under zero, and keeping saves only what's new", () => {
  assert.equal(secondsLeft(15_000, 3_100), 12);
  assert.equal(secondsLeft(15_000, 99_000), 0);
  assert.deepEqual(keptPatch(tv.id, undefined), { outputDisplay: tv.id, outputMainInGaming: true });
  assert.deepEqual(keptPatch(tv.id, false), { outputDisplay: tv.id });
  assert.deepEqual(keptPatch("primary", undefined), { outputDisplay: "primary" });
});
