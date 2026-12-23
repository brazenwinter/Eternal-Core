// Core 2.5.0: "What should RB do?" (board T24ControlRemap). Run with: node --test src/eternal/control/pickerModel.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { isRemap, normalBinding } from "./bindingData.ts";
import { describe, jump, openAt, pickerGroups, remember, step } from "./pickerModel.ts";

const groups = pickerGroups("rb", "RB", [{ value: "key:70", game: "Hades II" }, { value: "core:screenshot" }]);
const ids = (list) => list.map((group) => group.id);
const at = (pos) => groups[pos.group].items[pos.index];

test("seven groups, recent choices first", () => {
  assert.deepEqual(ids(groups), ["recent", "buttons", "sticks", "keyboard", "mouse", "media", "core"]);
  assert.deepEqual(groups[0].items.map((item) => [item.label, item.detail]), [
    ["Itself", "RB, as it is"], ["Nothing", "The game gets nothing"], ["Keyboard: F", "Used in Hades II"], ["Take a screenshot", "Core actions"],
  ]);
});

test("setting RB to F takes four presses: R2 three times lands on F, then A", () => {
  let pos = openAt(groups, undefined, "rb");
  assert.deepEqual(pos, { group: 0, index: 0 });
  for (let n = 0; n < 3; n++) pos = jump(groups, pos, 1);
  assert.equal(at(pos).value, "key:70");
  assert.equal(jump(groups, { group: groups.length - 1, index: 0 }, 1), null, "R2 past Core actions is the edge");
  assert.equal(jump(groups, { group: 0, index: 2 }, -1), null, "L2 before Recent is the edge");
});

test("the keyboard is a keyboard: Left and Right along a row, Up and Down to the key above or below", () => {
  const keyboard = groups.findIndex((group) => group.id === "keyboard");
  const f = groups[keyboard].items.findIndex((item) => item.value === "key:70");
  assert.equal(at(step(groups, { group: keyboard, index: f }, "right")).label, "G");
  assert.equal(at(step(groups, { group: keyboard, index: f }, "up")).label, "R");
  assert.equal(at(step(groups, { group: keyboard, index: f }, "down")).label, "V");
  const q = groups[keyboard].items.findIndex((item) => item.value === "key:81");
  assert.equal(at(step(groups, { group: keyboard, index: q }, "left")).label, "Tab");
  const tab = groups[keyboard].items.findIndex((item) => item.label === "Tab");
  assert.equal(step(groups, { group: keyboard, index: tab }, "left"), null, "a row's end is the edge");
  // Up from the top row leaves the keyboard for the last of Sticks and triggers; Down from the bottom row reaches Mouse.
  const esc = groups[keyboard].rows[0][0];
  assert.equal(groups[step(groups, { group: keyboard, index: esc }, "up").group].id, "sticks");
  const insert = groups[keyboard].rows.at(-1)[0];
  assert.equal(at(step(groups, { group: keyboard, index: insert }, "down")).label, "Left click");
});

test("lists run on from one group into the next", () => {
  const last = groups[1].items.length - 1;
  assert.deepEqual(step(groups, { group: 1, index: last }, "down"), { group: 2, index: 0 });
  assert.deepEqual(step(groups, { group: 1, index: 0 }, "up"), { group: 0, index: groups[0].items.length - 1 });
  assert.equal(step(groups, { group: 1, index: 0 }, "left"), null);
  assert.equal(step(groups, { group: 0, index: 0 }, "up"), null);
});

test("the list opens on the current binding, in its own group", () => {
  assert.equal(groups[openAt(groups, "key:70", "rb").group].id, "keyboard");
  assert.equal(groups[openAt(groups, "pad:a", "rb").group].id, "buttons");
  assert.equal(groups[openAt(groups, "key:179", "rb").group].id, "media");
  assert.deepEqual(openAt(groups, "pad:rb", "rb"), { group: 0, index: 0 });
});

test("recent choices: newest first, each once, at most four, never itself or nothing", () => {
  let recent = [];
  for (const value of ["key:70", "mouse:left", "key:70", "pad:rb", "none", "core:panel", "stick:ls_up", "key:32"]) recent = remember(recent, value, "Hades II", "rb");
  assert.deepEqual(recent.map((entry) => entry.value), ["key:32", "stick:ls_up", "core:panel", "key:70"]);
});

test("words for media keys and Core actions", () => {
  assert.equal(describe("key:179").label, "Play or pause");
  assert.equal(describe("core:record").label, "Record a clip");
  assert.equal(describe("pad:rt").group, "sticks");
});

test("a binding that only looks different is no remap (the 2.4.0 tour's RT RT callout)", () => {
  assert.equal(normalBinding(" pad:RT "), "pad:rt");
  assert.equal(isRemap("rt", "pad:RT"), false);
  assert.equal(isRemap("rt", "pad:rt"), false);
  assert.equal(isRemap("a", "pad:b"), true);
  assert.equal(isRemap("l4", "none"), false);
  assert.equal(isRemap("l4", "key:070"), true);
  assert.equal(normalBinding("key:070"), "key:70");
});
