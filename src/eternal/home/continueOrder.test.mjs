// Run with: node --experimental-strip-types --test src/eternal/home/continueOrder.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { byLastPlayed, continueOrder, continueOrderWithRunning } from "./continueOrder.ts";

const game = (id, lastPlayed = null, installed = true) => ({ id, name: id, lastPlayed, installed, hidden: false, favorite: false, playtimeMinutes: 0 });

test("played games come first, newest at the head", () => {
  const list = [game("new-install", null), game("old-play", 100), game("fresh-play", 300), game("never", null)];
  assert.deepEqual(continueOrder(list).map((g) => g.id), ["fresh-play", "old-play", "new-install", "never"]);
});

test("downloads keep the very front of the rail", () => {
  const list = [game("core-dl:1", 999999), game("core-dl:2", null), game("a", 50), game("b", null), game("c", 70)];
  assert.deepEqual(continueOrder(list).map((g) => g.id), ["core-dl:1", "core-dl:2", "c", "a", "b"]);
});

test("tiles still installing keep their leading slot", () => {
  const list = [game("on-its-way", null, false), game("a", 50), game("b", 70)];
  assert.deepEqual(continueOrder(list).map((g) => g.id), ["on-its-way", "b", "a"]);
});

test("a game playing now keeps the place shelf() gave it", () => {
  const list = [game("running", 10), game("a", 50), game("b", 70)];
  assert.deepEqual(continueOrderWithRunning(list, new Set(["running"])).map((g) => g.id), ["running", "b", "a"]);
});

test("unplayed games keep Aster's order among themselves", () => {
  const list = [game("a", null), game("b", null), game("c", null), game("played", 10)];
  assert.deepEqual(continueOrder(list).map((g) => g.id), ["played", "a", "b", "c"]);
});

test("ties on last played are stable, not shuffled", () => {
  const list = [game("a", 100), game("b", 100), game("c", 100)];
  assert.deepEqual(byLastPlayed(list).map((g) => g.id), ["a", "b", "c"]);
  assert.deepEqual(continueOrder(list).map((g) => g.id), ["a", "b", "c"]);
});

test("a tiny list is returned untouched", () => {
  const one = [game("only", null)];
  assert.equal(continueOrder(one), one);
});
