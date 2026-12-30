// Core 4.0.0 (board M40Page, his yes of 29 Dec): nothing on the monitor under 40 px at 1080p. Reads every CSS file under
// src/eternal/screens/dock/ (pages/ included, so the guide, play and room slices' pages are checked after the join) and
// resolves each font size the way dock.css does: var(--px) and var(--u) are one board pixel at 1080p (--dock-scale 1), vh is
// 10.8 px. A size this check can't read fails too: write it as calc(<px> * var(--px)).
// Run with: node --test src/eternal/screens/dock/sizes.test.mjs
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const SMALLEST = 40;

function cssFiles(folder) {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    return statSync(path).isDirectory() ? cssFiles(path) : name.endsWith(".css") ? [path] : [];
  });
}

/** Core 4.0.0 (join): a page's own name for one board pixel (Guide's --gp, play's --pp, room's --fp and --sp): a custom
 *  property set to var(--px …), var(--u …) or 100vh / 1080 (times --dock-scale or not). Read from the page's own file. */
export function boardUnits(css) {
  const names = new Set(["px", "u"]);
  for (const match of css.matchAll(/--([\w-]+)\s*:\s*([^;}]+)/g)) {
    const def = match[2].trim();
    if (/^var\(--(?:px|u)\b/.test(def) || /^calc\(\s*100vh\s*\/\s*1080(?:\s*\*\s*var\(--dock-scale(?:,\s*1)?\))?\s*\)$/.test(def)) names.add(match[1]);
  }
  return names;
}

/** The size at 1080p in px, "relative" for a size that follows its parent, or null when it can't be read. */
export function pxAt1080(value, units = new Set(["px", "u"])) {
  const text = value.trim().replace(/\s*!important$/, "");
  const unit = /^calc\(\s*(-?\d*\.?\d+)\s*\*\s*var\(--([\w-]+)\)\s*\)$/.exec(text) ?? /^calc\(\s*var\(--([\w-]+)\)\s*\*\s*(-?\d*\.?\d+)\s*\)$/.exec(text)?.slice(0, 3).reverse();
  if (unit && units.has(unit[2])) return Number(unit[1]);
  if (/^(inherit|initial|unset)$/.test(text)) return "relative";
  let match = /^(-?\d*\.?\d+)px$/.exec(text);
  if (match) return Number(match[1]);
  match = /^(-?\d*\.?\d+)vh$/.exec(text);
  if (match) return Number(match[1]) * 10.8;
  match = /^calc\(\s*(-?\d*\.?\d+)\s*\*\s*var\(--(?:px|u)\)\s*\)$/.exec(text) ?? /^calc\(\s*var\(--(?:px|u)\)\s*\*\s*(-?\d*\.?\d+)\s*\)$/.exec(text);
  if (match) return Number(match[1]);
  match = /^(\d*\.?\d+)(em|rem)$/.exec(text);
  if (match) return Number(match[1]) >= 1 ? "relative" : null;
  match = /^(\d*\.?\d+)%$/.exec(text);
  if (match) return Number(match[1]) >= 100 ? "relative" : null;
  return null;
}

test("the size reader reads the dock's units", () => {
  assert.equal(pxAt1080("calc(54 * var(--px))"), 54);
  assert.equal(pxAt1080("calc(var(--u) * 42)"), 42);
  assert.equal(pxAt1080("44px"), 44);
  assert.equal(pxAt1080("4vh"), 43.2);
  assert.equal(pxAt1080("inherit"), "relative");
  assert.equal(pxAt1080("0.8em"), null, "smaller than its parent: can't be checked");
  assert.equal(pxAt1080("clamp(1rem, 2vw, 3rem)"), null);
  const units = boardUnits(".g { --gp: var(--px, calc(var(--gu) * var(--dock-scale, 1))); --fp: calc(100vh / 1080 * var(--dock-scale, 1)); --x: 3px; }");
  assert.equal(pxAt1080("calc(52 * var(--gp))", units), 52);
  assert.equal(pxAt1080("calc(42 * var(--fp))", units), 42);
  assert.equal(pxAt1080("calc(42 * var(--x))", units), null, "a name that isn't one board pixel can't be read");
});

test("nothing on the monitor is under 40 px at 1080p", () => {
  const files = cssFiles(here);
  assert.ok(files.some((file) => file.endsWith("dock.css")), "dock.css is read");
  const small = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8").replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");
    const units = boardUnits(text);
    for (const match of text.matchAll(/font-size\s*:\s*([^;}]+)/g)) {
      const px = pxAt1080(match[1], units);
      if (px === "relative") continue;
      if (px == null || px < SMALLEST) small.push(`${relative(here, file)}: font-size ${match[1].trim()}${px == null ? " (write it as calc(<px> * var(--px)))" : ` = ${px} px`}`);
    }
    for (const match of text.matchAll(/(?:^|[;{\s])font\s*:\s*([^;}]+)/g)) small.push(`${relative(here, file)}: font: ${match[1].trim()} (use font-size, so it can be checked)`);
  }
  assert.deepEqual(small, []);
});
