// Run with: node --experimental-strip-types --test src/eternal/controlCenter/cc22.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { overlayRowIds, pipMini, placeBeside, tileRows, tileSpans } from "./cc22.ts";

test("Bluetooth goes right after Sound, once", () => {
  const pins = ["core-sound", "core-mic", "brightness", "speakers", "system", "power"];
  assert.deepEqual(placeBeside(pins, "core-sound", "core-bluetooth").slice(0, 3), ["core-sound", "core-bluetooth", "core-mic"]);
  assert.deepEqual(placeBeside(["core-sound", "core-bluetooth"], "core-sound", "core-bluetooth"), ["core-sound", "core-bluetooth"]);
  assert.deepEqual(placeBeside(["brightness"], "core-sound", "core-bluetooth"), ["brightness", "core-bluetooth"]);
});

test("the PiP icon's mini screen sits in its corner and grows with the size", () => {
  for (const corner of ["top-left", "top-right", "bottom-left", "bottom-right"]) {
    for (const size of ["small", "medium", "large"]) {
      const mini = pipMini(corner, size);
      assert.ok(mini.x >= 6 && mini.x + mini.w <= 34 && mini.y >= 6 && mini.y + mini.h <= 24, `${corner} ${size} fits`);
      assert.equal(mini.x === 6, corner.endsWith("left"));
      assert.equal(mini.y === 6, corner.startsWith("top"));
    }
  }
  assert.ok(pipMini("top-left", "small").w < pipMini("top-left", "medium").w);
  assert.ok(pipMini("top-left", "medium").w < pipMini("top-left", "large").w);
});

test("the overlay page lists the four levels, then Corner and Skip launchers", () => {
  assert.deepEqual(overlayRowIds("fps"), ["level:off", "level:fps", "level:graph", "level:full", "corner", "skip"]);
  assert.ok(overlayRowIds("compact").includes("level:compact"));
});

test("eleven quick settings and Skip launchers make four full rows; the approval is a row of its own", () => {
  const ids = Array.from({ length: 12 }, (_, at) => `t${at}`);
  assert.equal(tileRows(ids, false).length, 4);
  assert.ok(tileRows(ids, false).every((row) => row.length === 3));
  assert.deepEqual(tileRows(ids, true).at(-1), ["fps-setup"]);
});

// The Control Center's game slot picks the newest running game that is really being played: a suspended one goes back
// to Quick Resume (his 2.1.0 tour). Runs Aster's chooseActiveSession as written, with its helpers stood in.
test("Now Playing skips a suspended game", () => {
  const file = readFileSync(new URL("../../components/ControlCenterSession.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n"); // Windows checkouts have CRLF
  const start = file.indexOf("export function chooseActiveSession");
  const end = file.indexOf("\n}\n", start) + 3;
  const script = stripTypeScriptTypes(`function chooseActiveSession${file.slice(start + "export function chooseActiveSession".length, end).replace(/ActiveSession \| null/, "unknown")}`);
  const parked = new Set(["b"]);
  const context = {
    newestLaunches: (list) => [...list].sort((x, y) => y.startedAt - x.startedAt),
    isGame: () => true, isTool: () => false, isParked: (id) => parked.has(id),
  };
  runInNewContext(`${script}\nthis.choose = chooseActiveSession;`, context);
  const games = [{ id: "a" }, { id: "b" }];
  const running = [{ id: "a", startedAt: 1 }, { id: "b", startedAt: 2 }];
  assert.equal(context.choose(running, games).game.id, "a");
  parked.add("a");
  assert.equal(context.choose(running, games), null);
  parked.clear();
  assert.equal(context.choose(running, games).game.id, "b");
});

test("Now Playing's extended tiles leave no hole: a short last row stretches (3.0.0)", () => {
  assert.deepEqual(tileSpans(9), [2, 2, 2, 2, 2, 2, 2, 2, 2]);
  assert.deepEqual(tileSpans(8), [2, 2, 2, 2, 2, 2, 3, 3]);
  assert.deepEqual(tileSpans(7), [2, 2, 2, 2, 2, 2, 6]);
  for (let n = 1; n <= 9; n++) {
    const spans = tileSpans(n);
    const lastRow = spans.slice(Math.floor((n - 1) / 3) * 3);
    assert.equal(lastRow.reduce((sum, span) => sum + span, 0), 6, `${n} tiles fill the last row`);
  }
});
