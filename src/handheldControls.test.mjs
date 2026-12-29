import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";

const read = file => readFileSync(new URL(file, import.meta.url), "utf8");
const source = read("./useHandheldControls.ts");
const helpers = source.slice(source.indexOf("export function wattsAt"), source.indexOf("export const isHandheldControl")).replaceAll("export ", "");
const { wattsAt, positionOf } = runInNewContext(`${stripTypeScriptTypes(`type Power = { min: number; max: number; watts: number | null };\n${helpers}`)}\n({ wattsAt, positionOf })`);

test("the first position is automatic and every other one is a watt", () => {
  assert.equal(wattsAt(7, 0), null);
  assert.equal(wattsAt(7, 1), 7);
  assert.equal(wattsAt(7, 30 - 7 + 1), 30);
  assert.equal(positionOf({ min: 7, max: 30, watts: null }), 0);
  for (let watts = 7; watts <= 30; watts++) assert.equal(wattsAt(7, positionOf({ min: 7, max: 30, watts })), watts);
});

test("a limit past what the device takes now stays on the slider", () => {
  assert.equal(positionOf({ min: 7, max: 25, watts: 30 }), 19);
  assert.equal(positionOf({ min: 7, max: 25, watts: 5 }), 1);
});

test("the panel asks for nothing the native side does not have", () => {
  const native = read("../src-tauri/src/handheld.rs");
  const commands = [...source.matchAll(/invoke<[^>]+>\("(\w+)"/g)].map(match => match[1]);
  assert.deepEqual([...new Set(commands)].sort(), ["handheld_set_charge", "handheld_set_limit", "handheld_status"]);
  const registered = read("../src-tauri/src/lib.rs");
  for (const command of commands) {
    assert.ok(native.includes(`async fn ${command}(`), command);
    assert.ok(registered.includes(`handheld::${command},`), command);
  }
  assert.ok(native.includes('"aster:handheld"') && source.includes('"aster:handheld"'));
});
