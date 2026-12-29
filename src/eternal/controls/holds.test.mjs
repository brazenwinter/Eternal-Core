// Core 2.4.0: the one hold rule (holdEngine.ts), proven with a fake clock, as the 2.3.0 review asks: "a hold with no repeat
// signals still finishes at 1 second, a release at 0.2 s is a tap, a release at 0.6 s does nothing. Another test fails if
// any tile ranks above the bottom row." Plus: Start is sent on press, and the Steam Controller's "..." never captures.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { TAP_WINDOW_MS, holdLogLine, runHold, SILENCE_MS } from "./holdEngine.ts";
import { CONFIRM_MS, HOLD_MS, TAP_LIMIT_MS } from "./map.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

/** A fake clock: `advance(ms)` moves time on and runs every timer that falls due, in order. */
function fakeClock() {
  let now = 0;
  const timers = new Set();
  return {
    now: () => now,
    every(ms, tick) { const timer = { ms, tick, next: now + ms }; timers.add(timer); return () => timers.delete(timer); },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        let due;
        for (const timer of timers) if (timer.next <= end && (!due || timer.next < due.next)) due = timer;
        if (!due) break;
        now = due.next;
        due.next += due.ms;
        due.tick();
      }
      now = end;
    },
  };
}

/** A hold of `ms` whose button reads `button()`; answers what happened. */
function hold(ms, button) {
  const clock = fakeClock();
  const seen = { outcome: undefined, at: undefined, calls: 0 };
  const run = runHold({ ms, clock, read: () => button(clock.now()), onEnd: (outcome, held) => { seen.outcome = outcome; seen.at = held; seen.calls++; } });
  return { clock, seen, run };
}

test("the tap length is the controls map's, and there are still only two hold lengths", () => {
  assert.equal(TAP_WINDOW_MS, TAP_LIMIT_MS);
  assert.deepEqual([HOLD_MS, CONFIRM_MS], [600, 1000]);
});

test("a 1 s hold with no repeat signals at all still finishes at 1 s (the button is read, not the repeats)", () => {
  const { clock, seen } = hold(CONFIRM_MS, () => "down");
  clock.advance(999);
  assert.equal(seen.outcome, undefined, "not before 1 s");
  clock.advance(30);
  assert.deepEqual(seen.outcome, { result: "done" });
  assert.ok(seen.at >= 1000 && seen.at <= 1020, `finished at ${seen.at} ms`);
  clock.advance(2000);
  assert.equal(seen.calls, 1, "ends once");
});

test("let go at 0.2 s: a tap", () => {
  const { clock, seen } = hold(CONFIRM_MS, (t) => t < 200 ? "down" : "up");
  clock.advance(400);
  assert.deepEqual(seen.outcome, { result: "tap" });
  assert.ok(seen.at < 250);
});

test("let go at 0.6 s on a 1 s hold: nothing happens", () => {
  const { clock, seen } = hold(CONFIRM_MS, (t) => t < 600 ? "down" : "up");
  clock.advance(2000);
  assert.deepEqual(seen.outcome, { result: "cancel", reason: "early" });
});

test("a 0.6 s hold finishes at 0.6 s; let go at 0.5 s does nothing", () => {
  const done = hold(HOLD_MS, () => "down");
  done.clock.advance(HOLD_MS + 20);
  assert.deepEqual(done.seen.outcome, { result: "done" });
  const early = hold(HOLD_MS, (t) => t < 500 ? "down" : "up");
  early.clock.advance(1000);
  assert.deepEqual(early.seen.outcome, { result: "cancel", reason: "early" });
});

test("a moment with no controller to read doesn't end a hold; two seconds of nothing does", () => {
  const blip = hold(CONFIRM_MS, (t) => t > 300 && t < 700 ? "unknown" : "down");
  blip.clock.advance(1100);
  assert.deepEqual(blip.seen.outcome, { result: "done" });
  const gone = hold(5000, (t) => t > 100 ? "unknown" : "down");
  gone.clock.advance(SILENCE_MS + 200);
  assert.deepEqual(gone.seen.outcome, { result: "cancel", reason: "silence" });
});

test("the mouse taking over, or the screen cancelling, ends it with nothing done", () => {
  const mouse = hold(CONFIRM_MS, (t) => t > 300 ? "pointer" : "down");
  mouse.clock.advance(1200);
  assert.deepEqual(mouse.seen.outcome, { result: "cancel", reason: "pointer" });
  const owner = hold(CONFIRM_MS, () => "down");
  owner.clock.advance(500);
  owner.run.cancel("owner");
  owner.clock.advance(1000);
  assert.deepEqual(owner.seen.outcome, { result: "cancel", reason: "owner" });
});

test("a press the controllers never showed as down waits for its release instead of reading as a tap", () => {
  const { clock, seen, run } = hold(CONFIRM_MS, () => "up");
  clock.advance(300);
  assert.equal(seen.outcome, undefined);
  clock.advance(800);
  assert.deepEqual(seen.outcome, { result: "done" }, "its 'up' says nothing; held past the length it finishes");
  const tap = hold(CONFIRM_MS, () => "up");
  tap.clock.advance(150);
  tap.run.release();
  assert.deepEqual(tap.seen.outcome, { result: "tap" });
});

test("a key or a pointer (no reading) ends on release: early is a tap, past the length is done", () => {
  const clock = fakeClock();
  let outcome;
  const run = runHold({ ms: CONFIRM_MS, clock, onEnd: (result) => { outcome = result; } });
  clock.advance(150);
  run.release();
  assert.deepEqual(outcome, { result: "tap" });
});

test("each hold's one log line says finished, tapped, or cancelled and why", () => {
  assert.match(holdLogLine("Sleep (Control Center)", "a", { result: "tap" }, 120, 1000), /^\[core:hold\] Sleep \(Control Center\): a tapped/);
  assert.match(holdLogLine("Close game (Now Playing)", "a", { result: "done" }, 1004, 1000), /held a finished/);
  assert.match(holdLogLine("x", "a", { result: "cancel", reason: "early" }, 600, 1000), /cancelled, let go after a tap but before the end/);
});

test("2.3.0's repeat watchdog is gone from both hold faces", () => {
  const press = read("../hold.tsx");
  assert.ok(!/PAD_SILENCE_MS|\.seen\s*=/.test(press), "hold.tsx no longer keeps a hold alive on repeats");
  assert.match(press, /corePadState\(action\)/);
  const shell = read("./hold.ts");
  assert.ok(!/coreHeldMs/.test(shell), "pressOrHold reads the button, not coreHeldMs");
  assert.match(shell, /corePadState\(action\)/);
});

test("one Close helper: Now Playing, Quick Resume, the Control Center and the game page all use useHoldToCloseFully", () => {
  assert.ok(!/useHoldForGood/.test(read("../controlCenter/options.tsx").replace(/\/\/.*$/gm, "")), "useHoldForGood is gone");
  for (const file of ["../controlCenter/slotPanels.tsx", "../../components/QuickMenu.tsx", "../../views/Details.tsx"]) {
    assert.match(read(file), /useHoldToCloseFully\(/, file);
    assert.ok(!/useHoldForGood\(/.test(read(file)), file);
  }
  assert.equal((read("../controlCenter/slotPanels.tsx").match(/useHoldToCloseFully\(/g) ?? []).length, 2, "Quick Resume and Now Playing");
});

// The Control Center's bottom row (Sleep, Close game, Restart) listens at CENTER_PRIORITY + 1 = Layer.update + 11. A Quick
// settings tile's own layer above that must only be there while the tile has the focus: 2.3.0's Bluetooth tile was always
// there at Layer.update + 12, and every held A on the bottom row stopped halfway.
const BOTTOM_ROW = 11;
const TILE_FILES = ["../controlCenter/bluetooth.tsx", "../controlCenter/audioMenu.tsx", "../controlCenter/quickExtras.tsx",
  "../../components/QuickSettingsControls.tsx"];

/** Every useInput call inside a component whose name ends in Tile: its priority and its active argument. */
function tileLayers(text) {
  const out = [];
  const starts = [...text.matchAll(/function (\w*Tile)\s*\(/g)];
  starts.forEach((start, index) => {
    const body = text.slice(start.index, starts[index + 1]?.index ?? text.length);
    for (const call of body.matchAll(/useInput\(/g)) {
      let depth = 0, i = call.index + "useInput".length;
      for (; i < body.length; i++) {
        if (body[i] === "(") depth++;
        else if (body[i] === ")" && --depth === 0) break;
      }
      const args = body.slice(call.index, i);
      const tail = args.slice(args.lastIndexOf("}") + 1); // after the handler: ", priority, active[, …]"
      const [, priority = "", active = ""] = tail.split(/,(?![^(]*\))/).map((part) => part.trim());
      out.push({ tile: start[1], priority, active });
    }
  });
  return out;
}

test("no Quick settings tile ranks above the Control Center's bottom row unless it has the focus", () => {
  let seen = 0;
  for (const file of TILE_FILES) {
    for (const layer of tileLayers(read(file))) {
      seen++;
      const above = /Layer\.update\s*\+\s*(\d+)/.exec(layer.priority);
      const rank = above ? Number(above[1]) : /CENTER_PRIORITY\s*\+\s*(\d+)/.test(layer.priority) ? 10 + Number(/\+\s*(\d+)/.exec(layer.priority)[1]) : -1;
      if (rank > BOTTOM_ROW) assert.match(layer.active, /focus/i, `${file} ${layer.tile}: a layer at ${layer.priority} that isn't focus-only (${layer.active})`);
    }
  }
  assert.ok(seen >= 1, "the Bluetooth tile's layer is found");
});

test("the test above catches 2.3.0's Bluetooth tile", () => {
  const old = `export function BluetoothTile({ focused }) {
  useInput((action, repeat) => {
    if (action !== "x") return false;
    return "silent";
  }, Layer.update + 12, !!dashboard && !!radio?.present);
}`;
  const [layer] = tileLayers(old);
  assert.equal(layer.priority, "Layer.update + 12");
  assert.doesNotMatch(layer.active, /focus/i);
});

test("Start is sent on press (so hold Start reaches a widget's full page), View and Start together stay picture in picture", () => {
  const input = read("../../input.ts");
  assert.match(input, /menuDown && !viewDown && pair\.single === "menu" && !pair\.chord && !chordLatch/);
  assert.match(input, /out\.add\("menu"\)/);
  assert.match(input, /!pair\.sent && !chordLatch/, "a Start already sent isn't sent again when let go");
});

test("the Steam Controller's quick access button is Activities, never a screenshot", () => {
  const input = read("../../input.ts");
  assert.match(input, /coreQuickAccess\(pad\)[^\n]*out\.add\("r3"\)/);
  const guide = read("../../../src-tauri/src/guide.rs");
  assert.match(guide, /!super::valve_pad\(&pad\.identity\) && (!pad\.identity\.steam_controller\(\) && )?pressed\(pad\.handle, 15\)/);
});

test("Core 3.4.0 (N0349): a controller that drops out mid-hold never confirms it", () => {
  const gone = hold(CONFIRM_MS, (t) => t < 500 ? "down" : "unknown");
  gone.clock.advance(1500);
  assert.equal(gone.seen.outcome, undefined, "not done at the ring's end with no controller");
  gone.clock.advance(SILENCE_MS);
  assert.deepEqual(gone.seen.outcome, { result: "cancel", reason: "silence" });
});

test("Core 3.4.0 (N1205): a stall doesn't turn a tap into a hold", () => {
  // A clock whose timer is held up for 900 ms right after the press, as when the interface freezes.
  let now = 0;
  let timer;
  const clock = { now: () => now, every(ms, tick) { timer = tick; return () => { timer = undefined; }; } };
  let outcome;
  const run = runHold({ ms: CONFIRM_MS, clock, read: () => (now < 100 ? "down" : "up"), onEnd: (result) => { outcome = result; } });
  for (now = 20; now <= 80; now += 20) timer?.();
  now = 1080; // the tap was let go at 0.1 s, but nothing ran until now
  run.release();
  assert.deepEqual(outcome, { result: "tap" });
  // A stale "down" read late after a stall doesn't finish it either.
  let at = 0;
  let tick2;
  const clock2 = { now: () => at, every(ms, tick) { tick2 = tick; return () => { tick2 = undefined; }; } };
  let outcome2;
  runHold({ ms: CONFIRM_MS, clock: clock2, read: () => "down", onEnd: (result) => { outcome2 = result; } });
  for (at = 20; at <= 100; at += 20) tick2?.();
  at = 1100; tick2?.();
  assert.equal(outcome2, undefined, "the 1 s stall isn't counted");
});
