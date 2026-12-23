// Run with: node --test src/eternal/ingame/dialModel.test.mjs
// Core 3.0.0: the stick shortcuts' dial (boards ScStick, ScLeft): what it lights, dims and says, and the contract with the
// controls worker (src/eternal/controls/shortcuts.ts calls showDial / moveDial / hideDial / runIngameAction).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildDial, directionOf, isFullPush, reasonLines, resultLines, sameDial, slotLine, STICK_ACTIONS, wrongStick } from "./dialModel.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const base = { shown: true, stick: "right", context: null, x: 0, y: 0, result: null, ring: null, sign: false };
const emulator = (actions = []) => ({ kind: "emulator", emulator: "PCSX2", console: "PlayStation 2", actions });
const pc = (actions = []) => ({ kind: "pc", actions });
const all = (available, reasons = {}) => ["emu.save", "emu.load", "emu.ffToggle", "emu.rewind", "pc.clip30", "pc.gameMute", "pc.lossless", "pc.fps"]
  .map((id) => ({ id, available: available(id), reason: reasons[id] ?? null }));

test("the sticks' four directions are his signed-off map", () => {
  assert.deepEqual(STICK_ACTIONS.right, { up: "emu.save", right: "emu.ffToggle", down: "emu.load", left: "emu.rewind" });
  assert.deepEqual(STICK_ACTIONS.left, { up: "pc.clip30", right: "pc.lossless", down: "pc.gameMute", left: "pc.fps" });
});

test("a little movement lights nothing; a lean lights the way it points; a full push is what runs", () => {
  assert.equal(directionOf(0.1, -0.2), null);
  assert.equal(directionOf(0, -0.5), "up");
  assert.equal(directionOf(0.6, 0.2), "right");
  assert.equal(directionOf(-0.2, 0.7), "down");
  assert.equal(isFullPush(0, -0.5), false);
  assert.equal(isFullPush(0, -0.95), true);
});

test("Home held, right stick up in an emulator: Save is lit before anything runs (ScStick)", () => {
  const dial = buildDial({ ...base, context: emulator(all(() => true)), y: -0.6 });
  assert.equal(dial.lit, "up");
  assert.equal(dial.tone, "lit");
  assert.equal(dial.title, "Save your place");
  assert.equal(dial.sub, "Push all the way");
  assert.ok(dial.knob[1] < 0, "the knob leans up");
  const still = buildDial({ ...base, context: emulator(all(() => true)) });
  assert.equal(still.lit, null);
  assert.equal(still.tone, "plain");
});

test("held all the way down: the ring and Keep holding; let go and the ring goes (load waits for its hold)", () => {
  const ring = buildDial({ ...base, context: emulator(all(() => true)), y: 1, ring: 1000 });
  assert.equal(ring.ring, 1000);
  assert.equal(ring.title, "Load your save");
  assert.equal(ring.sub, "Keep holding");
  assert.equal(buildDial({ ...base, context: emulator(all(() => true)), y: 1 }).ring, null);
});

test("toward one the game can't do: dimmed, and why (No rewind here, PlayStation 2 can't)", () => {
  const context = emulator(all((id) => id !== "emu.rewind", { "emu.rewind": "no-rewind" }));
  const dial = buildDial({ ...base, context, x: -0.8 });
  assert.equal(dial.tone, "dim");
  assert.equal(dial.title, "No rewind here");
  assert.equal(dial.sub, "PlayStation 2 can't");
  assert.equal(dial.cells.find((cell) => cell.dir === "left").dim, true);
  assert.equal(dial.cells.find((cell) => cell.dir === "up").dim, false);
});

test("the wrong stick runs nothing: the dial is dimmed and names the other", () => {
  assert.equal(wrongStick("right", "pc"), true);
  assert.equal(wrongStick("left", "emulator"), true);
  assert.equal(wrongStick("right", "emulator"), false);
  const right = buildDial({ ...base, context: pc(), y: -1 });
  assert.equal(right.tone, "dim");
  assert.deepEqual([right.title, right.sub], ["Use the left stick", "It's the one for PC games"]);
  assert.ok(right.cells.every((cell) => cell.dim));
  const left = buildDial({ ...base, stick: "left", context: emulator(), y: -1 });
  assert.deepEqual([left.title, left.sub], ["Use the right stick", "It's the one for emulators"]);
});

test("anti-cheat: only Lossless Scaling is dimmed; the clip, the game's sound and the FPS counter still work (ScLeft)", () => {
  const context = { ...pc(all((id) => id !== "pc.lossless" && !id.startsWith("emu."), { "pc.lossless": "anti-cheat" })), antiCheat: "Easy Anti-Cheat" };
  const lossless = buildDial({ ...base, stick: "left", context, x: 1 });
  assert.equal(lossless.tone, "dim");
  assert.deepEqual([lossless.title, lossless.sub], ["Not in this game", "It has anti-cheat"]);
  for (const [x, y, title] of [[0, -1, "Last 30 seconds"], [0, 1, "Game sound"], [-1, 0, "FPS counter"]]) {
    const dial = buildDial({ ...base, stick: "left", context, x, y });
    assert.equal(dial.tone, "lit", title);
    assert.equal(dial.title, title);
  }
});

test("results: Saved with its slot, toggles say on or off, failures say what happened", () => {
  assert.deepEqual(resultLines({ id: "emu.save", state: "done", slot: "8" }, null), { title: "Saved", sub: "Slot 8", ok: true });
  assert.equal(resultLines({ id: "emu.load", state: "done", slot: null }, null).sub, "The slot you picked");
  assert.equal(slotLine({ slot: "newest" }), "Your newest save");
  assert.deepEqual(resultLines({ id: "emu.ffToggle", state: "done", on: true }, null), { title: "Fast-forward", sub: "On. Push again to stop", ok: true });
  assert.equal(resultLines({ id: "pc.gameMute", state: "done", on: true }, null).title, "Game muted");
  assert.equal(resultLines({ id: "pc.gameMute", state: "done", on: false }, null).title, "Game sound on");
  assert.equal(resultLines({ id: "pc.clip30", state: "done" }, null).title, "Clip saved");
  assert.equal(resultLines({ id: "pc.fps", state: "done", on: true }, null).title, "FPS counter on");
  const failed = resultLines({ id: "pc.clip30", state: "failed", message: "nothing recorded yet" }, null);
  assert.deepEqual(failed, { title: "That didn't work", sub: "Nothing recorded yet", ok: false });
  assert.deepEqual(resultLines({ id: "pc.clip30", state: "unavailable", reason: "clip-off" }, null),
    { title: "Turn it on first", sub: "Settings › Controllers › Capture", ok: false });
  assert.equal(reasonLines("not-installed", null).sub, "Not installed on this PC");
  assert.equal(reasonLines("admin", null).sub, "It runs as administrator");
});

test("a result shows two seconds (expires), then the overlay fades it by itself; a held one has no end", () => {
  const done = buildDial({ ...base, shown: false, context: emulator(), result: { title: "Saved", sub: "Slot 8", ok: true, until: 5000 } });
  assert.equal(done.panel, true);
  assert.equal(done.tone, "done");
  assert.equal(done.check, true);
  assert.equal(done.expires, 5000);
  const held = buildDial({ ...base, context: emulator(), x: -1, result: { title: "Rewinding", sub: "Let go to play on", ok: true, until: null } });
  assert.equal(held.expires, null);
  assert.equal(buildDial({ ...base, shown: false }).panel, false);
});

test("fast-forward's sign is part of the state; an unchanged dial isn't sent again", () => {
  const a = buildDial({ ...base, context: emulator(all(() => true)), y: -0.6, sign: true });
  assert.equal(a.sign, "ff");
  assert.equal(sameDial(a, buildDial({ ...base, context: emulator(all(() => true)), y: -0.6, sign: true })), true);
  assert.equal(sameDial(a, buildDial({ ...base, context: emulator(all(() => true)), y: 0.6, sign: true })), false);
  assert.equal(sameDial(null, a), false);
});

test("UI words have no em dashes", () => {
  const source = read("./dialModel.ts") + read("./actions.ts") + read("./Dial.tsx") + read("./settingsRows.ts");
  for (const match of source.matchAll(/t\("([^"]*)"/g)) assert.ok(!match[1].includes("\u2014"), match[1]);
});

test("the contract: the controls worker's calls are this module's exports, with the same ids", () => {
  const actions = read("./actions.ts");
  for (const name of ["runIngameAction", "showDial", "moveDial", "hideDial"]) {
    assert.match(actions, new RegExp(`export (async )?function ${name}\\(`), name);
  }
  assert.match(actions, /export async function runIngameAction\(id: IngameActionId, phase: IngamePhase\): Promise<IngameResult>/);
  assert.match(actions, /export function showDial\(stick: DialStick, game\?: IngameGame\)/);
  const shortcuts = read("../controls/shortcuts.ts");
  assert.match(shortcuts, /import\("\.\.\/ingame\/actions"\)/);
  for (const call of ["actions.showDial(", "actions.moveDial(", "actions.hideDial(", "actions.runIngameAction("]) assert.ok(shortcuts.includes(call), call);
  // The ids the controls map sends are the ones the dial and Rust know.
  const map = read("../controls/map.ts");
  const ids = [...map.matchAll(/\{ stick: "(left|right)", direction: "(\w+)", id: "([\w.]+)"/g)];
  assert.equal(ids.length, 8);
  for (const [, stick, direction, id] of ids) assert.equal(STICK_ACTIONS[stick][direction], id, `${stick} ${direction}`);
  const rust = read("../../../src-tauri/src/eternal/ingame/mod.rs");
  for (const [, , , id] of ids) assert.ok(rust.includes(`"${id}"`), `Rust knows ${id}`);
});

test("the dial is its own overlay window, never the main one, and only Rust's commands it needs are registered", () => {
  assert.match(read("../../main.tsx"), /get\("overlay"\) === "core-ingame"/);
  const capabilities = read("../../../src-tauri/capabilities/eternal-overlays.json");
  assert.ok(capabilities.includes("\"core-ingame\""));
  const build = read("../../../src-tauri/src/eternal/build_support.rs");
  for (const command of ["ingame_context", "ingame_action", "ingame_log", "ingame_dial", "ingame_dial_state", "ingame_clip_set"]) {
    assert.ok(build.includes(`"${command}"`), command);
  }
  // Animate only transform and opacity: no transitions or keyframes of anything else.
  const css = read("./dial.css");
  const topLevel = (text) => { const parts = [""]; let depth = 0;
    for (const ch of text) { if (ch === "(") depth++; if (ch === ")") depth--; if (ch === "," && depth === 0) parts.push(""); else parts[parts.length - 1] += ch; }
    return parts; };
  for (const match of css.matchAll(/transition:\s*([^;]+);/g)) {
    for (const part of topLevel(match[1])) {
      const property = part.trim().split(/\s+/)[0];
      assert.ok(["transform", "opacity", "none"].includes(property), `transition of ${property}`);
    }
  }
  for (const match of css.matchAll(/@keyframes [\w-]+ \{([^@]*?)\}\s*\}/g)) {
    for (const property of match[1].matchAll(/([\w-]+):/g)) assert.ok(["transform", "opacity"].includes(property[1]), property[1]);
  }
});
