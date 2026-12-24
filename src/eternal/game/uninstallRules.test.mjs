// Core 3.1.0 (L2): Core's own confirm before a Steam uninstall, and what it says on the way.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { uninstallStepLine } from "./uninstallRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("nothing says uninstalled before Steam's record is gone", () => {
  for (const step of ["asked", "slow", "steam-dialog", "failed", "other"]) {
    const line = uninstallStepLine(step, "Bloons");
    assert.ok(!line || !/uninstalled/i.test(line.text), step);
  }
  assert.equal(uninstallStepLine("failed", "x").tone, "warn");
});

test("a Steam game's Uninstall opens Core's confirm (hold A 1 s), never Steam's pop-up first", () => {
  const options = read("./options.tsx");
  assert.match(options, /game\.source === "steam"\) \{[^}]*askUninstall\(game\)/s);
  const ask = read("./uninstallAsk.tsx");
  assert.match(ask, /ms: CONFIRM_MS/);
  assert.match(ask, /onTap: \(\) => \{\}/, "a tap does nothing; only the full hold uninstalls");
});
