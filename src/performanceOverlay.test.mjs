import assert from "node:assert/strict";
import test from "node:test";
import { overlayLook, overlayStyled, overlaySwitched } from "./performanceOverlay.ts";

test("the overlay opens with every detail, on a full background, in white", () => {
  assert.deepEqual(overlayLook(undefined), { on: false, style: "full", background: 100, color: "white" });
  assert.deepEqual(overlaySwitched(undefined), { performanceOverlay: "full", performanceOverlayStyle: "full" });
});

test("on and off never change the style", () => {
  let saved = { performanceOverlay: "graph" };
  for (const on of [false, true, false, true]) {
    saved = { ...saved, ...overlaySwitched(saved) };
    assert.equal(overlayLook(saved).on, on);
    assert.equal(overlayLook(saved).style, "graph");
  }
});

test("a style is seen at once when the overlay is on, and waits when it is off", () => {
  assert.deepEqual(overlayStyled({ performanceOverlay: "full" }, "fps"), { performanceOverlayStyle: "fps", performanceOverlay: "fps" });
  const off = { performanceOverlay: "off", ...overlayStyled({ performanceOverlay: "off" }, "usage") };
  assert.equal(overlayLook(off).on, false);
  assert.equal(overlaySwitched(off).performanceOverlay, "usage");
});

test("a value that cannot be read never reaches the screen", () => {
  assert.equal(overlayLook({ performanceOverlayBackground: 140 }).background, 100);
  assert.equal(overlayLook({ performanceOverlayBackground: -3 }).background, 0);
  assert.equal(overlayLook({ performanceOverlayBackground: Number.NaN }).background, 100);
  assert.equal(overlayLook({ performanceOverlayColor: "pink", performanceOverlay: "all" }).color, "white");
});
