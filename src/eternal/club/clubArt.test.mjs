// Core 2.4.0 (2.3.0 tour, "game art should be free to be whatever size it needs"): Club's art spots keep their height and
// the width follows the picture: no crop (object-fit: cover) and no black bars once a picture has loaded.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("a loaded picture is shown whole: no crop, no backdrop", () => {
  const css = readFileSync(new URL("./club.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const rule = css.slice(css.lastIndexOf(".core-club-art.has-shape img"));
  assert.match(rule, /object-fit: contain; background: none/);
  const tab = readFileSync(new URL("./ClubTab.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(tab, /has-shape/);
});

test("2.5.0: the spot takes the picture's own shape inside its largest box, and rows grow", () => {
  const css = readFileSync(new URL("./club.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const rule = css.slice(css.lastIndexOf(".core-club-art.has-shape {"));
  assert.match(rule, /width: min\(var\(--core-art-mw\), calc\(var\(--core-art-mh\) \* var\(--core-art-r, \.75\)\)\)/);
  assert.match(rule, /aspect-ratio: var\(--core-art-r, \.75\)/);
  assert.match(css, /\.core-club-now-rows \{ grid-template-rows: repeat\(4, minmax\(min-content, 1fr\)\); \}/);
  const tab = readFileSync(new URL("./ClubTab.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(tab, /"--core-art-r": ratio/);
});
