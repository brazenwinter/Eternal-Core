// Run with: node --test src/eternal/system/folders.test.mjs
// Core 3.2.0, his rule "Nothing should ever be saved to OneDrive": the page refuses a OneDrive folder, and nothing Core
// writes for itself points at a known folder (Documents, Videos) any more.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { inOneDrive } from "./folders.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("a folder in OneDrive is refused, others aren't", () => {
  assert.equal(inOneDrive("C:\\Users\\vonn\\OneDrive\\Videos\\Captures"), true);
  assert.equal(inOneDrive("C:\\Users\\vonn\\OneDrive - Contoso\\Backups"), true);
  assert.equal(inOneDrive("c:/users/vonn/onedrive-personal/x"), true);
  assert.equal(inOneDrive("D:\\Captures"), false);
  assert.equal(inOneDrive("\\\\serverv3\\backups"), false);
  assert.equal(inOneDrive("D:\\OneDriveless\\x"), false);
});

test("Core's own files go to its own folder, never a known folder", () => {
  const tour = read("../../../src-tauri/src/eternal/tour_report.rs");
  assert.doesNotMatch(tour, /document_dir\(\)/, "the tour report doesn't go to Documents");
  assert.match(tour, /core_folders::tour_reports\(\)/);
  const capture = read("../../../src-tauri/src/eternal/capture.rs");
  assert.match(capture, /pub\(crate\) fn folder\(\) -> Option<PathBuf> \{\n\s+chosen_folder\(\)\.filter\(\|path\| crate::eternal::core_folders::chosen_ok\("captures", path\)\)\.or_else\(crate::eternal::core_folders::captures\)/);
  const layouts = read("../../../src-tauri/src/eternal/control/layouts.rs");
  assert.doesNotMatch(layouts, /FOLDERID_Documents/, "profiles aren't saved to Documents");
  const backup = read("../../../src-tauri/src/eternal/backup.rs");
  assert.match(backup, /chosen_ok\("backups", path\)/);
  const rows = read("../media/settingsRows.tsx");
  assert.match(rows, /inOneDrive\(path\)/);
  const flows = read("./SystemFlows.tsx");
  assert.match(flows, /inOneDrive\(folder\)/);
});
