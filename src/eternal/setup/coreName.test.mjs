// Core 3.3.0: Setup's first and last screens say Core with the orb as its O (CoreName.tsx).
// Run with: node --test src/eternal/setup/coreName.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CORE_LETTERS, ORB } from "../shell/geometry.ts";
import { EYE, NAME, NAME_LETTERS, NAME_ROOM, NAME_SCALE } from "./coreNameRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
/** A letter's own left and right edge, from its drawing. */
function edges(letter) {
  const numbers = [];
  let command = "";
  for (const [token] of CORE_LETTERS[letter].matchAll(/[A-Z]|-?[\d.]+/g)) if (/[A-Z]/.test(token)) numbers.push([command = token]); else numbers.at(-1).push(Number(token));
  const xs = numbers.flatMap(([at, ...values]) => at === "H" ? values : at === "V" || at === "Z" ? [] : values.filter((_, i) => i % 2 === 0));
  return [Math.min(...xs), Math.max(...xs)];
}
const placed = NAME_LETTERS.map(({ letter, x }) => edges(letter).map((edge) => x + edge * NAME_SCALE));

test("C stands left of the orb, R and E right of it, and none touches its ring or ball", () => {
  assert.deepEqual(NAME_LETTERS.map(({ letter }) => letter), [0, 2, 3], "the O is the orb");
  // The orb as the guide draws it: its 228 box fills the eye's width, its middle on the eye's.
  const unit = EYE.width / 228;
  const tilt = ORB.ring.rotate * Math.PI / 180;
  const reach = Math.hypot(ORB.ring.rx * Math.cos(tilt), ORB.ring.ry * Math.sin(tilt)) + ORB.ring.width / 2;
  const left = EYE.width / 2 - reach * unit;
  const right = EYE.width / 2 + Math.max(reach, ORB.ball.cx + ORB.ball.r - ORB.cx) * unit;
  const [c, r, e] = placed;
  assert.ok(c[1] <= left - 8 && r[0] >= right + 8 && e[0] > r[1], JSON.stringify({ placed, left, right }));
  // The disc, not the ring, is the O the eye reads: the gaps on its two sides look the same.
  const disc = (ORB.bezel.r + ORB.bezel.width / 2) * unit;
  assert.ok(Math.abs((EYE.width / 2 - disc - c[1]) - (r[0] - EYE.width / 2 - disc)) < 4);
  assert.ok(NAME.height < 2 * disc && NAME.height > 1.7 * disc);
});

test("the drawing holds the whole name and the step's slot leaves it room", () => {
  assert.ok(Math.abs(NAME.left - placed[0][0]) < .01 && Math.abs(NAME.right - placed[2][1]) < .01);
  const css = read("./core-name.css");
  assert.match(css, /:root:not\(\.core-aster-mode\) \.setup-guide-slot\.is-wordmark/);
  const room = (side) => Number(new RegExp(`--ext-${side}: ([\\d.]+)`).exec(css)[1]);
  assert.ok(Math.abs(room("l") - NAME_ROOM.left) < .01 && Math.abs(room("r") - NAME_ROOM.right) < .01);
});

test("Aster's letters are drawn only in Aster mode, and a blink keeps the O an orb", () => {
  const scene = read("../../components/asterScenes/LettersScene.tsx");
  assert.match(scene, /export function Letters\([^\n]*useCoreMarks\(\) \? <CoreName \{\.\.\.props\} \/> : <LettersAster/);
  assert.match(read("../shell/eye.tsx"), /form=\{mood === "closed" \? "orb" : undefined\}/);
  assert.doesNotMatch(read("../../views/Setup.tsx"), /"Welcome to"\)\} Aster/);
});
