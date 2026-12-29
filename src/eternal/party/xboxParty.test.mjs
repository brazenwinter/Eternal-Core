// Core 3.4.0 (tour 36). Run with: node --test src/eternal/party/xboxParty.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { partyProgram } from "./xboxParty.ts";

test("the party program is the Xbox or Game Bar program using the mic, with its mixer row", () => {
  const mixer = [{ pids: [9], name: "XboxPcApp", core: false, level: 80, muted: false }, { pids: [1], name: "Core", core: true, level: 100, muted: false }];
  assert.deepEqual(partyProgram([{ name: "XboxPcApp", active: true }], mixer), { name: "XboxPcApp", row: mixer[0] });
  assert.equal(partyProgram([{ name: "XboxPcApp", active: false }], mixer), null);
  assert.equal(partyProgram([{ name: "Discord", active: true }], mixer), null);
  assert.deepEqual(partyProgram([{ name: "GameBar", active: true }], []), { name: "GameBar", row: null });
});
