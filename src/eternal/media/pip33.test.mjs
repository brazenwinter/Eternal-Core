// Core 3.3.0 (his 3.2.0 tour W1): picture in picture shows only with its first frame, never animates its window's size,
// and its page settles in. Run with: node --test src/eternal/media/pip33.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("W1: a new window waits hidden at its place and shows with its first frame (2.5 s at most)", () => {
  const rust = read("../../../src-tauri/src/eternal/pip.rs");
  assert.match(rust, /const REVEAL_WAIT_MS: u64 = 2500;/);
  assert.match(rust, /let show = if SHOWN\.load\(Ordering::Acquire\) \{ SWP_SHOWWINDOW \} else \{ 0 \};/);
  assert.match(rust, /pub\(crate\) fn reveal\(app: &AppHandle, why: &str\)/);
  assert.match(rust, /window shown \{waited\} ms after it was placed/);
  assert.match(read("../../../src-tauri/src/eternal/build_support.rs"), /"pip_reveal"/);
  const page = read("./PipWindow.tsx");
  assert.match(page, /void tellFirstFrame\("the video is playing"\)/);
  assert.match(page, /void tellFirstFrame\("mpv has the picture's size"\)/);
  const main = read("./pipPlayer.ts");
  assert.match(main, /"core-pip-first-frame"/);
  assert.match(main, /core\("pip_reveal"/);
  // Before it shows, its shape is set at once (no reshape on screen).
  assert.match(main, /shaping = settle\(revealed \? 220 : 0\)/);
});

test("W1: a glide sets the size once and then only moves the window (no resize every 8 ms)", () => {
  const rust = read("../../../src-tauri/src/eternal/pip.rs");
  const glide = rust.slice(rust.indexOf("pub(crate) fn glide("), rust.indexOf("pub(crate) fn glide_start("));
  assert.match(glide, /SWP_NOSIZE/);
  assert.match(glide, /let from = glide_start\(start, target\);/);
  assert.doesNotMatch(glide, /width: mix\(start\.width/, "the size is never mixed frame by frame");
});

test("W1: the page settles in on transform and opacity, a fade with Reduce Motion", () => {
  const css = read("./media.css");
  assert.match(css, /@keyframes core-pip-enter \{ from \{ opacity: 0; transform: scale\(\.94\); \} to \{ opacity: 1; transform: none; \} \}/);
  assert.match(css, /core-pip-enter-still/);
});

test("W2: Home + a stick outside a game moves and sizes it, and the place is kept for Home", () => {
  const guide = read("../../../src-tauri/src/guide.rs");
  assert.match(guide, /let mut pip_sticks = crate::eternal::pip::StickMove::default\(\);/);
  assert.match(guide, /if pip_sticks\.step\(&app, home_held && !over_game && !paused, home_reader\.armed\(\), home_frame\.left, home_frame\.right\) \{ home_reader\.consume\(\); \}/);
  const rust = read("../../../src-tauri/src/eternal/pip.rs");
  assert.match(rust, /pub\(crate\) struct StickMove/);
  assert.match(rust, /pub fn snap\(self, rect: Rect\) -> \(Rect, Spot\)/);
  assert.match(read("../../../src-tauri/src/eternal/mod.rs"), /spot: Option<pip::Spot>\) -> Result<\(\), String> \{/);
  const main = read("./pipPlayer.ts");
  assert.match(main, /"core-pip-stick"/);
  assert.match(main, /void setEternal\(\{ pipSpot: spot \}\);/);
  // Outside games only; a corner chosen with X replaces it; it never moves to dodge a panel.
  assert.match(main, /const homeSpot = \(\) => pipContext\(\) === "home" \? validSpot\(eternalSettings\(\)\.pipSpot\) : null;/);
  assert.match(main, /\.\.\.\(context === "home" \? \{ pipSpot: null \} : \{\}\)/);
  assert.match(main, /pipContext\(\) !== "home" \|\| homeSpot\(\)\)/);
  assert.match(read("../settings.ts"), /pipSpot: null,/);
  assert.match(read("./media.css"), /\.core-pip\.is-moving::after \{ opacity: 1; \}/);
  assert.match(read("./PipWindow.tsx"), /"core-pip-moving"/);
});

// Core 3.4.0: bars found with bbox (the LGPL mpv has no cropdetect), and a series' shape kept by its name.
import { cropFromBbox as cropFromBbox34, showKeyOf as showKeyOf34 } from "./pipShape.ts";
test("3.4.0: bbox finds letterbox bars", () => {
  const crop = cropFromBbox34({ "lavfi.bbox.x1": "0", "lavfi.bbox.x2": "1919", "lavfi.bbox.y1": "138", "lavfi.bbox.y2": "941" }, 1920, 1080);
  assert.ok(crop && Math.abs(crop.top - 138 / 1080) < .01 && Math.abs(crop.bottom - 138 / 1080) < .01 && crop.left === 0 && crop.right === 0);
  assert.equal(cropFromBbox34({}, 1920, 1080), null);
});
test("3.4.0: a series' shape is kept by its name", () => {
  assert.equal(showKeyOf34("The Long Signal · S2 E3"), "the long signal");
  assert.equal(showKeyOf34("A Film"), null);
});
