// Core 3.2.0 (C5): Core's own screenshots are named after the page or game Core showed, and the Media widget's caption
// sits under the picture. Run with: node --test src/eternal/media/capturePage.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { capturePageLabel } from "./capturePage.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("a screenshot of Core names the game page or the Core page", () => {
  assert.equal(capturePageLabel({ game: "Aragami", view: "library" }), "Aragami");
  assert.equal(capturePageLabel({ overlay: "search", view: "home" }), "Core Search");
  assert.equal(capturePageLabel({ view: "youtubeMusic" }), "Core Music");
  assert.equal(capturePageLabel({ view: "custom:abc" }), "Core");
  assert.equal(capturePageLabel({}), "Core");
});

test("the Media widget's caption is its own line under a 16:9 picture, not over it", () => {
  const css = read("../controlCenter/core-control-center.css");
  assert.match(css, /\.core-media-latest \{[^}]*aspect-ratio: 16 \/ 9;/);
  assert.match(css, /\.core-media-caption \{[^}]*position: static;/);
  assert.doesNotMatch(css, /\.core-media-latest::after \{[^}]*linear-gradient/);
  const widget = read("../controlCenter/media.tsx");
  assert.match(widget, /<\/div>\s*<span className="core-media-caption">/);
});
