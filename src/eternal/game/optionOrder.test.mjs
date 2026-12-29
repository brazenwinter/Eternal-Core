// Core 3.4.0 (code check 23, build-notes "Options rows that never showed"): every row Core builds for a game's Options
// shows in the sheet.
import assert from "node:assert/strict";
import test from "node:test";

import { orderOptionSheet } from "./optionOrder.ts";

const row = (id) => ({ id });
const ids = (list) => list.map((item) => item.id);

test("every row in first, last, top, mods and end is in the sheet, once", () => {
  const first = ["core-arcade", "core-romm-version", "core-game-settings", "core-dlc", "core-walkthrough", "core-lights", "core-second-screen",
    "core-saves", "core-store-saves", "core-quick-resume"].map(row);
  const core = { first, last: [row("core-mark-complete")], top: [row("core-close")], mods: [row("core-forge")], end: [row("core-uninstall")] };
  const aster = ["favorite", "artwork", "theme", "properties", "core-saves", "something-new"].map(row);
  const sheet = ids(orderOptionSheet(core, aster, () => row("core-customize"), () => undefined));
  for (const group of Object.values(core)) for (const item of group) assert.ok(sheet.includes(item.id), `${item.id} shows`);
  assert.equal(new Set(sheet).size, sheet.length, "no row twice");
  assert.ok(sheet.includes("core-customize") && !sheet.includes("artwork") && !sheet.includes("theme"), "the look rows fold into one");
  assert.ok(sheet.includes("favorite") && sheet.includes("something-new"));
});

test("the order: top, Game settings, Customization, DLC, mods, Walkthrough, Core's other rows, Aster's, then last and end", () => {
  const core = { first: [row("core-saves"), row("core-game-settings"), row("core-dlc"), row("core-walkthrough")], last: [row("core-mark-complete")],
    top: [], mods: [row("core-forge")], end: [row("core-uninstall")] };
  const sheet = ids(orderOptionSheet(core, [row("properties"), row("artwork"), row("favorite")], () => row("core-customize"), (id) => id));
  assert.deepEqual(sheet, ["core-game-settings", "core-customize", "core-dlc", "core-forge", "core-walkthrough", "core-saves", "favorite", "properties",
    "core-mark-complete", "core-uninstall"]);
});

test("an Aster row gets its second line", () => {
  const sheet = orderOptionSheet({ first: [], last: [], top: [], mods: [], end: [] }, [row("properties")], () => row("x"), () => "Files");
  assert.equal(sheet[0].sub, "Files");
});
