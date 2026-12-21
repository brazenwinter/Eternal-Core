// Run with: node --experimental-strip-types --test src/eternal/jarvis/ambientLines.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { LAUNCH, UNLOCKED, fillAmbient, pickAmbient } from "./ambientLines.ts";

test("a line needing an unknown figure is never picked", () => {
  const bank = [
    { text: "{name} it is.", needs: ["played"] },
    { text: "{name}, then.", needs: ["played"] },
  ];
  for (let i = 0; i < 20; i++) assert.equal(pickAmbient(bank, { name: "Hades" }, []), null);
  const picked = pickAmbient(bank, { name: "Hades", played: "12 hours" }, []);
  assert.ok(["{name} it is.", "{name}, then."].includes(picked));
});

test("fillAmbient fills the known placeholders and leaves the rest", () => {
  assert.equal(fillAmbient("{name} it is. {played} in so far.", { name: "Hades", played: "12 hours" }),
    "Hades it is. 12 hours in so far.");
  assert.equal(fillAmbient("{name} is {percent}% done.", { name: "Hades" }), "Hades is {percent}% done.");
});

test("a picked line is not picked again while others remain", () => {
  const recent = [];
  const bank = LAUNCH.map((line) => ({ text: line.text, needs: line.needs }));
  const facts = { name: "Hades", played: "12 hours", percent: 40, left: 3 };
  const picks = new Set();
  for (let i = 0; i < bank.length; i++) picks.add(pickAmbient(bank, facts, recent));
  assert.equal(picks.size, bank.length);
});

test("the unlock bank always has a line that needs only the game's name", () => {
  const plain = UNLOCKED.filter((line) => !line.needs?.length);
  assert.ok(plain.length > 0);
  assert.ok(pickAmbient(UNLOCKED, { name: "Hades" }, []));
});
