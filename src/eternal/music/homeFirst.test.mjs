// Run with: node --test src/eternal/music/homeFirst.test.mjs
// Core 3.3.0 (M1): Music's Home shown at once from last time, warmed after start, and ahead of the library re-read.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { afterHome, homeSettled, homeToSave, usableSavedHome, warmDue, HOME_SAVED_MAX_MS } from "./homeFirst.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const shelf = (title, count) => ({ title, layout: "list", items: Array.from({ length: count }, (_, at) => ({ id: `${title}${at}` })) });

test("a saved Home shows only when it has something and is under three days old", () => {
  const now = 10 * HOME_SAVED_MAX_MS;
  const saved = homeToSave([{ title: "All" }], [shelf("Quick picks", 40), shelf("Empty", 0)], now - 1000);
  assert.equal(saved.shelves[0].items.length, 30, "30 items a shelf at most");
  const usable = usableSavedHome(JSON.parse(JSON.stringify(saved)), now);
  assert.deepEqual(usable.shelves.map((one) => one.title), ["Quick picks"]);
  assert.equal(usableSavedHome({ ...saved, at: now - HOME_SAVED_MAX_MS - 1 }, now), null);
  assert.equal(usableSavedHome({ at: now, shelves: [shelf("Empty", 0)] }, now), null);
  assert.equal(usableSavedHome(null, now), null);
  assert.equal(usableSavedHome("nonsense", now), null);
});

test("the warm-up waits for a game to end and never runs signed out or once Home is in", () => {
  const base = { linked: true, gameRunning: false, hidden: false, homeAt: 0, loading: false };
  assert.equal(warmDue(base), "warm");
  assert.equal(warmDue({ ...base, gameRunning: true }), "later");
  assert.equal(warmDue({ ...base, hidden: true }), "later");
  assert.equal(warmDue({ ...base, linked: false }), "never");
  assert.equal(warmDue({ ...base, homeAt: 123 }), "never");
  assert.equal(warmDue({ ...base, loading: true }), "never");
});

test("the library re-read waits for Home, 10 s at most", async () => {
  homeSettled();
  await afterHome(10_000); // settled: goes at once
  const library = read("./libraryStore.ts");
  assert.ok(library.indexOf("await afterHome(10_000)") < library.indexOf('core("music_library_refresh", { lists: null })'));
  const ytm = read("./ytm.ts");
  assert.ok(ytm.includes("homeSettled();"), "Home settles the gate whether it answered or failed");
  assert.ok(ytm.includes("localStorage.setItem(HOME_SAVED"));
  const index = read("../index.ts");
  assert.ok(index.includes("warmMusicAtIdle();"));
});

test("signing out forgets the Home kept on this PC, and a signed-out answer is never kept", () => {
  const ytm = read("./ytm.ts");
  const forget = ytm.slice(ytm.indexOf("export function forgetYouTubeHome()"));
  assert.ok(forget.indexOf("localStorage.removeItem(HOME_SAVED)") > 0 && forget.indexOf("homeAsk++") > 0);
  assert.ok(ytm.includes("answer?.signedIn !== false"));
  const account = read("../../youtubeMusic.ts");
  assert.ok(account.slice(account.indexOf("function disconnectYouTubeMusic")).includes("forgetYouTubeHome()"));
});
