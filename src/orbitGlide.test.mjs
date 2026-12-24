// Core 2.2.0: Orbit's tabs move on the Library's curve and time.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { coreEase, glideAt, GLIDE_MS } from "./eternal/shell/orbitGlide.ts";

test("the glide runs 320 ms (the motion set's travel speed) on cubic-bezier(.16, 1, .3, 1) and lands on a target that moved", () => {
  assert.equal(GLIDE_MS, 320);
  assert.equal(coreEase(0), 0);
  assert.equal(coreEase(1), 1);
  assert.ok(coreEase(.25) > .7, "a fast ease-out: most of the way there in the first quarter");
  for (let x = .05; x < 1; x += .05) assert.ok(coreEase(x) >= coreEase(x - .05), "never goes back");
  assert.equal(glideAt(10, 110, 0), 10);
  assert.equal(glideAt(10, 110, GLIDE_MS), 110);
  assert.equal(glideAt(10, 140, GLIDE_MS + 50), 140);
});

test("the Library's names and Orbit's share the curve", () => {
  const shell = readFileSync(new URL("./eternal/shell/shell.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const library = readFileSync(new URL("./eternal/shell/libraryBar.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const orbit = readFileSync(new URL("./eternal/shell/orbit.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  // 3.0.0 (M3): neither animates grid columns any more (the tabs slide by FLIP in orbitGlide.ts); both names fade on the
  // same token, and the name you leave fades as it goes on both bars. The Library's old max-width fold stays gone.
  for (const css of [library, orbit]) {
    assert.doesNotMatch(css, /transition:[^;]*grid-template-columns/);
    assert.match(css, /transition: opacity var\(--core-dur-2\) var\(--core-ease-out\)/);
    assert.match(css, /\[data-core-leaving\]/);
  }
  assert.doesNotMatch(shell, /max-width \.3s cubic-bezier/);
  assert.doesNotMatch(shell, /section-navigation > \.tab > \.btn-label \{ display: none; \}/);
});

test("2.3.0: Orbit's tab has no gap after a folded name, so the icon sits on the pill's centre", () => {
  const orbit = readFileSync(new URL("./eternal/shell/orbit.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(orbit, /\.section-navigation > \.tab\.core-pill \{[^}]*gap: 0;/);
  const active = orbit.slice(orbit.indexOf(".section-navigation > .tab.core-pill.is-active,"), orbit.indexOf("/* The crimson bar"));
  assert.doesNotMatch(active, /padding-inline-end/, "the active tab is as wide as its icon when its name is folded");
  const shell = readFileSync(new URL("./eternal/shell/shell.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(shell, /core-tab-names-off \.section-navigation > \.tab > \.btn-label > span \{ margin-inline: 0; \}/);
});
