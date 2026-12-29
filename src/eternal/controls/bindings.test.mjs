// Core 2.3.0: the controls ratchet (controls.md §4c 3 and 4). Every screen should bind meanings (map.ts, useMeanings), not raw
// buttons. Today many still compare raw buttons; rawInput.allow.json lists each file and how many it has. This test fails
// when a count goes up or a new file appears, and says "can shrink" when one goes down, so each fix makes it stricter.
// Aster's own files (outside src/eternal) are listed apart: upstream merges move their counts, so there it only warns.
// It also fails outright if hold View for Settings or hold B for Home comes back, or a third hold length appears.
// Regenerate the list after a fix: UPDATE_ALLOW=1 node --test src/eternal/controls/bindings.test.mjs
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { EXCEPTIONS, TAKES_EVERY_BUTTON } from "./map.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const src = join(root, "src");
const allowFile = new URL("./rawInput.allow.json", import.meta.url);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}
const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const rel = (path) => relative(root, path).split(sep).join("/");
const files = walk(src).map((path) => ({ path: rel(path), text: read(path) }));

/** The controls map's own files, and the screens his kept exceptions and the tester are. */
const SKIP = new Set(["src/eternal/controls/map.ts", "src/eternal/controls/useMeanings.ts", "src/input.ts",
  ...EXCEPTIONS.map((entry) => entry.file), ...TAKES_EVERY_BUTTON]);
const eternal = (path) => path.startsWith("src/eternal/");

/** Raw comparisons of the buttons that carry a meaning (X, Y, Start, View, the shoulders and triggers). */
const RAW = /(?:===|!==)\s*"(?:x|y|menu|view|lb|rb|lt|rt)"|case\s+"(?:x|y|menu|view|lb|rb|lt|rt)"\s*:/g;
function rawCounts() {
  const out = {};
  for (const { path, text } of files) {
    if (SKIP.has(path) || !text.includes("useInput(")) continue;
    const count = (text.match(RAW) ?? []).length;
    if (count) out[path] = count;
  }
  return out;
}

/** Footer hints that give X, Y, Start or View a job of their own: ["x", "Share"], ["y", "Install"], ["view", …]. */
const HINT = /\[\s*"(x|y|menu|view)"\s*,\s*(?:t\()?"([^"]+)"/g;
const USUAL = { x: /options|more|menu|close/i, y: /search|jarvis|talk/i, menu: /more|menu|options|full page|expand|update all|extended/i, view: /^$/ };
function hintCounts() {
  const out = {};
  for (const { path, text } of files) {
    if (SKIP.has(path) || !text.includes("useHints(") || path === "src/eternal/controls/ShortcutsPage.tsx") continue;
    let count = 0;
    for (const [, button, label] of text.matchAll(HINT)) if (!USUAL[button].test(label)) count++;
    if (count) out[path] = count;
  }
  return out;
}

/** Hold lengths named in code: anything held for a time that isn't the map's 600 or 1000 ms. */
const HOLD_CONST = /const\s+([A-Z_]*(?:HOLD|CLEAR_ALL|POWER_OFF|LONG_PRESS)[A-Z_]*_MS)\s*=\s*(\d+)/g;
const PRESS_HOLD = /usePressHold\(\{[^}]*?\bms:\s*(\d+)/g;
function holdLengths() {
  const out = {};
  for (const { path, text } of files) {
    if (path === "src/eternal/controls/map.ts") continue;
    // 3.5.0: Aster 1.3's holdSpring.ts HOLD_RETURN_MS is how long a ring takes to open again after a release, not a hold.
    for (const [, name, value] of text.matchAll(HOLD_CONST)) if (value !== "600" && value !== "1000" && !name.endsWith("_RETURN_MS")) out[`${path}#${name}`] = Number(value);
    for (const [, value] of text.matchAll(PRESS_HOLD)) if (value !== "600" && value !== "1000") out[`${path}#usePressHold`] = Number(value);
  }
  return out;
}

const split = (counts) => ({
  eternal: Object.fromEntries(Object.entries(counts).filter(([path]) => eternal(path)).sort()),
  aster: Object.fromEntries(Object.entries(counts).filter(([path]) => !eternal(path)).sort()),
});

if (process.env.UPDATE_ALLOW) {
  const raw = split(rawCounts()), hints = split(hintCounts());
  writeFileSync(allowFile, JSON.stringify({
    note: "Core 2.3.0 controls ratchet (bindings.test.mjs). Counts may only go down. Regenerate: UPDATE_ALLOW=1 node --test src/eternal/controls/bindings.test.mjs",
    raw: raw.eternal, rawAster: raw.aster, hints: hints.eternal, hintsAster: hints.aster, holds: holdLengths(),
  }, null, 2) + "\n");
}
const allow = JSON.parse(readFileSync(allowFile, "utf8"));

function ratchet(name, now, allowed, strict) {
  const grew = [], shrank = [];
  for (const [path, count] of Object.entries(now)) {
    const was = allowed[path] ?? 0;
    if (count > was) grew.push(`${path}: ${was} → ${count}`);
  }
  for (const [path, count] of Object.entries(allowed)) if ((now[path] ?? 0) < count) shrank.push(`${path}: ${count} → ${now[path] ?? 0}`);
  if (shrank.length) console.log(`[controls] ${name}: allow list can shrink (UPDATE_ALLOW=1):\n  ${shrank.join("\n  ")}`);
  if (!strict) { if (grew.length) console.log(`[controls] ${name} (Aster's files, not enforced):\n  ${grew.join("\n  ")}`); return; }
  assert.deepEqual(grew, [], `${name}: a screen binds raw buttons where the map should be used (map.ts, useMeanings)`);
}

test("Core's screens bind no more raw X, Y, Start, View or shoulder buttons than they did", () => {
  const now = split(rawCounts());
  ratchet("raw buttons", now.eternal, allow.raw, true);
  ratchet("raw buttons", now.aster, allow.rawAster, false);
});

test("Core's footers give X, Y, Start and View no new jobs", () => {
  const now = split(hintCounts());
  ratchet("hints", now.eternal, allow.hints, true);
  ratchet("hints", now.aster, allow.hintsAster, false);
});

test("no third hold length appears", () => {
  const now = holdLengths();
  const fresh = Object.entries(now).filter(([key, value]) => allow.holds[key] !== value).map(([key, value]) => `${key} = ${value}`);
  for (const [key, value] of Object.entries(allow.holds)) if (!(key in now)) console.log(`[controls] holds: ${key} (${value}) is gone; the allow list can shrink`);
  assert.deepEqual(fresh, [], "a hold that is neither 0.6 s nor 1 s (map.ts HOLD_MS, CONFIRM_MS)");
});

test("hold View for Settings and hold B for Home never come back", () => {
  for (const { path, text } of files) {
    assert.ok(!/setCoreViewHold|CORE_VIEW_HOLD_MS|coreViewHold\b/.test(text), `${path}: hold View → Settings is back`);
  }
  const input = read(join(src, "input.ts"));
  assert.ok(!/goTo\(\s*"settings"\s*\)/.test(input), "input.ts opens Settings");
  const controls = read(join(src, "eternal/controls/CoreControls.tsx"));
  // B is never the shell's: hold L3 is Home.
  assert.ok(!/action\s*===\s*"b"/.test(controls), "CoreControls takes B (hold B → Home?)");
  assert.ok(/hold:\s*\(\)\s*=>\s*latest\.current\.goTo\("home"\)/.test(controls), "hold L3 is no longer Home");
  // In the Rust readers too: capture's hold is the map's 0.6 s, the launch screen's the 1 s ring.
  const capture = read(join(root, "src-tauri/src/eternal/capture.rs"));
  assert.match(capture, /const HOLD: Duration = Duration::from_millis\(600\);/);
  const curtain = read(join(root, "src-tauri/src/launch_curtain/hold.rs"));
  assert.match(curtain, /const HOLD: Duration = Duration::from_millis\(1000\);/);
});
