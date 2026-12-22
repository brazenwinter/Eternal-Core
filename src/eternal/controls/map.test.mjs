// Core 2.3.0: the controls map (map.ts) keeps his rules (22 Dec): one meaning per button and gesture where a screen can be,
// two hold lengths only, no hold View (but the small pads' L3 stand-in), no B for Home, the flick only on a notice, and
// shortcuts that are always chords (or a back button alone), unique, never a stand-in.
import assert from "node:assert/strict";
import test from "node:test";
import * as map from "./map.ts";

const { MAP, MEANINGS, SCOPES, ALTERNATIVES, scopesOf, buttonsOf } = map;

test("no button, gesture and scope means two things (bar the L2/R2 alternatives)", () => {
  const alternative = (a, b) => ALTERNATIVES.some(([x, y]) => x === a && y === b || x === b && y === a);
  const seen = new Map();
  for (const meaning of MEANINGS) {
    const binding = MAP[meaning];
    for (const button of buttonsOf(binding)) for (const scope of scopesOf(binding)) {
      const key = `${button}|${binding.gesture}|${scope}`;
      const other = seen.get(key);
      assert.ok(!other || alternative(other, meaning), `${key} is both ${other} and ${meaning}`);
      seen.set(key, meaning);
    }
  }
});

test("every meaning has a label and real scopes", () => {
  for (const meaning of MEANINGS) {
    assert.ok(MAP[meaning].label.trim(), meaning);
    for (const scope of scopesOf(MAP[meaning])) assert.ok(SCOPES.includes(scope), `${meaning}: ${scope}`);
  }
});

test("only two hold lengths: 0.6 s and 1 s with a ring", () => {
  assert.deepEqual([...map.HOLD_LENGTHS], [600, 1000]);
  assert.equal(map.HOLD_MS, 600);
  assert.equal(map.CONFIRM_MS, 1000);
  for (const meaning of MEANINGS) {
    const ms = map.holdMsOf(MAP[meaning].gesture);
    assert.ok(ms === 0 || map.HOLD_LENGTHS.includes(ms), `${meaning} holds ${ms} ms`);
  }
});

test("no hold View (Settings is gone from it) and B never means Home", () => {
  for (const meaning of MEANINGS) {
    const binding = MAP[meaning];
    if (binding.button === "view") assert.equal(binding.gesture, "tap", `${meaning} holds View`);
    if (buttonsOf(binding).includes("b")) assert.notEqual(meaning, "home", "B means Home");
  }
  assert.equal(MAP.home.button, "l3");
  assert.equal(MAP.home.gesture, "hold");
  // The one View hold allowed: the small pads' stand-in for hold L3, on pads with no stick click.
  for (const [pad, stands] of Object.entries(map.STAND_INS)) {
    for (const [button, words] of Object.entries(stands)) {
      if (/hold\s*(−|view)/i.test(words)) assert.equal(button, "holdL3", `${pad}: ${button} is a View hold`);
    }
  }
});

test("the flick clears only on a notice; X is options in Activities too", () => {
  assert.deepEqual([...scopesOf(MAP.clear)], ["notice"]);
  assert.equal(MAP.clear.gesture, "flick");
  assert.ok(scopesOf(MAP.options).includes("notice"));
  assert.equal(MAP.options.button, "x");
  assert.equal(MAP.search.button, "y");
  assert.equal(MAP.jarvis.button, "y");
  assert.equal(MAP.jarvis.gesture, "hold");
});

test("meaningOf picks the screen's own alternative, else the list's ends", () => {
  assert.equal(map.meaningOf("lt", "tap", "screen"), "listEnds");
  assert.equal(map.meaningOf("lt", "tap", "screen", (m) => m === "subTabs"), "subTabs");
  assert.equal(map.meaningOf("x", "tap", "notice"), "options");
  assert.equal(map.meaningOf("y", "hold", "screen"), "jarvis");
  assert.equal(map.meaningOf("lb", "tap", "player"), "playerStep");
  assert.equal(map.sideOf("tabs", "rb"), 1);
  assert.equal(map.sideOf("tabs", "lb"), -1);
});

test("shortcut defaults are chords, unique, never a single button, Home or a stand-in", () => {
  const combos = map.SHORTCUT_ACTIONS.flatMap((action) => action.defaultCombo ? [action.defaultCombo] : []);
  assert.equal(new Set(combos).size, combos.length);
  assert.ok(combos.length >= 7);
  for (const combo of combos) {
    assert.equal(map.comboProblem(combo), undefined, combo);
    assert.ok(map.parseCombo(combo).buttons.includes("view"), combo);
  }
  assert.equal(map.comboProblem("x"), "single");
  assert.equal(map.comboProblem("view+home"), "home");
  assert.equal(map.comboProblem("view+up"), "standIn");
  assert.equal(map.comboProblem("r4"), undefined);
  assert.equal(map.comboKey({ buttons: ["x", "view"], gesture: "hold" }), "view+x@hold");
  assert.deepEqual(map.parseCombo("view+down@confirm"), { buttons: ["view", "down"], gesture: "confirm" });
  // Picture in picture stays on in games; the rest start off there.
  for (const action of map.SHORTCUT_ACTIONS) assert.equal(action.inGames, action.id === "pip", action.id);
});

test("hints come from the map", () => {
  assert.deepEqual(map.hint("options"), ["x", "Options"]);
  assert.deepEqual(map.hint("jarvis"), ["y", "Hold: Jarvis"]);
  assert.deepEqual(map.hint("tabs"), [["lb", "rb"], "Tabs"]);
  assert.deepEqual(map.hint("back", "Close"), ["b", "Close"]);
  assert.equal(map.hint("clear")[0], "r3");
  assert.ok(map.usualHint("x", "Options"));
  assert.ok(!map.usualHint("x", "Share"));
});
