// Core 3.3.0 (board T25Queue): the one download queue's order, words and buttons.
import assert from "node:assert/strict";
import test from "node:test";
import { downloadAside, downloadLine, inOrder, placeOf, queueSummary, stagedWords, steamCanCancel } from "./queueRules.ts";

const say = {
  t: (key, vars = {}) => key.replace(/\{(\w+)\}/g, (_, name) => String(vars[name])),
  size: (bytes) => `${bytes} GB`, speed: (rate) => `${rate} MB/s`,
};
const line = [
  { id: "epic:1", route: "store", state: "running", pauses: true },
  { id: "gog:2", route: "storeChange", state: "waiting", pauses: true },
  { id: "ubisoft:3", route: "store", state: "held", pauses: true },
  { id: "steam:4", route: "steamApp", state: "waiting", pauses: true },
];

test("the running one, the numbers of those waiting, and the paused one", () => {
  assert.deepEqual(placeOf(line, "epic:1", "running"), { section: "now", route: "store", acts: ["pause"] });
  assert.deepEqual(placeOf(line, "gog:2", "queued"), { section: "next", number: 1, route: "storeChange", acts: ["now", "down", "pause"] });
  assert.deepEqual(placeOf(line, "steam:4", "queued"), { section: "next", number: 2, route: "steamApp", acts: ["now", "up", "pause"] });
  assert.deepEqual(placeOf(line, "ubisoft:3", "queued").section, "paused");
  assert.deepEqual(placeOf(line, "ubisoft:3", "queued").acts, ["resume", "now"]);
});

test("a download in its store's own hands has no number and nothing the queue can do", () => {
  assert.deepEqual(placeOf(line, "xbox:9", "running"), { section: "now", acts: [] });
  assert.deepEqual(placeOf(line, "xbox:9", "queued"), { section: "next", acts: [] });
});

test("one that would start over has no Pause while it runs", () => {
  assert.deepEqual(placeOf([{ id: "gog:2", route: "storeChange", state: "running", pauses: false }], "gog:2", "running").acts, []);
});

test("Now, Next in the queue's order, then Paused", () => {
  const rows = ["ubisoft:3", "steam:4", "xbox:9", "gog:2", "epic:1"];
  assert.deepEqual(inOrder(rows, (id) => placeOf(line, id, id === "xbox:9" ? "queued" : "running")), ["epic:1", "gog:2", "steam:4", "xbox:9", "ubisoft:3"]);
});

test("each row says who downloads it", () => {
  const row = { store: "Steam", steam: true, done: 3, total: 9 };
  const now = (route) => ({ section: "now", route, acts: [] });
  assert.equal(downloadLine({ ...row, place: now("steamApp") }, say), "Steam is downloading it · 3 GB of 9 GB");
  assert.equal(downloadLine({ ...row, place: now("steamDirect"), speed: 40 }, say), "Core is downloading it · 3 GB of 9 GB · 40 MB/s");
  assert.equal(downloadLine({ ...row, place: now(undefined), kind: "update" }, say), "Steam is downloading it · update · 3 GB of 9 GB");
  assert.equal(downloadLine({ store: "Epic Games", steam: false, done: 32, total: 74, speed: 38, place: now("store") }, say), "Epic Games · 32 GB of 74 GB · 38 MB/s");
  assert.equal(downloadLine({ ...row, place: now("steamApp"), step: "Asking Steam on this PC…" }, say), "Asking Steam on this PC…");
});

test("a waiting row says its store and size, a paused one why", () => {
  const next = { section: "next", number: 2, acts: [] };
  assert.equal(downloadLine({ store: "Ubisoft", steam: false, done: 0, total: 0, size: 38, place: next }, say), "Ubisoft · 38 GB");
  assert.equal(downloadLine({ store: "GOG", steam: false, done: 0, total: 0, size: 82, kind: "update", place: next }, say), "GOG · update", "an update's size isn't the game's");
  assert.equal(downloadLine({ store: "GOG", steam: false, done: 2, total: 9, place: { section: "paused", acts: [] } }, say), "GOG · Paused · 2 GB of 9 GB");
  assert.equal(downloadLine({ store: "GOG", steam: false, done: 0, total: 0, why: "Not enough space", place: { section: "paused", acts: [] } }, say), "GOG · Not enough space");
  assert.equal(downloadAside({ store: "GOG", steam: false, done: 0, total: 0, place: next }, String), "2");
  assert.equal(downloadAside({ store: "GOG", steam: false, done: 1, total: 5, speed: 2, place: { section: "now", acts: [] } }, (s) => `${s} s`), "2 s");
});

test("the summary counts, and adds the size only when it is known", () => {
  const rows = [{ place: { section: "now", acts: [] }, bytes: 74 }, { place: { section: "next", acts: [] }, bytes: 38 }];
  assert.equal(queueSummary(rows, say), "1 now · 1 next · 112 GB in all");
  assert.equal(queueSummary([...rows, { place: { section: "next", acts: [] } }], say), "1 now · 2 next");
});

test("a download waiting for a game says which, then finishes by itself", () => {
  assert.equal(stagedWords("update", "Elden Ring", say.t), "Waiting for Elden Ring to close · then the update goes in by itself");
  assert.equal(stagedWords("dlc", undefined, say.t), "Waiting for Steam to be free · then the DLC goes in by itself");
  assert.equal(stagedWords("extras", "Elden Ring", say.t), "Waiting for Elden Ring to close · then sets up what it needs");
  assert.equal(stagedWords("extrasRunning", undefined, say.t), "Setting up what the game needs (Visual C++, DirectX)");
});

test("Steam's Cancel: a new game either way, Core's own changes, never an update Steam is on", () => {
  assert.equal(steamCanCancel({ section: "now", route: "steamApp", acts: [] }, false), true);
  assert.equal(steamCanCancel({ section: "now", acts: [] }, true), false);
  assert.equal(steamCanCancel({ section: "now", route: "steamLibrary", acts: [] }, true), true);
  assert.equal(steamCanCancel({ section: "now", route: "steamUpdate", acts: [] }, true), false);
  assert.equal(steamCanCancel({ section: "next", route: "steamUpdate", acts: [] }, true), true);
});
