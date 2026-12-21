// Run with: node --experimental-strip-types --test src/eternal/control/menuMap.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { kindOf, menuMap, menuSticks } from "./menuMap.ts";

const profile = (bindings, sticks = {}) => ({ bindings, sticks });

test("an untouched profile changes nothing in the menus", () => {
  assert.equal(menuMap(profile({})), null);
  assert.equal(menuMap(profile({ a: "pad:a" })), null);
  assert.equal(menuMap(null), null);
});

test("swapped buttons swap in the menus too", () => {
  const map = menuMap(profile({ a: "pad:b", b: "pad:a" }));
  assert.equal(map.get(0), "b");
  assert.equal(map.get(1), "a");
});

test("keys, the mouse, sticks and nothing keep Core's own action", () => {
  assert.equal(menuMap(profile({ x: "key:32", y: "mouse:left", lb: "stick:ls_up", rb: "none" })), null);
});

test("Home, capture, View and Menu are never remapped, and nothing becomes View or Menu", () => {
  assert.equal(menuMap(profile({ home: "pad:a", menu: "pad:b", view: "pad:x", capture: "pad:y" })), null);
  assert.equal(menuMap(profile({ y: "pad:menu" })), null);
});

test("a profile that leaves no A or no B isn't used in the menus", () => {
  assert.equal(menuMap(profile({ a: "pad:x" })), null);
  assert.equal(menuMap(profile({ b: "pad:y" })), null);
  const moved = menuMap(profile({ a: "pad:x", x: "pad:a" }));
  assert.equal(moved.get(0), "x");
  assert.equal(moved.get(2), "a");
});

test("the D-pad and shoulders can be remapped", () => {
  const map = menuMap(profile({ lb: "pad:rb", rb: "pad:lb", up: "pad:down", down: "pad:up" }));
  assert.equal(map.get(4), "rb");
  assert.equal(map.get(12), "down");
});

test("kinds match Core Control's Rust", () => {
  assert.equal(kindOf(0x054c, 0x0ce6, "DualSense Wireless Controller"), "dualsense");
  assert.equal(kindOf(0x045e, 0x0b13, "Xbox Wireless Controller"), "xbox");
  assert.equal(kindOf(0x2dc8, 0x6009, "8BitDo Pro 3"), "pro3");
  assert.equal(kindOf(0x28de, 0x1102, ""), "steam");
  assert.equal(kindOf(null, null, "Some pad"), "generic");
});

test("stick deadzones apply only when changed", () => {
  assert.equal(menuSticks(profile({}, {}), [0.1, 0, 0, 0]), null);
  assert.equal(menuSticks(profile({}, { ls: { inner: 6, outer: 98 } }), [0.1, 0, 0, 0]), null);
  const out = menuSticks(profile({}, { ls: { inner: 25, outer: 98 } }), [0.2, 0, 0.2, 0]);
  assert.equal(out[0], 0); // drift inside the deadzone is gone
  assert.equal(out[2], 0.2); // the right stick is untouched
  const full = menuSticks(profile({}, { ls: { inner: 25, outer: 98 } }), [1, 0, 0, 0]);
  assert.equal(full[0], 1);
});
