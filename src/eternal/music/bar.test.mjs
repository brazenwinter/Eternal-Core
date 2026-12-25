// Core 3.1.0 (3.0.0 tour U5, board Tour30Strip): the Music tab's player is a floating card, and the page fade no longer
// clips the full player's side menu. Run with: node --test src/eternal/music/bar.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the player is a floating card: inset from both sides, 72 px up, black glass, outline, rounded", () => {
  const css = read("./bar.css");
  // 3.3.0 (P2, Tour32MusicCard): 96 px tall, 84 px up.
  assert.match(css, /--cm-bar-bottom: 5\.25rem; --cm-bar-height: 6rem/);
  const card = css.slice(css.indexOf(".cm-playerbar.is-card {"), css.indexOf("}", css.indexOf(".cm-playerbar.is-card {")));
  // 3.2.0 (M2): pinned to the screen, 104 px in from each side, 72 px up (it was placed inside the page).
  assert.match(card, /position: fixed; left: var\(--pad-x, 6\.5rem\); right: var\(--pad-x, 6\.5rem\)/);
  assert.match(card, /border-radius: 1\.125rem/);
  assert.match(card, /background: rgb\(244 244 241 \/ \.06\)/);
  assert.match(card, /inset 0 0 0 1\.5px/);
  assert.match(css, /\.cm-playerbar-button\.is-main \{ width: 3\.25rem; height: 3\.25rem; background: #f4f4f1/);
  assert.match(css, /transform: scaleX\(var\(--cm-bar-at, 0\)\)/);
  assert.ok(!css.includes(":has("), "no :has()");
  const bar = read("./PlayerBar.tsx");
  assert.match(bar, /className="cm-playerbar is-card"/);
  assert.match(bar, /t\("Up next"\)/);
  assert.doesNotMatch(bar, /t\("Full player"\)/, "Start: Full player lives in the hint row");
  assert.match(bar, /import "\.\/bar\.css";/);
});

test("3.3.0 (P2, Tour32MusicCard): buttons centred on the screen, one line edge to edge with the times at its ends", () => {
  const css = read("./bar.css");
  assert.match(css, /\.cm-playerbar\.is-card > \.cm-playerbar-controls \{\n  position: absolute; left: 50%; top: \.875rem; transform: translateX\(-50%\)/);
  assert.match(css, /\.cm-playerbar-line \{\n  inset: auto 4\.25rem \.75rem 4\.25rem; height: \.25rem/);
  assert.match(css, /\.cm-playerbar-time\.is-at \{ left: 1\.25rem; \}/);
  assert.match(css, /\.cm-playerbar-time\.is-length \{ right: 1\.25rem; \}/);
  assert.match(css, /\.cm-playerbar\.is-card \.cm-playerbar-next-art \{ display: none; \}/);
  const bar = read("./PlayerBar.tsx");
  assert.match(bar, /className="cm-playerbar-time is-at"/);
  assert.match(bar, /className="cm-playerbar-time is-length"/);
  // The second line is the artist alone (the time moved to the line's ends).
  assert.match(bar, /: current\.artist \?\? \(episode \? t\("Podcast"\) : null\)/);
});

test("the full player is never masked by the page fade (its side menu reaches past the list)", () => {
  const frame = read("../look/frame.css");
  assert.match(frame, /\.aster-tab-page\.core-music14:not\(\.has-playerbar, \.is-player\) \.cm-scroll \{/);
});
