// Core 3.0.0: Core Control's gyro, trackpads, sets and presses on the page (boards M3Gyro to M3Layouts).
// Run with: node --test src/eternal/control/gyro/model.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { applyInSet, capabilities, effective, GYRO_DEFAULT, layoutStatus, motionStops, newSet, pressUsed, pressWaits, PRESSES_DEFAULT,
  setChanges, setChips, showsOverGame, stepChoice, stepSensitivity, stepTurn, tidyPresses, whensFor, withStops } from "./model.ts";

const profile = () => ({
  version: 1, id: "default.steam2026", name: "Default", kind: "steam2026", game: null, gameName: null, bindings: { b: "key:27" }, turbo: {},
  shift: { button: "", bindings: {} }, sticks: {}, triggers: {}, socd: "", rumble: { strength: 100, low: true, high: true, feel: "sent" },
  dualsense: { lt: "off", rt: "off" }, gyro: { ...GYRO_DEFAULT }, pads: {}, presses: {}, sets: [],
});

test("only controllers with a gyro get a Gyro stop, and only real pads get pad stops (M3Pads)", () => {
  assert.deepEqual(motionStops("steam2026", false).map(([id]) => id), ["m3:gyro", "m3:trackpad_l", "m3:trackpad_r"]);
  assert.deepEqual(motionStops("dualsense", false).map(([id]) => id), ["m3:gyro", "m3:touchpad"]);
  assert.deepEqual(motionStops("dualsense", true).map(([id]) => id), ["m3:gyro", "m3:touchpad", "m3:trackpad_l", "m3:trackpad_r"]);
  assert.deepEqual(motionStops("pro3", false).map(([id]) => id), ["m3:gyro"]);
  for (const kind of ["xbox", "gamecube", "n64", "arcade", "wiimote", "generic"]) assert.deepEqual(motionStops(kind, false), [], kind);
  assert.equal(capabilities("steam2026").grip, true);
  assert.deepEqual(whensFor("dualsense"), ["lt_half", "touch", "always"]);
  assert.deepEqual(whensFor("pro3"), ["lt_half", "always"]);
});

test("the stops sit right after the sticks", () => {
  const names = [["ls", "Left stick"], ["rs", "Right stick"], ["a", "A"]];
  assert.deepEqual(withStops(names, [["m3:gyro", "Gyro"]]).map(([id]) => id), ["ls", "rs", "m3:gyro", "a"]);
  assert.deepEqual(withStops([["a", "A"]], [["m3:gyro", "Gyro"]]).map(([id]) => id), ["m3:gyro", "a"]);
});

test("stepping choices stops at the ends; sensitivity and the full turn step sensibly", () => {
  assert.equal(stepChoice(["off", "mouse", "stick"], "mouse", 1), "stick");
  assert.equal(stepChoice(["off", "mouse", "stick"], "stick", 1), undefined);
  assert.equal(stepSensitivity(3, 1), 3.5);
  assert.equal(stepSensitivity(3, -1), 2.75);
  assert.equal(stepSensitivity(0.5, -1), 0.5);
  assert.equal(stepTurn(1840, 1), 1850);
  assert.equal(stepTurn(100, -1), 100);
});

test("a button set keeps only what differs from Gameplay (M3Sets)", () => {
  const draft = profile();
  draft.sets.push(newSet("driving", (control) => ["l5", "r5"].includes(control), []));
  assert.equal(draft.sets[0].switch, "l5");
  assert.equal(draft.sets[0].name, "Driving");
  applyInSet(draft, 1, (view) => { view.bindings.a = "key:32"; view.gyro = { ...view.gyro, mode: "stick", stickTo: "ls" }; view.bindings.b = "key:27"; });
  assert.deepEqual(draft.sets[0].bindings, { a: "key:32" }); // b is the same as Gameplay's, so it isn't kept
  assert.equal(draft.sets[0].gyro.mode, "stick");
  assert.equal(draft.bindings.a, undefined); // Gameplay untouched
  assert.equal(setChanges(draft.sets[0]), 2);
  assert.equal(effective(draft, 1).bindings.a, "key:32");
  assert.equal(effective(draft, 0).bindings.a, undefined);
  // Changing it back to Gameplay's drops it from the set.
  applyInSet(draft, 1, (view) => { delete view.bindings.a; view.gyro = { ...GYRO_DEFAULT }; });
  assert.deepEqual(draft.sets[0].bindings, {});
  assert.equal(draft.sets[0].gyro, null);
  // At 0 the change is Gameplay's own.
  applyInSet(draft, 0, (view) => { view.bindings.x = "key:88"; });
  assert.equal(draft.bindings.x, "key:88");
});

test("clearing in a set what Gameplay has is kept as nothing, rumble stays the profile's, a half-made with stays (3.4.0)", () => {
  const draft = profile();
  draft.presses = { rb: { ...PRESSES_DEFAULT, long: "key:71" } };
  draft.bindings.touchpad = "mouse:left";
  draft.sets.push(newSet("menus", (control) => ["l5"].includes(control), []));
  applyInSet(draft, 1, (view) => { view.presses = tidyPresses({ ...view.presses, rb: { ...PRESSES_DEFAULT } }); delete view.bindings.touchpad; });
  assert.deepEqual(draft.sets[0].presses.rb, PRESSES_DEFAULT);
  assert.equal(draft.sets[0].bindings.touchpad, "none");
  assert.equal(effective(draft, 1).bindings.touchpad, "none");
  applyInSet(draft, 1, (view) => { view.rumble = { ...view.rumble, feel: "crisp" }; });
  assert.equal(draft.rumble.feel, "crisp");
  assert.deepEqual(Object.keys(tidyPresses({ a: { ...PRESSES_DEFAULT, with: "lb" } })), ["a"]);
});

test("a second set takes the next free switch button, and the chips offer room for up to three", () => {
  const draft = profile();
  draft.sets.push(newSet("menus", (control) => ["l5", "r5"].includes(control), []));
  draft.sets.push(newSet("own", (control) => ["l5", "r5"].includes(control), draft.sets.map((set) => set.switch)));
  assert.deepEqual(draft.sets.map((set) => set.switch), ["l5", "r5"]);
  assert.deepEqual(setChips(draft).map((chip) => chip.label), ["Gameplay", "Menus", "My set", "+ Your own"]);
  draft.sets.push(newSet("own", () => false, []));
  assert.equal(draft.sets[2].switch, "");
  assert.equal(setChips(draft).some((chip) => chip.add), false);
  assert.deepEqual(setChips(profile()).map((chip) => chip.label), ["Gameplay", "+ Add a set"]);
});

test("kinds of press: a long or double press makes the quick press wait; unused entries are dropped", () => {
  assert.equal(pressWaits({ ...PRESSES_DEFAULT, long: "key:71" }), true);
  assert.equal(pressWaits({ ...PRESSES_DEFAULT, down: "key:32" }), false);
  assert.equal(pressUsed({ ...PRESSES_DEFAULT, with: "lb" }), false); // a with-button without a binding does nothing
  assert.equal(pressUsed({ ...PRESSES_DEFAULT, with: "lb", withBinding: "key:81" }), true);
  assert.deepEqual(Object.keys(tidyPresses({ rb: { ...PRESSES_DEFAULT, long: "key:71" }, a: { ...PRESSES_DEFAULT } })), ["rb"]);
});

test("layout status words and what the small Jarvis panel shows", () => {
  assert.deepEqual(layoutStatus("fits"), { text: "Fits", tone: "fits" });
  assert.deepEqual(layoutStatus("steam"), { text: "Stays with Steam", tone: "steam" });
  assert.deepEqual(layoutStatus("2 left out"), { text: "2 left out", tone: "some" });
  assert.equal(showsOverGame("listening"), true);
  assert.equal(showsOverGame("idle"), false);
  assert.equal(showsOverGame("firstTime"), false);
});

test("the right trackpad's click is read on bit 21 (rpad), never the \"…\" button's bit 26 (join of pads and gyro)", async () => {
  const { readFileSync } = await import("node:fs");
  const band = readFileSync(new URL("./MotionBand.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.doesNotMatch(band, /SDL_INDEX\.misc2/, "the live pad column must not read the \"…\" button for the right pad's press");
  assert.match(band, /control === "rpad" \? SDL_INDEX\.extra/);
  const controls = readFileSync(new URL("../controls.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(controls, /extra: 21, misc2: 26/);
});
