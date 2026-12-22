// Run with: node --experimental-strip-types --test src/eternal/music/resume.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { resumeFrom } from "./resume.ts";

test("Core's own place in an episode wins", () => {
  assert.equal(resumeFrom({ position: 754.6, duration: 3600 }, 300, 3600), 754);
});

test("without one, YouTube Music's resume point is used", () => {
  assert.equal(resumeFrom(undefined, 1200, 3600), 1200);
  assert.equal(resumeFrom({ position: 3, duration: 3600 }, 1200, 3600), 1200);
});

test("near the start or the end, an episode starts from the beginning", () => {
  assert.equal(resumeFrom(undefined, 4, 3600), 0);
  assert.equal(resumeFrom(undefined, 3590, 3600), 0);
  assert.equal(resumeFrom({ position: 3595, duration: 3600 }, undefined, 3600), 0);
  assert.equal(resumeFrom(undefined, undefined, 3600), 0);
  assert.equal(resumeFrom(undefined, Number.NaN), 0);
});
