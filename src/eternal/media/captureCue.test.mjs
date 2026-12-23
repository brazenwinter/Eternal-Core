// Core 2.5.0 (2.4.0 tour, "screenshot/video indication is poor"): the cue comes at the press, before the picture is taken,
// in the one window captures leave out; the saved card and the REC pill hang under the clock; the log times both.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("Rust sends the shutter before it takes the picture, and logs both times", () => {
  const rust = read("../../../src-tauri/src/eternal/capture.rs");
  const body = rust.slice(rust.indexOf("fn screenshot("), rust.indexOf("// ---- Clips"));
  assert.ok(body.indexOf("overlay::shutter(") > 0 && body.indexOf("overlay::shutter(") < body.indexOf("win::shot("), "cue first");
  assert.match(body, /\[core:capture\] shot cue shown in \{cue_ms\} ms, saved in \{\} ms/);
  // The flash is drawn only in the overlay, which Windows leaves out of captures.
  assert.match(rust, /SetWindowDisplayAffinity\(hwnd\.0, WDA_EXCLUDEFROMCAPTURE\)/);
});

test("only the overlay draws the flash; the saved card and the REC pill hang from the clock", () => {
  const toast = read("./CaptureToast.tsx");
  assert.match(toast, /<Shutter overlay=\{!interactive\}/);
  assert.match(toast, /if \(!overlay\) return;/);
  const css = read("./media.css");
  const card = css.slice(css.lastIndexOf(".core-capture-toast {"));
  assert.match(card.slice(0, card.indexOf("}")), /top: var\(--core-drop-top, 7rem\); right: var\(--core-drop-right, 4\.5rem\)/);
  const rec = css.slice(css.lastIndexOf(".core-rec {"));
  assert.match(rec.slice(0, rec.indexOf("}")), /top: var\(--core-drop-top/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.core-shutter \{ animation: none/);
});
