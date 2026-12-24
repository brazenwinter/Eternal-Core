// Core 3.1.0 (emulation item 1): the save questions say what each choice keeps, and the hooks are where they belong.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { askWords, statusLine, versionRow } from "./saveWords.ts";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const when = (seconds) => `t${seconds}`;

test("every question has two rows, and each row says what it keeps", () => {
  for (const question of ["both-changed", "first-sync", "server-older", "first-send", "newer-than-suspended"]) {
    const words = askWords({ question, title: "Super Metroid", rommAt: 100, pcAt: 200 }, when);
    assert.ok(words, question);
    assert.equal(words.rows.length, 2, question);
    for (const row of words.rows) assert.ok(row.sub.length > 10, `${question}: ${row.label}`);
    assert.ok(words.note, question);
  }
  const both = askWords({ question: "both-changed", title: "Super Metroid", rommAt: 100, pcAt: 200 }, when);
  assert.deepEqual(both.rows.map((row) => row.pick), ["server", "local"]);
  assert.match(both.rows[0].sub, /t100/);
  assert.match(both.rows[0].sub, /kept as a copy/);
  assert.match(both.rows[1].sub, /RomM keeps the other/);
  // An older RomM save puts this PC's first.
  assert.equal(askWords({ question: "server-older", title: "x", rommAt: 1, pcAt: 2 }, when).rows[0].pick, "local");
  assert.equal(askWords({ question: null, title: "x", rommAt: null, pcAt: null }, when), null);
});

test("no em dashes in what Core says", () => {
  for (const file of ["./saveWords.ts", "./api.ts", "./rows.tsx", "./SavesSheet.tsx"]) assert.doesNotMatch(source(file), /\u2014/, file);
});

test("the status line counts the games that wait", () => {
  const games = [{ title: "A", last: "sent", lastAt: 5, pending: "both-changed" }, { title: "B", last: "x", lastAt: 4, pending: null }];
  assert.match(statusLine(games, when), /^One game waits for your choice\. A, t5: sent$/);
  assert.equal(statusLine([], when), "Nothing synced yet.");
});

test("an emulator row offers going back, or says why an update waits", () => {
  assert.equal(versionRow({ current: "2512", kept: null, waiting: null, held: false }, "Dolphin"), null);
  assert.equal(versionRow({ current: "2512", kept: { version: "2509" }, waiting: null, held: false }, "Dolphin").action, "back");
  const waits = versionRow({ current: "2512", kept: { version: "2509" }, waiting: { version: "2603", why: "a big step" }, held: false }, "Dolphin");
  assert.equal(waits.action, "allow");
  assert.equal(waits.detail, "a big step");
});

test("sync is off until he turns it on, and the hooks are in place", () => {
  assert.match(source("../settings.ts"), /saveSync: false,/);
  assert.match(source("../../store.ts"), /saves\.savesBeforePlay\(game\)/);
  assert.match(source("../resume/api.ts"), /savesBeforeResume\(id\)/);
  assert.match(source("../CoreViews.tsx"), /<SavesSheet \/>/);
  assert.match(source("../index.ts"), /watchSaves\(\)/);
  const rust = source("../../../src-tauri/src/eternal/saves/mod.rs");
  assert.ok(rust.includes('"saveSync"'));
  // The restore point before the first sync is made before the switch turns on.
  const api = source("./api.ts");
  assert.ok(api.indexOf('core<SaveStatus>("saves_turn_on")') < api.indexOf("setEternal({ saveSync: true })"));
});
