// Core 2.5.0: the now-playing strip's rules (stripRules.ts). Run with: node --test src/eternal/music/strip/strip.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { LIT_MS, PAUSED_KEEP_MS, STRIP_ROOM, STRIP_TOP, stripLit, stripShown, stripSubject } from "./stripRules.ts";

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

test("3.1.0 A2: one line, the words after the title: the notice, a song on its way, Paused, the artist", () => {
  const words = { ready: "Getting it ready…", paused: "Paused", podcast: "Podcast" };
  assert.equal(stripSubject({ notice: "Didn't start", loading: true, paused: true, artist: "A", episode: false }, words), "Didn't start");
  assert.equal(stripSubject({ loading: true, paused: false, artist: "A", episode: false }, words), "Getting it ready…");
  assert.equal(stripSubject({ loading: false, paused: true, artist: "A", episode: false }, words), "Paused");
  assert.equal(stripSubject({ loading: false, paused: false, artist: "The Lowlight Choir", episode: false }, words), "The Lowlight Choir");
  assert.equal(stripSubject({ loading: false, paused: false, artist: null, episode: true }, words), "Podcast");
  assert.equal(stripSubject({ loading: false, paused: false, artist: null, episode: false }, words), null);
});

test("3.1.0 A2 (board Tour30Strip): a line in the hint row, no box, almost no room", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const css = read("./strip.css");
  const rule = css.slice(css.indexOf(".core-strip {"), css.indexOf("}", css.indexOf(".core-strip {")));
  assert.match(rule, /bottom: 1\.5rem/);
  assert.match(rule, /height: 4\.125rem/);
  assert.match(rule, /left: var\(--pad-x, 6\.5rem\)/);
  assert.match(rule, /background: transparent/);
  assert.doesNotMatch(rule, /backdrop-filter|box-shadow/);
  assert.match(css, /\.core-strip-art \{[^}]*width: 3rem; height: 3rem/);
  assert.match(css, /transform: scaleX\(var\(--core-strip-at/);
  assert.equal(STRIP_ROOM, "1rem");
  assert.equal(STRIP_TOP, "5.75rem");
  const frame = read("../../look/frame.css");
  assert.doesNotMatch(frame, /\.core-strip \{/, "the frame gives it no glass");
  const strip = read("./NowPlayingStrip.tsx");
  assert.match(strip, /setProperty\("--core-np-strip-room", STRIP_ROOM\)/);
  assert.match(strip, /\[core:music\] strip: a line at/);
});
