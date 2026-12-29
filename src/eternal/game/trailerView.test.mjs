// Core 3.2.0 (3.1.0 tour G1, board Tour31Trailer): the game page fades into its trailer.
// Run with: node --test src/eternal/game/trailerView.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { pictureMoving, pictureStuck, samplePicture, TRAILER_BACK_MS, TRAILER_IDLE_MS, TRAILER_OUT_MS, TRAILER_STALL_MS, trailerViewEnds, trailerViewReady } from "./trailerViewRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const free = { covered: false, playing: false, typing: false, ambient: false, trailersOff: false };

test("after about 8 s idle with the trailer on screen, and only then", () => {
  assert.equal(TRAILER_IDLE_MS, 8000);
  assert.equal(trailerViewReady({ idleMs: 7999, trailerShown: true, block: free }), false);
  assert.equal(trailerViewReady({ idleMs: 8000, trailerShown: true, block: free }), true);
  assert.equal(trailerViewReady({ idleMs: 20_000, trailerShown: false, block: free }), false, "no trailer: the page stays");
  for (const key of Object.keys(free)) {
    assert.equal(trailerViewReady({ idleMs: 9000, trailerShown: true, block: { ...free, [key]: true } }), false, key);
  }
});

test("any input, the trailer ending or something over the page brings the page back", () => {
  assert.equal(trailerViewEnds({ idleMs: 50, trailerShown: true, block: free }), true);
  assert.equal(trailerViewEnds({ idleMs: 12_000, trailerShown: false, block: free }), true);
  assert.equal(trailerViewEnds({ idleMs: 12_000, trailerShown: true, block: { ...free, covered: true } }), true);
  assert.equal(trailerViewEnds({ idleMs: 12_000, trailerShown: true, block: free }), false);
  assert.equal(TRAILER_OUT_MS, 800);
  assert.equal(TRAILER_BACK_MS, 300);
});

test("its own file, one line in the game page, the first press does nothing else, sound only without music", () => {
  const view = read("./trailerView.tsx");
  assert.match(view, /useInput\(/);
  assert.match(view, /Layer\.modal, live && \(on \|\| catching\)\)/, "takes every button while the trailer shows, and the release after");
  assert.match(view, /return "silent";/);
  // 3.5.0 (tour 8): the sound is followed by trailerSoundFollow.ts, on the same no-music-only lease as the page's own player.
  assert.match(view, /followTrailerSound\(video, \{ others: \(\) => otherSoundNow\(/);
  assert.match(read("./trailerSoundFollow.ts"), /claimTrailerAudio\(/, "the same no-music-only lease as the page's own trailer player");
  assert.match(view, /\[core:game\] trailer view on/);
  assert.match(view, /\[core:game\] trailer view off/);
  const details = read("../../views/Details.tsx");
  assert.equal((details.match(/<CoreTrailerView /g) ?? []).length, 1);
  assert.match(details, /!coreSuspendedAt\} \/>/, "never on a suspended game's page");
  const css = read("./trailer-view.css");
  assert.match(css, /:root\.core-trailer-viewing:not\(\.core-aster-mode\) \.app:not\(\.is-ambient\) \.details-page \{ opacity: 0;/);
  assert.match(css, /transition-duration: \.8s/);
  assert.match(css, /core-trailer-back/);
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ""), /:has\(/);
  // The chip steps aside too (music/chip).
  assert.match(read("../music/chip/PlayerChip.tsx"), /useTrailerView\(/);
});

test("3.3.0 G1: the class on <html> is not the overlay's own class (that blacked out the page)", () => {
  const view = read("./trailerView.tsx");
  assert.match(view, /const ROOT_ON = "core-trailer-viewing";/);
  assert.doesNotMatch(view, /classList\.(toggle|add)\("core-trailer-view"/);
  const css = read("./trailer-view.css").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(css, /:root\.core-trailer-view[:\s.]/, "no root rule keyed on the overlay's class");
  assert.match(css, /\n\.core-trailer-view \{\n\s*position: fixed; inset: 0;/, "the overlay keeps its own class");
});

test("3.3.0 G1: starts on a picture that moves, ends when it stops for 1.5 s, art when it's stuck", () => {
  assert.equal(TRAILER_STALL_MS, 1500);
  const video = (currentTime, extra = {}) => ({ currentTime, paused: false, ended: false, readyState: 4, ...extra });
  let s = samplePicture(null, video(3), 0);
  assert.equal(pictureMoving(s, 0), false, "one look can't tell");
  s = samplePicture(s, video(3.5), 500);
  assert.equal(pictureMoving(s, 500), true);
  s = samplePicture(s, video(3.5), 1000);
  assert.equal(pictureMoving(s, 1000), true, "a short hiccup still counts");
  s = samplePicture(s, video(3.5), 2000);
  assert.equal(pictureMoving(s, 2000), false, "stopped for 1.5 s");
  assert.equal(pictureStuck(s, 2000), true);
  // A black frame that never moves: never starts the view, gives way to the art after 1.5 s.
  let black = samplePicture(null, video(0, { readyState: 1 }), 0);
  black = samplePicture(black, video(0, { readyState: 1 }), 500);
  assert.equal(pictureMoving(black, 500), false);
  assert.equal(pictureStuck(black, 1000), false);
  assert.equal(pictureStuck(black, 1500), true);
  // Paused or not ready never counts as moving, even if its time changed.
  let paused = samplePicture(null, video(1), 0);
  paused = samplePicture(paused, video(2, { paused: true }), 500);
  assert.equal(pictureMoving(paused, 500), false);
  assert.equal(samplePicture(null, null, 0), null);
  const view = read("./trailerView.tsx");
  assert.match(view, /trailer view on \(\$\{name\}, after 8 s idle, on \$\{source\.current/, "logs which trailer it started on");
  assert.match(view, /the trailer stopped for 1\.5 s/);
  assert.match(read("./trailer-view.css"), /:root\.core-trailer-still:not\(\.core-aster-mode\) \.bg \.bg-trailer-layer\.is-shown \{ opacity: 0/);
});
