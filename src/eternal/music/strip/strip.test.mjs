// Core 2.5.0: the now-playing strip's rules (stripRules.ts). Run with: node --test src/eternal/music/strip/strip.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { LIT_MS, PAUSED_KEEP_MS, stripLine, stripLit, stripShown } from "./stripRules.ts";

const clear = { game: false, video: false, pipBig: false, keyboard: false, motion: false, controlCenter: false, sheet: false, hidden: false };
const base = { loaded: true, playing: true, pausedAt: null, now: 1_000_000, view: "home", cover: clear };

test("the strip shows on every page while something plays, and for 10 minutes after a pause", () => {
  assert.equal(stripShown(base), true);
  assert.equal(stripShown({ ...base, view: "library" }), true);
  assert.equal(stripShown({ ...base, loaded: false }), false);
  assert.equal(stripShown({ ...base, playing: false, pausedAt: base.now - 60_000 }), true);
  assert.equal(stripShown({ ...base, playing: false, pausedAt: base.now - PAUSED_KEEP_MS }), false);
  assert.equal(stripShown({ ...base, playing: false, pausedAt: null }), false);
});

test("the Music tab has its own bar, and anything covering the screen hides the strip", () => {
  for (const view of ["music", "youtubeMusic", "spotify"]) assert.equal(stripShown({ ...base, view }), false, view);
  for (const key of Object.keys(clear)) assert.equal(stripShown({ ...base, cover: { ...clear, [key]: true } }), false, key);
});

test("lit for 4 s after a change or a press, then dim", () => {
  assert.equal(stripLit(10_000, 9_000, 0), true);
  assert.equal(stripLit(10_000 + LIT_MS, 10_000, 0), false);
  assert.equal(stripLit(20_000, 0, 18_000), true);
});

test("the second line: the notice, a song on its way, Up next", () => {
  const words = { ready: "Getting it ready…", upNext: "Up next", podcast: "Podcast" };
  assert.equal(stripLine({ notice: "Didn't start", loading: true, next: "B", episode: false }, words), "Didn't start");
  assert.equal(stripLine({ loading: true, next: "B", episode: false }, words), "Getting it ready…");
  assert.equal(stripLine({ loading: false, next: "Midnight City", episode: false }, words), "Up next · Midnight City");
  assert.equal(stripLine({ loading: false, next: null, episode: true }, words), "Podcast");
  assert.equal(stripLine({ loading: false, next: null, episode: false }, words), null);
});
