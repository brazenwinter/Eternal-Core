// Core 3.0.0 (review B2): the game page stops saying Install once Steam's record lands, even if it lands after "done".
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { followUntilInstalled, RESCAN_AFTER_S } from "./installCheck.ts";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

function run({ installedAfterScan }) {
  const lines = [], waits = [];
  let scans = 0, flipped = 0;
  const done = followUntilInstalled({ id: "steam:1", name: "Aragami", installed: () => scans >= installedAfterScan,
    rescan: async () => { scans += 1; }, log: (line) => lines.push(line), onInstalled: () => { flipped += 1; },
    wait: async (ms) => { waits.push(ms); } });
  return done.then((second) => ({ second, lines, waits, scans, flipped }));
}

test("rescans at 3, 10 and 30 seconds", () => assert.deepEqual([...RESCAN_AFTER_S], [3, 10, 30]));

test("already installed: nothing more", async () => {
  const out = await run({ installedAfterScan: 0 });
  assert.equal(out.second, 0);
  assert.equal(out.scans, 0);
  assert.match(out.lines[0], /^\[core:install\] Aragami: installed/);
});

test("the record lands before the second rescan: the page flips then and the rest are skipped", async () => {
  const out = await run({ installedAfterScan: 2 });
  assert.equal(out.second, 10);
  assert.deepEqual(out.waits, [3000, 7000]);
  assert.equal(out.flipped, 1);
  assert.ok(out.lines.every((line) => line.startsWith("[core:install] ")));
});

test("never lands: three rescans, then says so in the log", async () => {
  const out = await run({ installedAfterScan: 99 });
  assert.equal(out.second, null);
  assert.equal(out.scans, 3);
  assert.deepEqual(out.waits, [3000, 7000, 20000]);
  assert.match(out.lines.at(-1), /not installed after 30 s/);
  assert.equal(out.flipped, 0);
});

test("the store follows every finished install, and Rust waits for Steam's record before saying done", () => {
  const store = source("../../store.ts");
  assert.match(store, /followUntilInstalled\(/);
  const rust = source("../../../src-tauri/src/eternal/steam_remote.rs");
  assert.match(rust, /RECORD_WAIT_SECS: u64 = 60/);
  assert.match(rust, /wait_for_record\(appid, &id\)\.await/);
  assert.match(rust, /\[core:install\]/);
});
