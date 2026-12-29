// Core 3.4.0: 4K 120's order, best first (boards M34FourK, M34FourKGames).
import assert from "node:assert/strict";
import test from "node:test";
import { listLine, mostPlayed, planFourK, planLines } from "./fourKRules.ts";

const base = { emulated: false, antiCheat: false, dx12: true, upscalers: ["fsr"], fsr4: true, losslessInstalled: true, fileKind: "unreal" };

test("a DirectX 12 game with an upscaler of its own gets OptiScaler's FSR 4 and frame generation, limited to 60", () => {
  const plan = planFourK(base);
  assert.deepEqual([plan.sharpness, plan.smoothness, plan.frameLimit], ["opti-fsr4", "opti", 60]);
  assert.deepEqual(plan.menu, []);
  assert.equal(planLines(plan).smoothnessDetail, "Doubles 60 to 120. Still experimental");
});

test("without DirectX 12 or an upscaler of its own, Lossless Scaling does both, never two at once", () => {
  const plan = planFourK({ ...base, dx12: false, fileKind: "none" });
  assert.deepEqual([plan.sharpness, plan.smoothness], ["lossless", "lossless"]);
  assert.deepEqual(plan.menu, ["Resolution: 3840 × 2160", "Window: Borderless"]);
});

test("anti-cheat and emulated games get nothing from outside", () => {
  assert.equal(planFourK({ ...base, antiCheat: true }).smoothness, "none");
  assert.equal(planFourK({ ...base, emulated: true }).kind, "emulator");
  assert.equal(listLine(planFourK({ ...base, antiCheat: true }), false, false), "Online with anti-cheat: nothing outside the game is used");
});

test("the list says what Core filled in and what stays his", () => {
  assert.equal(listLine(planFourK(base), true, true), "Core filled it in");
  assert.equal(listLine(planFourK({ ...base, fileKind: "none" }), false, false), "2 things to set in its own menu");
  assert.deepEqual(mostPlayed([{ id: "a", minutes: 5 }, { id: "b", minutes: 50 }, { id: "c", minutes: 0 }]).map((game) => game.id), ["b", "a"]);
});
