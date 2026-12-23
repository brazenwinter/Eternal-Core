// Core 2.3.0: the traced controller drawings (pads/art/*.ts) and the maps that light them (pads/<kind>.ts `art.map`).
// Run with: node --test src/eternal/control/padArt.test.mjs
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const dir = new URL("./pads/", import.meta.url);
const read = (path) => readFileSync(new URL(path, dir), "utf8").replace(/\r\n/g, "\n");

/** Each art module: its exported name, the inputs it has, its markup. */
function arts() {
  const out = new Map();
  for (const file of readdirSync(new URL("art/", dir)).filter((name) => name.endsWith(".ts"))) {
    const source = read(`art/${file}`);
    const name = source.match(/export const (\w+): PadArt/)[1];
    const parts = JSON.parse(source.match(/\n  parts: (\{.*\}),\n/)[1]);
    const markup = JSON.parse(source.match(/\n  markup: (".*"),\n/)[1]);
    out.set(name, { file, parts, markup });
  }
  return out;
}

test("every traced drawing gives each input its own part and keeps its gradients to itself", () => {
  const all = arts();
  assert.equal(all.size, 10, "ten drawings: nine pads, the Steam Controller's back as well");
  const prefixes = new Set();
  for (const [name, { parts, markup }] of all) {
    const groups = [...markup.matchAll(/data-part="([^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual([...new Set(groups)].sort(), Object.keys(parts).sort(), `${name}: one group per input`);
    const ids = [...markup.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
    const prefix = new Set(ids.map((id) => id.split("-")[0]));
    assert.ok(prefix.size <= 1, `${name}: one prefix for its ids`);
    for (const p of prefix) { assert.ok(!prefixes.has(p), `${name}: its prefix isn't another drawing's`); prefixes.add(p); }
    for (const [, ref] of markup.matchAll(/url\(#([^)]+)\)/g)) assert.ok(ids.includes(ref), `${name}: ${ref} is defined`);
    assert.ok(!/<script|on\w+=/i.test(markup), `${name}: drawing only`);
  }
});

test("every control a pad lights is in its drawing", () => {
  const all = arts();
  let checked = 0;
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".ts") && !["types.ts", "shared.ts", "geometry.ts"].includes(name))) {
    const source = read(file);
    const art = source.match(/art: \{ front: (\w+)(?:, back: (\w+))?, map: (\{.*?\})(?: \}|, variants)/);
    if (!art) continue;
    checked += 1;
    const front = all.get(art[1]);
    const back = art[2] ? all.get(art[2]) : undefined;
    assert.ok(front, `${file}: its drawing exists`);
    const known = new Set([...Object.keys(front.parts), ...Object.keys(back?.parts ?? {})]);
    if (art[3].includes('DPAD_ON("dpad")')) assert.ok(known.has("dpad"), `${file}: a D-pad to light`);
    for (const [, target] of art[3].matchAll(/"((?:btn|stick|trigger|bumper|dir|touchpad|trackpad)[^"]*)"/g)) {
      assert.ok(known.has(target), `${file}: ${target} is in the drawing`);
    }
  }
  assert.equal(checked, 8, "eight kinds are traced (the Wii Remote's LEGO body is a variant)");
});

test("the original Steam Controller has no drawing of its own", () => {
  assert.throws(() => read("steam.ts"));
  assert.match(readFileSync(new URL("./controls.ts", import.meta.url), "utf8"), /const steam: Pad = \{ \.\.\.generic/);
});

test("2.5.0: no drawing bakes a lit ring into a stick, and the Xbox pad's letters and D-pad are its own colours", () => {
  const all = arts();
  for (const [name, { markup }] of all) {
    assert.ok(!/#c8394a|#e0314a/i.test(markup), `${name}: crimson comes only from art.css (focus), never from the trace`);
  }
  const xbox = [...all.values()].find((entry) => entry.file === "xbox-series.ts").markup;
  const letter = (l) => xbox.match(new RegExp(`fill="(#[0-9a-f]{6})"[^>]*>${l}</text>`, "i"))?.[1]?.toLowerCase();
  assert.deepEqual(["A", "B", "X", "Y"].map(letter), ["#2f9e44", "#d4313f", "#1f6fd1", "#d9a400"]);
  assert.ok(!/#e1d4b6|#aea183|#b9a77e/i.test(xbox), "the D-pad is neutral grey, not mustard");
});
