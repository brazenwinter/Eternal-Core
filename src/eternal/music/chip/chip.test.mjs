// Core 3.2.0 (3.1.0 tour P1, board Tour31Player): the music chip in the top bar. Run with: node --test src/eternal/music/chip/chip.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, existsSync } from "node:fs";
import { CHIP_COVER_ONLY_REM, CHIP_GAP_REM, CHIP_SCROLL_REST_MS, CHIP_WIDTH_REM, chipCoverOnly, chipLit, chipScroll, chipShown, chipSubject, LIT_MS, MUSIC_VIEWS, PAUSED_KEEP_MS } from "./chipRules.ts";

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

test("lit for 4 s after a change or a press", () => {
  assert.equal(chipLit(10_000, 9_000, 0), true);
  assert.equal(chipLit(10_000 + LIT_MS, 10_000, 0), false);
});

test("3.3.0 P2: one steady size, 36 px from the clock; a long title scrolls once, a short one doesn't", () => {
  assert.equal(CHIP_WIDTH_REM, 11.875, "3.4.0 M34Bar: 190 px at 1080p, half of 3.3.0's 380");
  assert.equal(CHIP_COVER_ONLY_REM, 2.25, "the cover alone: 36 px");
  assert.equal(CHIP_GAP_REM, 2.25, "36 px at 1080p");
  assert.equal(chipScroll(0), null);
  assert.equal(chipScroll(3), null, "a few pixels over: the edge fade is enough");
  const plan = chipScroll(120);
  assert.equal(plan.distance, 144);
  assert.ok(plan.ms > CHIP_SCROLL_REST_MS * 2, "waits at both ends and moves in between");
  assert.ok(chipScroll(400).ms > plan.ms, "an even speed: further takes longer");
});

test("the words after the title: the notice, a song on its way, Paused, the artist", () => {
  const words = { ready: "Getting it ready…", paused: "Paused", podcast: "Podcast" };
  assert.equal(chipSubject({ notice: "Didn't start", loading: true, paused: true, artist: "A", episode: false }, words), "Didn't start");
  assert.equal(chipSubject({ loading: false, paused: true, artist: "A", episode: false }, words), "Paused");
  assert.equal(chipSubject({ loading: false, paused: false, artist: "Mira Vale", episode: false }, words), "Mira Vale");
  assert.equal(chipSubject({ loading: false, paused: false, artist: null, episode: true }, words), "Podcast");
});

test("3.4.0 M34Bar: 190 px, a 36 px cover, the name over a 3 px line, no artist, never folded", () => {
  const css = read("./chip.css");
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = plain.slice(plain.indexOf(".core-chip {"), plain.indexOf("}", plain.indexOf(".core-chip {")));
  assert.match(rule, /width: 11\.875rem/);
  assert.match(rule, /margin-right: calc\(2\.25rem - 1\.4rem\)/, "36 px from the clock, with the row's 1.4rem gap");
  assert.match(rule, /pointer-events: none/);
  assert.doesNotMatch(rule, /background|box-shadow|border-radius/, "no glass box");
  assert.match(css, /\.core-chip-art \{[^}]*width: 2\.25rem; height: 2\.25rem; border-radius: \.5rem/);
  assert.match(css, /\.core-chip-words \{[^}]*font-size: 1\.375rem; font-weight: 650/, "22 px, weight 650");
  assert.match(css, /\.core-chip-line \{[^}]*height: \.1875rem/, "a 3 px line");
  assert.match(css, /\.core-chip\.is-cover-only \{ width: 2\.25rem; \}/, "monitor on: only the cover");
  assert.match(css, /\.core-chip\.is-paused \.core-chip-title \{ color: rgb\(244 244 241 \/ \.72\); \}/);
  assert.match(css, /transform: scaleX\(var\(--core-chip-at/);
  assert.match(css, /\.core-chip\.is-long:not\(\.is-scrolling\) \.core-chip-words \{[^}]*mask-image: linear-gradient\(90deg, #000 82%, transparent\)/);
  assert.doesNotMatch(plain, /is-folded|core-chip-artist/, "it never folds, and the artist is gone");
  assert.doesNotMatch(plain, /transition:[^;]*\b(width|height|left|top|right|bottom)\b/, "motion on transform and opacity only");
  assert.match(css, /html\.core-aster-mode \.core-chip \{ display: none; \}/);
  const bar = read("../../../components/TopBar.tsx");
  assert.match(bar, /\{core && <PlayerChip \/>\}\n\s*<ShellHeaderStatus/, "mounted in the bar, just before the clock");
  const chip = read("./PlayerChip.tsx");
  assert.match(chip, /\[core:music\] chip: in the top bar at/);
  assert.match(chip, /usePlayerChipAway/);
  assert.match(chip, /chipCoverOnly\(\{ shown: dockShown, page: dockPage \}\)/);
  assert.match(chip, /inner\.animate\(/, "the slide runs on the compositor");
  assert.doesNotMatch(chip, /chipFolds|TAB_ROW|core-chip-artist/);
});

test("3.4.0 M34Bar: only the cover while the monitor shows the song", () => {
  assert.equal(chipCoverOnly({ shown: false, page: "music" }), false, "no dock: the whole bar");
  for (const page of ["music", "home", "game"]) assert.equal(chipCoverOnly({ shown: true, page }), true, page);
  for (const page of ["stremio", "idle", null]) assert.equal(chipCoverOnly({ shown: true, page }), false, String(page));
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
