// Core 2.2.0: Surprise me never repeats, and the die is a real d6.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { surpriseCandidates, surpriseWeight, weightedDraw, SIT_OUT } from "./eternal/jarvis/surpriseRules.ts";

const games = (n) => Array.from({ length: n }, (_, i) => ({ id: `g${i}`, lastPlayed: null }));

test("five rolls in a row are five different games, and Roll again always changes game", () => {
  const pool = games(8);
  const history = [];
  for (let roll = 0; roll < 40; roll++) {
    const choices = surpriseCandidates(pool, history, history.at(-1));
    const pick = weightedDraw(choices, () => 1, () => (roll * 0.37) % 1);
    assert.ok(pick);
    assert.ok(!history.slice(-SIT_OUT).includes(pick.id), `roll ${roll} repeated one of the last five`);
    history.push(pick.id);
  }
});

test("with fewer games all but one sit out, and one game can't come twice in a row", () => {
  const three = games(3);
  assert.deepEqual(surpriseCandidates(three, ["g0", "g1"]).map((g) => g.id), ["g2"]);
  assert.deepEqual(surpriseCandidates(three, ["g2", "g0", "g1"]).map((g) => g.id), ["g2"]);
  const one = games(1);
  assert.deepEqual(surpriseCandidates(one, []).map((g) => g.id), ["g0"], "the first roll still picks it");
  assert.deepEqual(surpriseCandidates(one, ["g0"]), [], "then nothing is left, and Jarvis says so");
  assert.deepEqual(surpriseCandidates([], []), []);
});

test("games not played in longest are likelier", () => {
  const now = 400 * 86_400;
  assert.ok(surpriseWeight({ id: "a", lastPlayed: now - 200 * 86_400 }, now) > surpriseWeight({ id: "b", lastPlayed: now - 86_400 }, now));
  assert.ok(surpriseWeight({ id: "c", lastPlayed: null }, now) > surpriseWeight({ id: "a", lastPlayed: 1 }, now));
  const items = ["light", "heavy"];
  assert.equal(weightedDraw(items, (item) => item === "heavy" ? 99 : 1, () => .5), "heavy");
  assert.equal(weightedDraw([], () => 1), null);
});

test("the die is a cube of six faces whose opposite sides add up to seven", () => {
  const die = readFileSync(new URL("./eternal/jarvis/Die.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("./eternal/jarvis/jarvis.css", import.meta.url), "utf8");
  assert.match(css, /transform-style: preserve-3d/);
  assert.match(css, /@keyframes core-die-roll \{/);
  assert.match(css, /animation: core-die-roll \.9s/);
  assert.match(die, /back: 7 - front/);
});
