// Core 3.2.0 (3.1.0 tour P3, P4, board Tour31Steam): Settings › Steam's "Steam stays quiet" row, the overlay switch and the
// notices after a quiet restart.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { owedWords, overlayRowDetail, steamQuietNotice, steamQuietRow } from "./steamQuietWords.ts";

const base = { steamInstalled: true, steamRunning: true, active: true, owed: [], allowed: false, overlayOff: true, overlayWanted: false,
  blocked: null, last: null, popupsHidden: 0 };

test("quiet: nothing owed; the overlay's state is named", () => {
  assert.match(steamQuietRow(base).detail, /no Steam overlay/);
  assert.match(steamQuietRow({ ...base, overlayWanted: true }).detail, /overlay is on by your choice/);
  assert.equal(steamQuietRow({ ...base, steamInstalled: false }), null);
  assert.match(steamQuietRow({ ...base, active: false }).detail, /Gaming Mode/);
});

test("without his yes once, one press restarts Steam quietly; a game in the way is named and nothing is offered", () => {
  const ask = steamQuietRow({ ...base, owed: ["Desktop layout", "overlay"] });
  assert.equal(ask.value, "Restart Steam quietly");
  assert.equal(ask.restart, true);
  assert.match(ask.detail, /Desktop layout and overlay wait for one quiet restart/);
  const blocked = steamQuietRow({ ...base, owed: ["Home chords"], blocked: "Persona 3 Reload is running or suspended" });
  assert.equal(blocked.restart, false);
  assert.match(blocked.detail, /Persona 3 Reload/);
  assert.match(blocked.description, /never closes it while a game runs/);
  assert.equal(steamQuietRow({ ...base, owed: ["overlay"], allowed: true }).value, "Restart now");
});

test("the overlay switch says what goes and what comes back; notices vary and never repeat back to back", () => {
  assert.match(overlayRowDetail(false), /no Shift\+Tab/);
  assert.match(overlayRowDetail(true), /purchases, guides, Shift\+Tab/);
  assert.equal(owedWords(["a", "b", "c"]), "a, b and c");
  const first = steamQuietNotice({ kind: "restarted", ok: true }, 0);
  const second = steamQuietNotice({ kind: "restarted", ok: true }, 1);
  assert.notEqual(first.text, second.text);
  assert.equal(steamQuietNotice({ kind: "restarted", ok: false, left: ["overlay"] }).tone, "warn");
  assert.match(steamQuietNotice({ kind: "ask" }).text, /quiet restart/);
  assert.equal(steamQuietNotice({ kind: "other" }), null);
  const words = readFileSync(new URL("./steamQuietWords.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.ok(!words.includes("\u2014"), "no em dashes in UI text");
});

test("the overlay is off by default and Core's quiet restart needs his yes once (settings)", () => {
  const settings = readFileSync(new URL("../settings.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(settings, /steamOverlay: false,/);
  assert.match(settings, /steamQuietRestart: false,/);
  const rust = readFileSync(new URL("../../../src-tauri/src/eternal/steam_quiet.rs", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(rust, /fn may_restart/);
  assert.match(rust, /a game is running or suspended/);
});
