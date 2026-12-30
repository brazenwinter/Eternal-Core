// Core 4.0.0 (his 3.5.0 tour 26, short stops when the Control Center opens). Run with:
// node --test src/eternal/controlCenter/openSteps.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { breakdown, openStepsLine, scriptName, OPEN_SETTLE_MS } from "./openStepsRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("a long frame is broken down into all its scripts, its rendering and what is left over", () => {
  // His 3.5.0 log: 283 ms, the biggest script small. Here: three scripts (30 ms), 10 ms of callbacks, 8 ms of layout.
  const frame = breakdown({ startTime: 1060, duration: 283, renderStart: 1325, styleAndLayoutStart: 1335, scripts: [
    { duration: 12, invoker: "FrameRequestCallback", sourceURL: "http://tauri.localhost/assets/SetupScroll-abc.js?x=1" },
    { duration: 14, sourceFunctionName: "commitRoot", sourceURL: "http://tauri.localhost/assets/react-dom.js", forcedStyleAndLayoutDuration: 9 },
    { duration: 4, invoker: "VoidFunction" },
  ] }, 1000);
  assert.equal(frame.at, 60);
  assert.equal(frame.ms, 283);
  assert.equal(frame.scriptsMs, 30);
  assert.equal(frame.scripts, 3);
  assert.equal(frame.top[0], "commitRoot react-dom.js 14 ms", "the biggest first, file names without the address");
  assert.equal(frame.forcedMs, 9);
  assert.equal(frame.callbacksMs, 10);
  assert.equal(frame.layoutMs, 8);
  assert.equal(frame.otherMs, 283 - 30 - 10 - 8, "what no script and no rendering explains is named, not lost");
  assert.equal(scriptName({}), "script");
});

test("one line per open: its steps, then the three longest frames", () => {
  const steps = { from: "home", where: "window", mounted: 232, firstFrame: 285, landed: 640 };
  const frames = [50, 283, 90, 120].map((ms, i) => breakdown({ startTime: 1000 + i * 100, duration: ms }, 1000));
  const line = openStepsLine(steps, frames);
  assert.match(line, /^\[core:cc\] open steps where=window from=home: mounted 232 ms, first frame 285 ms, rise landed 640 ms; long frames: \+100 ms 283 ms/);
  assert.equal(line.split(" | ").length, 3, "three frames at most");
  assert.doesNotMatch(line, /\+0 ms 50 ms/);
  assert.match(openStepsLine({ ...steps, landed: null }, []), /rise landed -; no long frame$/);
});

test("Core's widgets start their first reads after the open motion, and every open is measured", () => {
  assert.ok(OPEN_SETTLE_MS > 360, "after the 0.36 s rise");
  for (const file of ["./audio.tsx", "./tools.tsx", "./discordPins.tsx", "./bluetooth.tsx"]) {
    const text = read(file);
    assert.match(text, /useAfterOpen\(\)/, `${file} waits for the open`);
    assert.match(text, /settled/);
  }
  const trace = read("../../controlCenterTrace.ts");
  assert.match(trace, /watchOpenSteps\(view, where\)/);
  assert.match(trace, /markOpenAsked\(from\)/);
});
