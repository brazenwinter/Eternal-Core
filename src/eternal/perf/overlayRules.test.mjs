// Run with: node --test src/eternal/perf/overlayRules.test.mjs
// Core 2.3.0: the FPS overlay's one switch (his 2.2.0 tour, "fps never turns off even when toggled off").
import assert from "node:assert/strict";
import test from "node:test";
import { chooseOverlay, overlayChoice, overlayShown } from "./overlayRules.ts";

test("Off turns the overlay off for the game in front, even when that game has its own level", () => {
  const saved = { level: "fps", games: { elden: "full" } };
  assert.equal(overlayShown(saved, false, "elden").on, true, "2.2.0's bug: the game's own level kept it on");
  const { overlay, pinned } = chooseOverlay(saved, "elden", "off");
  assert.equal(pinned, false);
  assert.equal(overlay.games.elden, "off");
  assert.equal(overlayShown(overlay, pinned, "elden").on, false);
  assert.equal(overlayChoice(overlay, pinned, "elden", "compact"), "off");
});

test("a level turns it on, at that level, for the game in front with its own entry", () => {
  const saved = { level: "fps", games: { elden: "off" } };
  const { overlay, pinned } = chooseOverlay(saved, "elden", "graph");
  assert.equal(pinned, true);
  assert.deepEqual(overlayShown(overlay, pinned, "elden"), { on: true, level: "graph" });
  assert.equal(overlay.level, "fps", "the other games keep the Control Center's level");
});

test("with no game, or a game without its own level, the pin and the level decide", () => {
  const off = chooseOverlay({ level: "full" }, null, "off");
  assert.deepEqual(overlayShown(off.overlay, off.pinned, null), { on: false, level: "full" });
  const on = chooseOverlay({}, "hades", "fps");
  assert.equal(on.overlay.games, undefined, "no entry is made for a game that had none");
  assert.deepEqual(overlayShown(on.overlay, on.pinned, "hades"), { on: true, level: "fps" });
});

test("what a tile shows is what the overlay does", () => {
  for (const pinned of [false, true]) {
    for (const own of [undefined, "off", "fps", "full"]) {
      const saved = { level: "graph", games: own ? { g: own } : {} };
      const shown = overlayShown(saved, pinned, "g");
      assert.equal(overlayChoice(saved, pinned, "g", "compact") === "off", !shown.on);
    }
  }
});

// Core 2.5.0: the tile is a switch (his 2.4.0 tour: three flashes over the game to reach Off).
import { overlayStep, overlayToggle } from "./overlayRules.ts";

test("A toggles between Off and the last level, never through the others", () => {
  assert.equal(overlayToggle("full", "full"), "off");
  assert.equal(overlayToggle("fps", "fps"), "off");
  assert.equal(overlayToggle("off", "graph"), "graph");
  assert.equal(overlayToggle("off", "full"), "full");
  assert.equal(overlayToggle("off", "compact"), "compact");
  assert.equal(overlayToggle("off", "nonsense"), "fps");
});

test("L2/R2 step the level and stop at the ends, never reaching Off", () => {
  assert.equal(overlayStep("fps", 1), "graph");
  assert.equal(overlayStep("graph", 1), "full");
  assert.equal(overlayStep("full", 1), null);
  assert.equal(overlayStep("fps", -1), null);
  assert.equal(overlayStep("full", -1), "graph");
  assert.equal(overlayStep("compact", -1), "graph");
  assert.equal(overlayStep("compact", 1), "full");
});
