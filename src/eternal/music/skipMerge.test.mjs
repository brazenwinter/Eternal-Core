// Run with: node --test src/eternal/music/skipMerge.test.mjs
// Core 3.3.0 (N5): a Next pressed while the last one is on its way merges into it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { skipMerges } from "./skipMerge.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const A = "aaaaaaaaaaa", B = "bbbbbbbbbbb";

test("presses on the way merge until a new song arrives or 6 s pass", () => {
  const last = { at: 1000, from: A };
  assert.equal(skipMerges(null, 1500, { videoId: A }), false);
  // Shown ahead at once (loading), then a read puts the old song back: still on its way.
  assert.equal(skipMerges(last, 1500, { videoId: B, loading: true }), true);
  assert.equal(skipMerges(last, 2500, { videoId: A, loading: false }), true);
  // The new song plays: the next press goes.
  assert.equal(skipMerges(last, 3000, { videoId: B, loading: false }), false);
  assert.equal(skipMerges(last, 7100, { videoId: A }), false);
});

test("the engine checks before it shows ahead or sends; the page and Rust hold the same rule", () => {
  const engine = read("./playerEngine.ts");
  const control = engine.slice(engine.indexOf("function control("));
  assert.ok(control.indexOf("skipMerges(sentSkip") < control.indexOf("showAhead(1)"));
  const page = read("../../../src-tauri/src/eternal/ytm_player.js");
  assert.ok(page.includes("stepMerge({ step: S.step, at: now(), sentAt: sentAt, playing: playingId(), state: code() })"));
  const rust = read("../../../src-tauri/src/eternal/ytm_player.rs");
  assert.ok(rust.includes('"sentAt": epoch_ms()'));
  assert.ok(rust.includes("skip_pending(state.press.as_ref()"));
});
