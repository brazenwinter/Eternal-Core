// Core 2.4.0: Setup's "finished" mark lives in the settings file. With empty browser storage (a wiped WebView profile,
// the 2.3.0 Steam sign-out) and settings marked set up, Setup must stay closed.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { decideSetup, looksConfigured, settingsSaySetUp } from "./setupMark.ts";
import { resolveChoice } from "../system/pageChoiceRules.ts";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const firstRun = { aster: {} };
const marked = { aster: { eternal: { setupDone: true } } };
const configured = { aster: { completedGuides: ["home"], eternal: { oled: true } } };
const busy = { aster: { eternal: { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8 } } };

test("empty browser storage with settings marked set up: Setup stays closed", () => {
  assert.equal(decideSetup(marked, false).done, true);
  assert.equal(decideSetup(marked, false).writeMark, false);
  assert.equal(decideSetup(marked, null).done, true);
});

test("an existing install that lost its page mark (2.3.0) stays out of Setup and gets the mark written", () => {
  assert.deepEqual(decideSetup(configured, false), { done: true, writeMark: true, reason: "configured settings" });
  assert.deepEqual(decideSetup(busy, false), { done: true, writeMark: true, reason: "configured settings" });
});

test("the old page mark still counts, and is copied into the settings once they load", () => {
  assert.deepEqual(decideSetup(firstRun, true), { done: true, writeMark: true, reason: "page storage" });
  assert.deepEqual(decideSetup(null, true), { done: true, writeMark: false, reason: "page storage" });
});

test("a real first run opens Setup", () => {
  assert.equal(decideSetup(firstRun, false).done, false);
  assert.equal(decideSetup({ aster: { eternal: { oled: true, a: 1, b: 2, c: 3 } } }, false).done, false);
  assert.equal(decideSetup(null, false).done, false);
  assert.equal(looksConfigured(firstRun), false);
  assert.equal(settingsSaySetUp({ aster: { eternal: { setupDone: "yes" } } }), false);
});

test("store.ts asks the settings first and writes the mark when Setup finishes", () => {
  const store = source("../../store.ts");
  const fn = store.slice(store.indexOf("export function setupDone()"), store.indexOf("let setupMarkSaving"));
  assert.match(fn, /decideSetup\(get\(\)\.settings, page\)/);
  const close = store.slice(store.indexOf("export function closeSetup()"), store.indexOf("const SNOOZE_KEY"));
  assert.match(close, /writeSetupMark\(/);
  assert.match(store, /\[core:setup\] opening first-run Setup/);
});

test("page-only choices: the settings win, and an old page value is copied in once", () => {
  assert.deepEqual(resolveChoice(["a"], ["b"], true, false), { value: ["a"], copy: false });
  assert.deepEqual(resolveChoice(undefined, ["b"], true, false), { value: ["b"], copy: true });
  assert.deepEqual(resolveChoice(undefined, ["b"], true, true), { value: ["b"], copy: false });
  assert.deepEqual(resolveChoice(undefined, ["b"], false, false), { value: ["b"], copy: false });
  assert.deepEqual(resolveChoice(undefined, undefined, true, false), { value: undefined, copy: false });
});

test("pad pictures, seen marks and recent searches no longer use page storage directly", () => {
  for (const [file, key] of [["../control/widgetModel.ts", "core.control.padArt"], ["../activities/model.tsx", "core.activityUpdatesSeen"],
    ["../activities/model.tsx", "core.activityNoticesSeen"], ["../search.tsx", "core.search.recent.v1"]]) {
    const text = source(file);
    assert.ok(!text.includes(key), `${file} still names ${key}`);
    assert.match(text, /system\/pageChoices/);
  }
});
