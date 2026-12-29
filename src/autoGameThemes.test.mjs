import assert from "node:assert/strict";
import test from "node:test";
import { justInstalled, newGameQueue } from "./autoGameThemes.ts";
test("new games without an answer are asked for once in a run, and again at the next start", () => {
  const kept = {}, store = { getItem: (key) => kept[key] ?? null, setItem: (key, value) => { kept[key] = value; } };
  const run = newGameQueue(store);
  run.add(["a", "b", "c"]);
  assert.deepEqual([run.next(), run.next()], [["a", "b", "c"], []]);
  run.done(["a"]);
  // Installed again meanwhile: it is new again.
  run.add(["c"]);
  assert.deepEqual(run.next(), ["c"]);
  const later = newGameQueue(store);
  assert.deepEqual(later.next(), ["b", "c"]);
  later.clear();
  assert.deepEqual(newGameQueue(store).next(), []);
  assert.deepEqual(newGameQueue({ getItem: () => "{", setItem() {} }).next(), []);
});

const game = (id, installed = true, extra = {}) => ({ id, name: id, installed, installedAt: null, hidden: false, kind: "game", ...extra });
const now = 1_000_000;

test("a game that becomes installed is new, one that already was is not", () => {
  const before = [game("steam:1"), game("steam:2", false), game("epic:3", false)];
  assert.deepEqual(justInstalled(before, [game("steam:1"), game("steam:2"), game("epic:3", false)], now), ["steam:2"]);
  assert.deepEqual(justInstalled(before, before, now), []);
});

test("the first reading of the library installs nothing", () => {
  assert.deepEqual(justInstalled([], [game("steam:1"), game("steam:2")], now), []);
});

test("an account just linked is not a row of installations", () => {
  const before = [game("steam:1")];
  const linked = ["a", "b", "c", "d"].map((id) => game(`gog:${id}`));
  assert.deepEqual(justInstalled(before, [...before, ...linked], now), []);
  assert.deepEqual(justInstalled(before, [...before, ...linked, game("xbox:9", true, { installedAt: now - 60 })], now), ["xbox:9"]);
  assert.deepEqual(justInstalled(before, [...before, game("battlenet:x")], now), ["battlenet:x"]);
});

test("imported and emulated games are new when they are added, all of them, and never when a drive comes back", () => {
  const before = [game("steam:1"), game("custom:old", true, { source: "custom", addedAt: 5 })];
  const roms = ["a", "b", "c", "d", "e"].map((id) => game(`custom:${id}`, true, { source: "custom", emulationPlatform: "ps2", addedAt: now - 30 }));
  const manual = game("custom:pc", true, { source: "custom" });
  assert.deepEqual(justInstalled(before, [...before, ...roms, manual], now), [...roms, manual].map(({ id }) => id));
  const back = ["x", "y"].map((id) => game(`custom:${id}`, true, { source: "custom", emulationPlatform: "n64", addedAt: 9 }));
  assert.deepEqual(justInstalled(before, [...before, ...back], now), []);
  assert.deepEqual(justInstalled([...before, { ...back[0], installed: false }], [...before, back[0]], now), []);
  // They do not make a store's own installation look like an account just linked.
  assert.deepEqual(justInstalled(before, [...before, ...roms, game("battlenet:x")], now).at(-1), "battlenet:x");
});

test("a recorded installation counts once, and apps and hidden games never do", () => {
  const listed = [game("xbox:9", true)];
  const recorded = [game("xbox:9", true, { installedAt: now })];
  assert.deepEqual(justInstalled(listed, recorded, now), ["xbox:9"]);
  assert.deepEqual(justInstalled(recorded, [...recorded], now), []);
  assert.deepEqual(justInstalled(listed, [...listed, game("a", true, { kind: "app" }), game("b", true, { hidden: true }),
    game("c", true, { emulationPlatform: "ps2", hidden: true })], now), []);
});
