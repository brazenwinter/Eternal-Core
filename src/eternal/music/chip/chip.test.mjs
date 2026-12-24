// Core 3.2.0 (3.1.0 tour P1, board Tour31Player): the music chip in the top bar. Run with: node --test src/eternal/music/chip/chip.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, existsSync } from "node:fs";
import { chipFolds, chipLit, chipShown, chipSubject, LIT_MS, MUSIC_VIEWS, PAUSED_KEEP_MS, TELL_MS } from "./chipRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const clear = { game: false, video: false, pipBig: false, motion: false, controlCenter: false, sheet: false, drop: false, trailer: false, away: false, hidden: false };
const base = { loaded: true, playing: true, pausedAt: null, now: 1_000_000, view: "home", cover: clear };

test("the chip shows on every page while something plays, and for 10 minutes after a pause", () => {
  assert.equal(chipShown(base), true);
  for (const view of ["library", "emulation", "streaming", "store", "settings"]) assert.equal(chipShown({ ...base, view }), true, view);
  assert.equal(chipShown({ ...base, loaded: false }), false);
  assert.equal(chipShown({ ...base, playing: false, pausedAt: base.now - 60_000 }), true);
  assert.equal(chipShown({ ...base, playing: false, pausedAt: base.now - PAUSED_KEEP_MS }), false);
});

test("not on the Music page (its own card is the player), and anything covering the bar hides it", () => {
  for (const view of MUSIC_VIEWS) assert.equal(chipShown({ ...base, view }), false, view);
  for (const key of Object.keys(clear)) assert.equal(chipShown({ ...base, cover: { ...clear, [key]: true } }), false, key);
});

test("lit for 4 s after a change or a press; a folded chip tells the new title for 4 s", () => {
  assert.equal(chipLit(10_000, 9_000, 0), true);
  assert.equal(chipLit(10_000 + LIT_MS, 10_000, 0), false);
  assert.equal(TELL_MS, 4000);
});

test("folds when the page's tab row runs out of room, and opens only when it would fit again", () => {
  const chip = { full: 320, folded: 60 };
  assert.equal(chipFolds({ need: 0, have: 0, ...chip, isFolded: false }), false, "no tab row: never folded");
  assert.equal(chipFolds({ need: 800, have: 900, ...chip, isFolded: false }), false);
  assert.equal(chipFolds({ need: 1200, have: 900, ...chip, isFolded: false }), true, "Emulation's consoles");
  // Folded, the row got 260 px back: it stays folded until the row fits with the chip full.
  assert.equal(chipFolds({ need: 1000, have: 1160, ...chip, isFolded: true }), true, "would overflow again: stays folded");
  assert.equal(chipFolds({ need: 880, have: 1160, ...chip, isFolded: true }), false, "fits with room to spare: opens");
});

test("the words after the title: the notice, a song on its way, Paused, the artist", () => {
  const words = { ready: "Getting it ready…", paused: "Paused", podcast: "Podcast" };
  assert.equal(chipSubject({ notice: "Didn't start", loading: true, paused: true, artist: "A", episode: false }, words), "Didn't start");
  assert.equal(chipSubject({ loading: false, paused: true, artist: "A", episode: false }, words), "Paused");
  assert.equal(chipSubject({ loading: false, paused: false, artist: "Mira Vale", episode: false }, words), "Mira Vale");
  assert.equal(chipSubject({ loading: false, paused: false, artist: null, episode: true }, words), "Podcast");
});

test("board Tour31Player: a 46 px chip with a 32 px cover in the top bar, left of the clock", () => {
  const css = read("./chip.css");
  const rule = css.slice(css.indexOf(".core-chip {"), css.indexOf("}", css.indexOf(".core-chip {")));
  assert.match(rule, /height: 2\.875rem/);
  assert.match(rule, /border-radius: \.875rem/);
  assert.match(rule, /pointer-events: none/);
  assert.match(css, /\.core-chip-art \{[^}]*width: 2rem; height: 2rem/);
  assert.match(css, /\.core-chip-words \{[^}]*font-size: 1\.25rem/);
  assert.match(css, /\.core-chip\.is-folded \{ width: 2\.875rem/);
  assert.match(css, /transform: scaleX\(var\(--core-chip-at/);
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ""), /transition:[^;]*\b(width|height|left|top|right|bottom)\b/, "motion on transform and opacity only");
  assert.match(css, /html\.core-aster-mode \.core-chip \{ display: none; \}/);
  const bar = read("../../../components/TopBar.tsx");
  assert.match(bar, /\{core && <PlayerChip \/>\}\n\s*<ShellHeaderStatus/, "mounted in the bar, just before the clock");
  const chip = read("./PlayerChip.tsx");
  assert.match(chip, /\[core:music\] chip: in the top bar at/);
  assert.match(chip, /usePlayerChipAway/);
});

test("the old strip at the page's foot is gone, and nothing keeps room for it", () => {
  assert.ok(!existsSync(new URL("../strip/NowPlayingStrip.tsx", import.meta.url)));
  assert.doesNotMatch(read("../../CoreViews.tsx"), /<NowPlayingStrip/);
  assert.doesNotMatch(read("../../home/continue.css"), /--core-np-strip/);
});

test("M2's hook: a page with its own player keeps the chip away by name", () => {
  const away = read("./chipAway.ts");
  assert.match(away, /export function holdPlayerChipAway\(who: string\)/);
  assert.match(away, /export function usePlayerChipAwayWhile\(who: string, on: boolean\)/);
  // The Music page's pinned card (M2) holds it while it shows.
  assert.match(read("../PlayerBar.tsx"), /usePlayerChipAwayWhile\("music-bar", shown && active\)/);
});
