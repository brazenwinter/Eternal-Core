import assert from "node:assert/strict";
import test from "node:test";
import { frameChoice, framePlaces, leaving, turns } from "./losslessFrames.ts";

const profile = { frameGeneration: "LSFG4", mode: "FIXED", olderMode: "X2", multiplier: 2, target: 120 };
const move = (now, choice, at) => ({ ...now, ...choice.steps[at].change });
const strip = (choice) => framePlaces(choice.added).filter(({ filled }) => filled).map(({ added }) => added ? "+" : "o").join("");
const added = (choice) => strip(choice).split("+").length - 1;

test("frame generation goes off and comes back to the same technology", () => {
  const off = move(profile, frameChoice(profile), 0);
  assert.deepEqual([frameChoice(off, "LSFG3").at, added(frameChoice(off, "LSFG3"))], [0, 0]);
  const back = move(off, frameChoice(off, "LSFG3"), 2);
  assert.deepEqual([back.frameGeneration, back.multiplier, frameChoice(back).at], ["LSFG3", 3, 2]);
  assert.equal(move(off, frameChoice(off), 1).frameGeneration, "LSFG4");
});

test("the picture shows the frames that are added", () => {
  const times = (multiplier) => strip(frameChoice({ ...profile, multiplier }));
  assert.deepEqual([2, 3, 4, 6].map(times), ["o+o", "o++o", "o+++o", "o+++++o"]);
  assert.equal(times(20).length, 21);
  assert.equal(strip(frameChoice({ ...profile, frameGeneration: "Off" })), "oo");
  // As many as needed: no number to show, only the game.
  for (const target of [60, 90, 120, 240]) assert.equal(strip(frameChoice({ ...profile, mode: "ADAPTIVE", target })), "o");
  assert.equal(strip(frameChoice({ ...profile, mode: "ADAPTIVE", frameGeneration: "Off" })), "o");
});

test("pieces come one after the other and leave the other way round", () => {
  const two = framePlaces(1), four = framePlaces(3);
  assert.deepEqual(turns(two, four).slice(0, 5), [0, 0, 0, 1, 0]);
  assert.deepEqual(turns(four, two).slice(0, 5), [0, 0, 1, 0, 0]);
  assert.ok(turns(two, two).every((turn) => turn === 0));
});

test("a value chosen elsewhere is shown and is not changed by standing still", () => {
  const six = { ...profile, multiplier: 6 };
  const choice = frameChoice(six);
  assert.deepEqual([choice.at, choice.steps[5].text], [5, "6X"]);
  assert.deepEqual(move(six, choice, choice.at), six);
});

test("a value chosen elsewhere can be taken back after a step away", () => {
  const far = { ...profile, mode: "ADAPTIVE", target: 144 };
  const now = frameChoice(far), own = leaving(far), left = move(far, now, now.at - 1);
  assert.equal(left.target, 140);
  const after = frameChoice(left, undefined, own);
  assert.equal(move(left, after, after.at + 1).target, 144);
  assert.equal(leaving(left, own), 144);
  // Gone for good once nothing remembers it.
  assert.equal(move(left, frameChoice(left), frameChoice(left).at + 1).target, 145);
  assert.equal(leaving(profile), undefined);
});

test("adaptive chooses the frame rate to reach", () => {
  const fast = frameChoice({ ...profile, mode: "ADAPTIVE", target: 165 });
  assert.deepEqual([fast.label, fast.steps[fast.at].text, fast.added], ["Target frame rate", "165 FPS", null]);
});

test("the slider goes from off to all that Lossless Scaling can do", () => {
  const ends = (choice) => [choice.steps[0].text, choice.steps[1].text, choice.steps.at(-1).text, choice.steps.length];
  assert.deepEqual(ends(frameChoice(profile)), [undefined, "2X", "20X", 20]);
  assert.deepEqual(ends(frameChoice({ ...profile, mode: "ADAPTIVE" })), [undefined, "30 FPS", "360 FPS", 68]);
});

test("older versions only multiply", () => {
  const older = frameChoice({ ...profile, mode: "ADAPTIVE", frameGeneration: "LSFG2", olderMode: "X4" });
  assert.deepEqual([older.label, older.at, older.steps[3].text], ["Frame multiplier", 3, "4X"]);
  assert.equal(frameChoice({ ...profile, frameGeneration: "LSFG1" }).steps.length, 2);
});
