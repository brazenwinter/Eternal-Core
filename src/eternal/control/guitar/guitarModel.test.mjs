// Core 3.1.0, his CRKD Gibson guitar (boards M31Guitar, M31GuitarParts). Run with: node --test src/eternal/control/guitar/guitarModel.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CALLOUTS, GUITAR_MENU, KEYBOARD_LINES, MENU_CHIPS, STRIP, TABS, TUNE_DEFAULT, changeable, clampTune, keyboardLine, litParts,
  panelRows, resetTune, restWords, scopeOf, stepRow, tuneFor, withTune } from "./guitarModel.ts";
import { keepsOwnButtons, kindOf, menuMap } from "../menuMap.ts";
import { identify } from "../../pads/identify.ts";
import { SETS, placesOf, setFor, spotsFor } from "../photos/photoModel.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("Core knows the guitar by its ids and by its name", () => {
  for (const [vendor, product, name] of [[0x0351, 0x2000, "Controller (Xbox One For Windows)"], [0x0351, 0x1000, ""], [0x3651, 0x1000, ""], [0x1430, 0x0001, "Guitar Hero Xplorer"]]) {
    assert.equal(identify(vendor, product, name).kind, "guitar", `${vendor.toString(16)}:${product.toString(16)}`);
    assert.equal(kindOf(vendor, product, name), "guitar");
  }
  assert.equal(identify(0x0351, 0x2000, "").label, "CRKD Gibson guitar");
  assert.equal(identify(0x045e, 0x0b13, "Xbox Wireless Controller").kind, "xbox");
  assert.equal(identify(0x0351, 0x9999, "Nitro Deck").kind, "generic");
});

test("in Core's menus: strum up and down, green A, red B, yellow Y, blue X, orange LB", () => {
  // The buttons each part arrives as are the ones Core's menus give those jobs (src/input.ts BUTTONS).
  const input = read("../../../input.ts");
  const buttons = new Map([...input.matchAll(/\[(\d+), "([a-z0-9]+)"\]/g)].map(([, index, action]) => [Number(index), action]));
  const want = { "Green fret": "a", "Red fret": "b", "Yellow fret": "y", "Blue fret": "x", "Orange fret": "lb", "Strum up": "up", "Strum down": "down" };
  for (const [part, index, action] of GUITAR_MENU) {
    assert.equal(action, want[part], part);
    assert.equal(buttons.get(index), action, `${part} arrives as button ${index}`);
  }
  assert.deepEqual(MENU_CHIPS.map((chip) => chip.label), ["A, open", "B, back", "Y, search", "X, options", "LB, page left", "Strum, up and down"]);
  // No profile changes them: the guitar keeps its own buttons, even with a profile that would swap A and B.
  assert.ok(keepsOwnButtons("guitar") && !keepsOwnButtons("xbox"));
  const remap = read("../uiRemap.ts");
  assert.equal((remap.match(/keepsOwnButtons\(kind\)\) return null/g) ?? []).length, 2, "both ways uiRemap names a pad");
  assert.ok(menuMap({ bindings: { a: "pad:b", b: "pad:a" }, sticks: {} }), "an Xbox profile still swaps (the guitar is left out before this)");
});

test("the whammy and tilt never light or move anything while the guitar rests", () => {
  // Microsoft's table: the whammy rests full left (right stick X), tilt is the right stick's Y.
  assert.equal(litParts(0, [0, 0, -32768, 0, 0, 0], null).size, 0);
  assert.equal(litParts(0, [0, 0, -32768, 0, 0, 0], -32768).size, 0);
  assert.ok(litParts(0, [0, 0, 20000, 0, 0, 0], -32768).has("whammy"));
  // Resting in the middle: a little noise is nothing, a full push is the whammy.
  assert.equal(litParts(0, [0, 0, 900, 0, 0, 0], 0).size, 0);
  assert.ok(litParts(0, [0, 0, 32767, 0, 0, 0], 0).has("whammy"));
  assert.ok(litParts(0, [0, 0, -32768, -20000, 0, 0], null).has("tilt"));
  // Frets by their SDL bits (A 0, B 1, X 2, Y 3, LB 9), strum on D-pad up (11) and down (12).
  const lit = litParts((1 << 0) | (1 << 9) | (1 << 12), [0, 0, -32768, 0, 0, 0], null);
  assert.deepEqual([...lit].sort(), ["a", "dpad", "lb"]);
});

test("the page is laid out as the board draws it", () => {
  assert.deepEqual([...TABS], ["Buttons", "Whammy and tilt", "Setup", "Check"]);
  assert.deepEqual(STRIP.map((entry) => entry.label), ["Frets", "Strum bar", "Whammy bar", "Tilt", "Left stick", "Right stick", "CTRL", "Back D-pad"]);
  assert.deepEqual(CALLOUTS.map((call) => `${call.title}: ${call.sub}`).sort(),
    ["Frets: Green, red, yellow, blue, orange", "Strum bar: Strum up and down", "Tilt: Star Power", "Whammy bar: Bends held notes"]);
  const rows = panelRows("whammy", TUNE_DEFAULT, null);
  const text = rows.map((row) => row.kind === "section" ? `# ${row.label}` : `${row.label}: ${row.value}`);
  assert.deepEqual(text, ["Does: Whammy", "Rest point: Found when it connects", "Dead spot: 5%", "Sensitivity: 100%", "# Tilt", "Does: Star Power",
    "How far to tilt: Set in CRKD's app", "# Set these on the guitar", "Slider on the lower edge: PC", "Dial around the Xbox button: 1"]);
  assert.equal(restWords(-32768), "Full left");
  assert.equal(restWords(120), "In the middle");
  assert.deepEqual(changeable(rows).map((row) => row.id), ["whammy", "deadzone", "sensitivity", "tilt"]);
  assert.ok(panelRows("ctrl", TUNE_DEFAULT, null).some((row) => row.value === "Yours to set in CRKD's app"));
});

test("whammy and tilt changes apply to Guitar Hero II only, or every guitar game", () => {
  assert.equal(scopeOf(undefined), "gh2");
  assert.deepEqual(tuneFor({}, "gh2"), TUNE_DEFAULT);
  let settings = withTune({}, "all", { deadzone: 10 });
  assert.equal(tuneFor(settings, "gh2").deadzone, 10, "Guitar Hero II follows every guitar game until it has its own");
  settings = withTune(settings, "gh2", { sensitivity: 150, tilt: "none" });
  assert.deepEqual(tuneFor(settings, "gh2"), { whammy: "whammy", deadzone: 10, sensitivity: 150, tilt: "none" });
  assert.deepEqual(tuneFor(settings, "all"), { ...TUNE_DEFAULT, deadzone: 10 });
  assert.equal(tuneFor(resetTune(settings, "gh2"), "gh2").sensitivity, 100);
  assert.deepEqual(clampTune({ deadzone: 90, sensitivity: 0, whammy: "x" }), { whammy: "whammy", deadzone: 50, sensitivity: 10, tilt: "star" });
  // Left and Right on the rows.
  const [does, , dead, sense] = panelRows("whammy", TUNE_DEFAULT, null);
  assert.deepEqual(stepRow(does, TUNE_DEFAULT, 1), { whammy: "none" });
  assert.equal(stepRow(does, TUNE_DEFAULT, -1), null);
  assert.deepEqual(stepRow(dead, TUNE_DEFAULT, 1), { deadzone: 6 });
  assert.deepEqual(stepRow(sense, TUNE_DEFAULT, -1), { sensitivity: 95 });
  assert.equal(stepRow(dead, { ...TUNE_DEFAULT, deadzone: 0 }, -1), null);
});

test("Rust reads the same settings the page writes (eternal.guitar: gh2 and all, in percent)", () => {
  const rust = read("../../../../src-tauri/src/eternal/guitar.rs");
  assert.match(rust, /eternal.*"guitar"/s);
  for (const key of ['"gh2"', '"all"', '"deadzone"', '"sensitivity"', '"whammy"', '"tilt"', '"none"']) assert.ok(rust.includes(key), key);
  // Every region's Guitar Hero II, and nothing else switches PCSX2 to the guitar.
  for (const serial of ["SLUS-21447", "SLES-54442", "SLUS-29198", "SLED-54509"]) assert.ok(rust.includes(serial), serial);
  const emulators = read("../../../../src-tauri/src/emulators.rs");
  const branch = emulators.slice(emulators.indexOf('} else if profile.preset == "pcsx2" {'), emulators.indexOf('} else if profile.preset == "duckstation" {'));
  assert.match(branch, /crate::eternal::guitar::prepare_pcsx2\(/, "PCSX2's launch asks guitar.rs");
  assert.equal((emulators.match(/guitar::prepare_pcsx2\(/g) ?? []).length, 1, "only PCSX2's launch");
});

test("his pictures can hold the guitar, and its parts light on them", () => {
  assert.deepEqual(SETS.guitar, { front: "gtr", back: "gtrb", top: "gtre" });
  assert.deepEqual(setFor("guitar"), SETS.guitar);
  assert.deepEqual(placesOf("guitar", "a"), [["front", "fret-green"], ["front", "btn-a"]]);
  const picture = { name: "gtr", path: "", w: 3600, h: 1340, parts: { "fret-green": [2900, 520], strum: [1310, 640], whammy: [700, 1010] } };
  const spots = spotsFor("guitar", picture, "front", ["a", "dpad", "whammy"]);
  assert.deepEqual(spots.map((spot) => spot.id), ["a", "dpad", "whammy"]);
  assert.ok(spots.every((spot) => spot.w > 0 && spot.w < 12 && spot.x > 0 && spot.x < 100));
});

test("dial on 9: Core says so, never the same line twice in a row", () => {
  let at = -1;
  const said = [];
  for (let n = 0; n < 4; n++) { at = keyboardLine(at); said.push(KEYBOARD_LINES[at]); }
  for (let n = 1; n < said.length; n++) assert.notEqual(said[n], said[n - 1]);
  for (const line of KEYBOARD_LINES) { assert.match(line, /dial|Dial/); assert.match(line, /1/); assert.ok(!line.includes("—")); }
});
