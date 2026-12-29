// Core 3.4.0 (Simkl). Run with: node --test src/eternal/streams/simklRules.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { mergeSimkl, percent, scrobbleAction, simklPageOf, simklReadDue, SIMKL_READ_GAP_MS } from "./simklRules.ts";

const shell = (place, imdb) => ({ id: imdb, type: place.kind, name: place.title });
const stremio = (id, videoId, updated, position = 600, duration = 3000) => ({ meta: { id, type: "series", name: id }, videoId, videoTitle: "", position, duration, updated });
const simkl = (id, at, progress = 50, runtime = 40, page = null) => ({ id, kind: "series", progress, paused_at: new Date(at).toISOString(), runtime, title: "Show", episode_title: "Pilot", page });

test("the newer place wins, title by title", () => {
  const merged = mergeSimkl([stremio("tt1", "tt1:1:1", 2000)], [simkl("tt1:1:2", 5000)], shell);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].videoId, "tt1:1:2");
  assert.equal(merged[0].position, 1200);
  const kept = mergeSimkl([stremio("tt1", "tt1:1:1", 9000)], [simkl("tt1:1:2", 5000)], shell);
  assert.equal(kept[0].videoId, "tt1:1:1");
});

test("a place missing on Simkl never erases Core's or Stremio's", () => {
  const mine = [stremio("tt1", "tt1:1:1", 2000), stremio("tt3", "tt3:2:1", 1000)];
  assert.deepEqual(mergeSimkl(mine, [], shell).map((entry) => entry.meta.id), ["tt1", "tt3"]);
  assert.equal(mergeSimkl(mine, [simkl("tt9", 5000, 10, 30)], shell).length, 3);
});

test("the same episode keeps Stremio's length; a new title comes in with Simkl's runtime", () => {
  const same = mergeSimkl([stremio("tt1", "tt1:1:1", 1000, 100, 2000)], [simkl("tt1:1:1", 5000, 25)], shell);
  assert.equal(same[0].position, 500);
  const fresh = mergeSimkl([stremio("tt1", "tt1:1:1", 1000)], [simkl("tt9", 5000, 10, 100)], shell);
  assert.deepEqual(fresh.map((entry) => entry.meta.id), ["tt9", "tt1"]);
  assert.equal(fresh[0].duration, 6000);
});

test("places with nothing to measure, or at the very start or end, stay out", () => {
  assert.equal(mergeSimkl([], [simkl("tt2", 5000, 50, null)], shell).length, 0);
  assert.equal(mergeSimkl([], [simkl("tt2", 5000, 0.5)], shell).length, 0);
  assert.equal(mergeSimkl([], [simkl("tt2", 5000, 99)], shell).length, 0);
});

test("a title shown from Simkl knows its Simkl page", () => {
  const places = [simkl("tt2:1:3", 5000, 50, 40, "https://simkl.com/tv/17465/show")];
  assert.equal(simklPageOf(places, "tt2"), "https://simkl.com/tv/17465/show");
  assert.equal(simklPageOf(places, "tt3"), null);
});

test("scrobbles: start on playing, pause on a pause, nothing twice", () => {
  assert.equal(scrobbleAction(null, true), "start");
  assert.equal(scrobbleAction("start", true), null);
  assert.equal(scrobbleAction("start", false), "pause");
  assert.equal(scrobbleAction(null, false), null);
  assert.equal(percent(30, 120), 25);
  assert.equal(percent(5, 0), 0);
});

test("Simkl is read on start or a visible action, at most every 20 minutes", () => {
  assert.ok(simklReadDue(0, 1000));
  assert.ok(!simklReadDue(1000, 1000 + SIMKL_READ_GAP_MS - 1));
  assert.ok(simklReadDue(1000, 1000 + SIMKL_READ_GAP_MS));
  assert.ok(simklReadDue(1000, 1001, true));
});

test("nothing of Trakt is left to reach", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  for (const path of ["../settingsRows.ts", "../CoreSettings.tsx", "../coreApi.ts", "../home/continueWatching.tsx", "../../views/StreamingTab.tsx",
    "../../../src-tauri/src/eternal/mod.rs", "../../../src-tauri/src/eternal/build_support.rs", "../../../src-tauri/src/eternal/vault.rs"]) {
    assert.ok(!/trakt/i.test(read(path)), `${path} still names Trakt`);
  }
  const rust = read("../../../src-tauri/src/eternal/simkl.rs");
  assert.ok(!/client_secret|CLIENT_SECRET/.test(rust.replace(/^\s*\/\/.*$/gm, "")), "simkl.rs must never hold a client secret");
});
