// Core 2.4.0: a start on blank settings never sticks. Rust's own tests (settings_recovery.rs) cover the decisions; these
// check the hooks that make them hold: saves wait while Core asks, copies never take a reset file, backups skip one,
// and Setup waits for the question.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const rust = (path) => source(`../../../src-tauri/src/${path}`);

test("settings saves wait while Core asks whether to restore", () => {
  const lib = rust("lib.rs");
  const save = lib.slice(lib.indexOf("fn save_settings("), lib.indexOf("replaced_media::save_settings(&state, settings)"));
  assert.match(save, /eternal::settings_recovery::held\(\)/);
  assert.match(save, /return Err\(/);
});

test("user.json.prev never takes a file that looks reset", () => {
  const store = rust("store.rs");
  const keep = store.slice(store.indexOf("fn keep_user_copies"));
  const guard = keep.indexOf("settings_recovery::file_worse_than(path, &prev)");
  assert.ok(guard > 0, "the guard is missing");
  assert.ok(guard < keep.indexOf("fs::copy(path, &prev)"), "the guard must come before the copy");
});

test("latest-settings and restore points never keep settings that look reset", () => {
  const backup = rust("eternal/backup.rs");
  const point = backup.slice(backup.indexOf("fn settings_point("), backup.indexOf("pub fn before_update"));
  assert.match(point, /settings_recovery::held\(\) \|\| looks_reset_next_to_kept/);
  const load = backup.slice(backup.indexOf("pub fn before_load("), backup.indexOf("let marker = local.join(LAST_VERSION)"));
  assert.match(load, /settings_recovery::on_start\(dir\)/);
  assert.match(load, /settings_recovery::worse_than/);
  const manual = backup.slice(backup.indexOf("pub async fn create("), backup.indexOf("if request.saves"));
  assert.match(manual, /looks_reset_next_to_kept/);
});

test("the recovery commands are on the eternal plugin, in both lists", () => {
  for (const name of ["core_settings_recovery", "core_settings_restore", "core_settings_start_fresh"]) {
    assert.match(rust("eternal/mod.rs"), new RegExp(`\\b${name}\\b[,\\]]`));
    assert.match(rust("eternal/build_support.rs"), new RegExp(`"${name}"`));
  }
});

test("Setup waits for the question, and the sheet is mounted once", () => {
  const store = source("../../store.ts");
  assert.match(store, /if \(await settingsHeld\(\)\)[^\n]*\n\s*else if \(!setupDone\(\)\)/);
  assert.match(source("../CoreViews.tsx"), /<RestoreSheet \/>/);
});

test("the sheet follows the board: Restore on A, Start fresh only on a 1 s hold, X for other copies, B does nothing", () => {
  const sheet = source("./RestoreSheet.tsx");
  assert.match(sheet, /useMeanings\("sheet", \{/);
  assert.match(sheet, /forGood: \(\) => \{ if \(focus === "fresh"\) void startFresh\(\)/);
  assert.match(sheet, /options: \(\) => setOthers\(true\)/);
  assert.match(sheet, /back: \(\) => "silent"/);
  assert.doesNotMatch(sheet, /select: \(\) => \{[^}]*startFresh/);
  assert.doesNotMatch(sheet, /\u2014/, "no em dashes in UI text");
});
