// Core 3.1.0 (T5): the age check helper in Core's Steam store window (src-tauri/src/eternal/store_agecheck.js). He picks his
// own date: the script changes a field only in answer to his Left/Right, and never stores, reads back or sends a date.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const script = readFileSync(new URL("../../../src-tauri/src/eternal/store_agecheck.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the age check helper runs only on Steam's age check page", () => {
  assert.match(script, /location\.hostname !== "store\.steampowered\.com"/);
  assert.match(script, /\/\^\\\/agecheck\\\/\//);
});

test("Core never fills in or keeps a birth date", () => {
  assert.doesNotMatch(script, /localStorage|sessionStorage|document\.cookie|indexedDB|fetch\(|XMLHttpRequest|postMessage/);
  // The only writes to a field are a step of one from the value he has, inside the Left/Right handler.
  const writes = script.match(/selectedIndex\s*=(?!=)/g) ?? [];
  assert.equal(writes.length, 1);
  assert.match(script, /field\.selectedIndex \+ side/);
  assert.doesNotMatch(script, /\.value\s*=(?!=)/);
});

test("the store window loads it", () => {
  const window = readFileSync(new URL("../../../src-tauri/src/eternal/store_window.rs", import.meta.url), "utf8");
  assert.match(window, /initialization_script\(include_str!\("store_agecheck\.js"\)\)/);
});
