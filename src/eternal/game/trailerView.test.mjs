// Core 3.2.0 (3.1.0 tour G1, board Tour31Trailer): the game page fades into its trailer.
// Run with: node --test src/eternal/game/trailerView.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { TRAILER_BACK_MS, TRAILER_IDLE_MS, TRAILER_OUT_MS, trailerViewEnds, trailerViewReady } from "./trailerViewRules.ts";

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
  assert.match(view, /claimTrailerAudio\(/, "the same no-music-only lease as the page's own trailer player");
  assert.match(view, /\[core:game\] trailer view on/);
  assert.match(view, /\[core:game\] trailer view off/);
  const details = read("../../views/Details.tsx");
  assert.equal((details.match(/<CoreTrailerView /g) ?? []).length, 1);
  assert.match(details, /!coreSuspendedAt\} \/>/, "never on a suspended game's page");
  const css = read("./trailer-view.css");
  assert.match(css, /:root\.core-trailer-view:not\(\.core-aster-mode\) \.app:not\(\.is-ambient\) \.details-page \{ opacity: 0;/);
  assert.match(css, /transition-duration: \.8s/);
  assert.match(css, /core-trailer-back/);
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ""), /:has\(/);
  // The chip steps aside too (music/chip).
  assert.match(read("../music/chip/PlayerChip.tsx"), /useTrailerView\(/);
});
