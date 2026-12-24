// Core 3.1.0 (A6): Settings › Controllers' row for the Steam Controller's Desktop layout says what X does and how to stop it.
import assert from "node:assert/strict";
import test from "node:test";
import { actionWords, steamDesktopRow, UNBIND_STEPS } from "./steamDesktopWords.ts";

const base = { steamInstalled: true, steamRunning: true, active: true, bound: [], source: "his", quiet: false, waitingForSteam: false };

test("X bound to Steam's keyboard is named, with the steps to unbind it in Steam", () => {
  const row = steamDesktopRow({ ...base, active: false, bound: [{ button: "X", action: "SHOW_KEYBOARD" }] });
  assert.match(row.detail, /X opens Steam's keyboard/);
  assert.equal(row.description, UNBIND_STEPS);
  assert.equal(row.restart, false);
});

test("while Gaming Mode is on and Steam runs, the only way in is his press to restart Steam quietly", () => {
  const row = steamDesktopRow({ ...base, bound: [{ button: "X", action: "SHOW_KEYBOARD" }], waitingForSteam: true });
  assert.equal(row.value, "Restart Steam quietly");
  assert.equal(row.restart, true);
  assert.match(row.description, /background/);
});

test("Core's quiet layout in place, Steam's own layout, nothing bound, no Steam", () => {
  assert.match(steamDesktopRow({ ...base, quiet: true }).detail, /Quiet while Gaming Mode is on/);
  assert.match(steamDesktopRow({ ...base, source: "steam", bound: [{ button: "Y", action: "SCREENSHOT" }] }).description, /never Steam's own/);
  assert.match(steamDesktopRow({ ...base }).detail, /No face button/);
  assert.equal(steamDesktopRow({ ...base, steamInstalled: false }), null);
  assert.equal(actionWords("SOMETHING_NEW 1"), "a Steam action");
  for (const text of [UNBIND_STEPS, steamDesktopRow({ ...base, quiet: true }).detail]) assert.ok(!text.includes("\u2014"), "no em dashes");
});
