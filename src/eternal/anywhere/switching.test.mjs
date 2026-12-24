// Run with: node --test src/eternal/anywhere/switching.test.mjs
// Core 3.2.0 join review: the TV's voice panel and the phone never run the same suspend-and-open twice.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { claimSwitch, MOST_MS, releaseSwitch, SETTLE_MS } from "./switching.ts";

test("only one side switches; the other waits until the new game has had time to show", () => {
  const start = 1_000_000;
  assert.equal(claimSwitch(start), true);
  assert.equal(claimSwitch(start + 10), false, "the phone's yes while the TV is switching");
  releaseSwitch(true, start + 2000);
  assert.equal(claimSwitch(start + 2000 + SETTLE_MS - 1), false, "the new game may not show as running yet");
  assert.equal(claimSwitch(start + 2000 + SETTLE_MS), true);
  releaseSwitch(false, start + 2000 + SETTLE_MS);
  assert.equal(claimSwitch(start + 2000 + SETTLE_MS + 1), true, "nothing happened: no wait after it");
  // A claim whose job was lost never blocks switching for good.
  assert.equal(claimSwitch(start + 2000 + SETTLE_MS + 1 + MOST_MS), true);
  releaseSwitch(false);
});

test("both the phone's answer and the TV's switch take the claim", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(read("./anywhere.ts"), /if \(!claimSwitch\(\)\) return reply\(command, "answer", STALE\);/);
  assert.match(read("../controls/VoicePanel.tsx"), /if \(!claimSwitch\(\)\)/);
});
