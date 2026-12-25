// Core 3.1.0 (A4): the shortcut list in the words of the pad in his hand, with what it can't do dimmed and why.
import assert from "node:assert/strict";
import test from "node:test";
import { listContext, mouseRows, padNote, shortcutList, stripListLine } from "./shortcutRows.ts";
import { defaultShortcuts, NO_STICK_CLICK } from "./map.ts";
import { hasStickClick, listPress, NO_STICK_CLICK_KINDS, partProblem, selectName } from "./padButtons.ts";

const rows = (kind) => shortcutList(kind, defaultShortcuts()).flatMap((section) => section.rows);
const row = (kind, id) => rows(kind).find((entry) => entry.id === id);

test("the list has his five kinds and Home, and names the DualSense's own buttons", () => {
  const sections = shortcutList("dualsense", defaultShortcuts());
  assert.deepEqual(sections.map((section) => section.title), ["Home", "Core", "Mouse and keyboard", "Emulator", "PC game", "House", "Jarvis"]);
  assert.equal(row("dualsense", "core-home+a").press, "PS + ✕");
  assert.equal(row("dualsense", "core-home+a").does, "Screenshot");
  assert.equal(row("dualsense", "core-home+a").detail, "hold: record a clip");
  assert.equal(row("dualsense", "core-home+b").detail, "hold: mute all sound");
  assert.equal(row("dualsense", "jarvis-talk").press, "Hold touchpad");
  assert.equal(row("dualsense", "core-list").press, "PS + L3");
  assert.equal(row("dualsense", "core-list").dim, undefined);
  assert.equal(listContext("dualsense"), "DualSense, the one in your hand");
  assert.equal(listContext(null), "Your controller");
  // Nothing the DualSense has is dimmed, apart from what waits for later (the house).
  const dimmed = rows("dualsense").filter((entry) => entry.dim).map((entry) => entry.id).sort();
  assert.deepEqual(dimmed, ["house-dim", "house-scene"]);
});

test("pads with fewer buttons dim what they can't do, with why", () => {
  // N64: the C buttons are X and Y (the game gets them), no R2, the list is Home + Start held.
  assert.match(row("n64", "core-home+x").dim, /C buttons/);
  assert.match(row("n64", "core-home+y").dim, /C buttons/);
  assert.equal(row("n64", "core-louder").dim, "No R2 on this pad");
  assert.equal(row("n64", "core-quieter").dim, undefined);
  assert.equal(row("n64", "core-list").press, "Hold Home + Start");
  assert.equal(row("n64", "stick-emu.save").press, "Home + C buttons ↑");
  // Wii Remote: no shoulders, triggers or sticks.
  assert.equal(row("wiimote", "core-home+lb").dim, "No shoulder buttons");
  assert.equal(row("wiimote", "stick-pc.clip30").dim, "No sticks");
  assert.equal(row("wiimote", "core-list").press, "Hold Home + +");
  // The arcade stick: no sticks at all.
  assert.equal(row("arcade", "stick-emu.ffToggle").dim, "No sticks on this pad");
  assert.ok(padNote("arcade").includes("lock switch"));
  // An Xbox pad misses nothing but what waits.
  assert.equal(row("xbox", "core-home+menu").press, "Xbox + Menu");
  assert.equal(rows("xbox").filter((entry) => entry.dim).length, 2);
});

test("the list's press: L3, or Start held on pads with no stick to click; one list of those pads", () => {
  assert.deepEqual([...NO_STICK_CLICK_KINDS].sort(), [...NO_STICK_CLICK].sort());
  for (const kind of NO_STICK_CLICK) {
    assert.equal(hasStickClick(kind), false);
    assert.equal(listPress(kind).combo, "home+menu@hold");
    assert.ok(partProblem(kind, "l3"));
  }
  assert.equal(listPress("steam").combo, "home+l3");
  assert.equal(stripListLine("xbox"), "LS: every shortcut");
  assert.equal(stripListLine("gamecube"), "Hold Start: every shortcut");
  assert.equal(stripListLine(null), "L3: every shortcut");
  assert.equal(selectName("pro3"), "−");
  assert.equal(selectName(null), "Select");
});

test("the mouse and keyboard mode's map, in the pad's own words (3.3.0)", () => {
  assert.equal(row("xbox", "core-mouse").does, "Mouse and keyboard mode");
  assert.equal(row("xbox", "core-mouse").press, "Xbox + RS");
  assert.equal(row("dualsense", "core-mouse").detail, "△: the keyboard");
  assert.deepEqual(mouseRows("xbox").map((entry) => `${entry.press}: ${entry.does}`), [
    "Left stick: Move the pointer", "Right stick: Scroll", "A: Click", "X: Right click", "B: Escape", "Y: Keyboard on screen",
    "Menu: Enter", "D-pad: Arrow keys", "LB / RB: Back and forward", "LT / RT: Quieter or louder", "Hold Y: Keyboard on screen"]);
  // A pad with no stick to click has no way into the mode: the row says so. Its buttons still have their words.
  assert.equal(row("n64", "core-mouse").dim, "No stick to click");
  assert.equal(row("n64", "mouse-keyboard").dim, undefined);
  assert.equal(row("arcade", "mouse-move").dim, "No sticks on this pad");
});
