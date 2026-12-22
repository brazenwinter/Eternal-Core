// Core 2.3.0: every meaning a screen needs resolves on every pad Core draws (src/eternal/control/pads/*.ts `names`), on the
// pad itself or through a stand-in (map.ts STAND_INS, UNIVERSAL_STAND_INS): the Wii Remote's 1 and 2, the small pads' View
// as L3, View + ↑ as R3 everywhere. L2/R2, the right stick and capture are conveniences with other ways round them.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { STAND_INS, UNIVERSAL_STAND_INS } from "./map.ts";

const dir = new URL("../control/pads/", import.meta.url);
const REQUIRED = { select: "a", back: "b", options: "x", search: "y", tabsBack: "lb", tabsOn: "rb", orbit: "l3", activities: "r3", more: "menu", shortcutKey: "view" };

function padNames(file) {
  const text = readFileSync(new URL(file, dir), "utf8").replace(/\r\n/g, "\n");
  const kind = /kind:\s*"([a-z0-9]+)"/.exec(text)?.[1];
  const names = /names:\s*\[([\s\S]*?\])\],/.exec(text)?.[1] ?? "";
  const ids = new Set([...names.matchAll(/\["([a-z0-9]+)",/g)].map((m) => m[1]));
  if (/\.\.\.dpad/.test(names)) ["up", "down", "left", "right"].forEach((id) => ids.add(id));
  return { kind, ids };
}

const files = readdirSync(dir).filter((file) => file.endsWith(".ts") && !["types.ts", "shared.ts", "geometry.ts"].includes(file));

test("there are pads to check", () => { assert.ok(files.length >= 8, files.join(", ")); });

for (const file of files) {
  const { kind, ids } = padNames(file);
  if (!kind || !ids.size) continue;
  test(`${kind}: every button the rules need is there or stands in`, () => {
    for (const [meaning, button] of Object.entries(REQUIRED)) {
      const there = ids.has(button) || !!STAND_INS[kind]?.[button] || !!UNIVERSAL_STAND_INS[button];
      assert.ok(there, `${kind} has no way to ${meaning} (${button})`);
    }
    // Home on a pad with no stick click is View held: it needs View (or its stand-in).
    if (STAND_INS[kind]?.holdL3) assert.ok(ids.has("view") || STAND_INS[kind]?.view, `${kind}: hold View for Home, but no View`);
  });
}
