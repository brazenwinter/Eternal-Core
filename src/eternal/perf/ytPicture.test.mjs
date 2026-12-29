// Run with: node --test src/eternal/perf/ytPicture.test.mjs
// Core 3.4.0 (M34Sharper, YouTube trial): the cost line, and the page script's promises.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { costLine } from "./ytPictureRules.ts";

test("the cost line says what the pass cost and beside which game", () => {
  const line = costLine({ event: "cost", frames: 1500, cpuMs: 0.418, doneMs: 2.1, dropped: 0, size: "1920x1080", out: "3840x2160", hdr: true, sharper: true, source: "sdr" }, "Hades II");
  assert.match(line, /1920x1080 -> 3840x2160/);
  assert.match(line, /0\.42 ms to send a frame/);
  assert.match(line, /0 dropped/);
  assert.match(line, /beside Hades II$/);
  assert.match(costLine({ event: "cost", frames: 10, hdr: false, source: "hdr" }, null), /left alone \(made in HDR\).*no game running/);
  assert.equal(costLine({ event: "cost", frames: 0 }, null), null);
  assert.match(costLine({ event: "unavailable", reason: "no-webgpu" }, null), /can't run here \(no-webgpu\)/);
});

test("the page script starts off, leaves HDR video, 4K and small players alone, and sends no address", () => {
  const js = readFileSync(new URL("../../../src-tauri/src/eternal/yt_picture.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(js, /want = \{ hdr: !!settings\.hdr, sharper: !!settings\.sharper \}/);
  assert.match(js, /transfer === "pq" \|\| transfer === "hlg"/);
  assert.match(js, /want\.sharper && h < 2000/);
  assert.match(js, /innerHeight \* 0\.6/);
  assert.doesNotMatch(js, /location\.href|document\.cookie|fetch\(/);
  const rust = readFileSync(new URL("../../../src-tauri/src/eternal/sharper.rs", import.meta.url), "utf8");
  assert.match(rust, /unwrap_or\(\(false, false\)\)/);
});
