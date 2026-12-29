// Core 3.5.0 (code check N1016, his yes 27 Dec "Add all four"): music comes back by itself after a call ends, whenever
// nothing else holds it. Run with: node --test src/eternal/music/callResume.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("a call's end no longer leaves music that was quiet before it silent for good", () => {
  const source = readFileSync(new URL("../../components/InterfaceMusic.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.doesNotMatch(source, /if \(alreadyQuiet && play\) return;/);
  assert.match(source, /the call ended; \$\{play \? "the music comes back" : `still held \(\$\{holds\}\)`\}/);
  assert.match(source, /callHold && "discord-call"/, "the call still holds the music while it lasts");
});
