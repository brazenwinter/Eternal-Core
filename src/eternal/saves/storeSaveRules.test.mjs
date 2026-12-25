// Core 3.3.0: two different saves of a store game, and its backups (board T25CloudSave).
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { backupTitle, cardWords, firstFocus, keepLine, newer, storeSavesFor } from "./storeSaveRules.ts";

const words = { when: (at) => `at ${at}`, size: (bytes) => `${bytes} B`, by: (a, b) => `Newest, by ${a - b}` };
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the newest is in focus, and says by how much", () => {
  const local = { modified: 5000, bytes: 18 }, cloud = { modified: 1000, bytes: 17 };
  assert.equal(firstFocus(local, cloud), "local");
  assert.equal(firstFocus({ modified: 1000 }, { modified: 5000 }), "cloud");
  assert.equal(cardWords("local", local, cloud, words).by, "Newest, by 4000");
  assert.equal(cardWords("cloud", local, cloud, words).by, "Older");
  assert.equal(newer({ modified: 1000 }, { modified: 1030 }), null);
});

test("what can't be read says Unknown, never a guess", () => {
  const card = cardWords("cloud", { modified: 5000, bytes: 1 }, {}, words);
  assert.deepEqual([card.when, card.size, card.from, card.by], ["Unknown", "Unknown", "Unknown", ""]);
  assert.equal(cardWords("cloud", {}, { modifiedText: "Dec 14 @ 9:10pm" }, words).when, "Dec 14 @ 9:10pm");
  assert.equal(cardWords("local", { bytes: 0 }, {}, words).size, "Empty");
});

test("a save that can't be copied first is said before it goes", () => {
  assert.match(keepLine(true, true, "local"), /kept as a backup/);
  assert.match(keepLine(false, true, "local"), /in the cloud can't be copied.*Hold A/);
  assert.match(keepLine(false, true, "cloud"), /This PC's save can't be copied.*Hold A/);
  assert.match(keepLine(true, false, "cloud"), /Some of this PC's/);
});

test("Epic and GOG always, Steam only with the direct sign-in, emulated games never", () => {
  assert.equal(storeSavesFor({ source: "epic", installed: true, managedInstall: true }, false), true);
  assert.equal(storeSavesFor({ source: "gog", installed: true, managedInstall: false }, false), false);
  assert.equal(storeSavesFor({ source: "steam", installed: true }, false), false);
  assert.equal(storeSavesFor({ source: "steam", installed: true }, true), true);
  assert.equal(storeSavesFor({ source: "emulation", installed: true, managedInstall: true }, true), false);
  assert.equal(backupTitle({ side: "cloud" }), "Backup: from the cloud");
});

test("the choice is hooked where Aster asks it, and every copy is noted", () => {
  assert.match(read("../../components/SaveConflict.tsx"), /<SaveChooser/);
  assert.match(read("../../components/SteamDialogFrame.tsx"), /<SaveChooser/);
  assert.match(read("../../components/SteamDialogFrame.tsx"), /steamSavesHere\(\)/);
  const count = (path) => read(path).split("store_saves::note(").length - 1;
  assert.equal(count("../../../src-tauri/src/cloud_saves.rs"), 2);
  assert.equal(count("../../../src-tauri/src/cloud_saves_epic.rs"), 3);
  assert.equal(count("../../../src-tauri/src/save_conflict.rs"), 2);
});
