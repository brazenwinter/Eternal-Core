// Core 3.1.0 (3.0.0 tour M1, M2, M3, M5): the guards that keep Orbit's and the tab bars' glide alive. 3.0.0 decided
// "first placement" with `dataset.placed = ""` and `!dataset.placed`, and `!""` is true, so every move counted as the first
// and nothing glided (his log: 98 Orbit opens, no move). These run the real glide helper over a small stand-in for the
// page and prove the second move animates, and scan the source for that kind of check.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { glidePill, GLIDE_MS, LINE_LAG_MS, LINE_MS, PILL_STRETCH, pillFrames, pillOff } from "./orbitGlide.ts";
import { rowsOf } from "./libraryBarRules.ts";
import { CURVE, EASE, SPRING_POP, STAGGER, staggerMs } from "../look/motion.ts";
import { spring } from "../../motion.ts";

// ---- A stand-in for the few DOM pieces the helper touches ------------------------------------------------------------
globalThis.window ??= globalThis;
let drawn = { transform: "none", translate: "none" };
globalThis.getComputedStyle = () => drawn;
globalThis.DOMMatrixReadOnly = class {
  constructor(text) {
    const m = /matrix\(([^)]+)\)/.exec(text ?? "");
    const [a, , , , e] = m ? m[1].split(",").map(Number) : [1, 0, 0, 1, 0, 0];
    this.a = a; this.e = e;
  }
};
function el(box = {}, attributes = []) {
  const attrs = new Map(attributes.map((name) => [name, ""]));
  return {
    offsetLeft: box.left ?? 0, offsetTop: box.top ?? 0, offsetWidth: box.width ?? 0, offsetHeight: box.height ?? 0,
    style: {}, dataset: {}, children: [], parentElement: null, nextElementSibling: null, animations: [],
    hasAttribute: (name) => attrs.has(name), setAttribute: (name, value) => attrs.set(name, value), removeAttribute: (name) => attrs.delete(name),
    animate(frames, timing) { const run = { frames, timing, cancelled: false, cancel() { this.cancelled = true; }, onfinish: null }; this.animations.push(run); return run; },
  };
}
function bar(...boxes) {
  const row = el();
  const pill = el({}, ["data-core-glide-pill"]);
  const line = el({}, ["data-core-glide-line"]);
  const tabs = boxes.map((box) => el(box));
  row.children = [pill, line, ...tabs];
  for (const child of row.children) child.parentElement = row;
  pill.nextElementSibling = line;
  return { row, pill, line, tabs };
}

test("M1: the bar's first placement jumps, and the second move glides (pill and line)", () => {
  const { pill, line, tabs: [one, two] } = bar({ left: 10, top: 4, width: 54, height: 54 }, { left: 80, top: 4, width: 150, height: 54 });
  const first = glidePill(pill, one, false, "orbit");
  assert.deepEqual(first, { placed: true, first: true });
  assert.equal(pill.animations.length, 0, "the first placement doesn't glide");
  assert.equal(pill.dataset.placed, "", "placed is marked");
  const second = glidePill(pill, two, false, "orbit");
  assert.deepEqual(second, { placed: true, first: false }, "an empty-string mark still counts as placed (3.0.0's !\"\" bug)");
  assert.equal(pill.animations.length, 1, "the second move glides");
  assert.equal(pill.animations[0].timing.duration, GLIDE_MS);
  assert.equal(pill.animations[0].timing.easing, EASE.spring);
  assert.equal(line.animations.length, 1, "the line follows");
  assert.equal(line.animations[0].timing.delay, LINE_LAG_MS, "40 ms behind the pill");
  assert.equal(line.animations[0].timing.duration, LINE_MS);
  assert.equal(line.animations[0].timing.easing, EASE.pop, "lands with a small overshoot");
  assert.equal(line.animations[0].timing.fill, "backwards", "it waits where it was");
  assert.equal(line.style.translate, `${80 + 75}px 0`, "centred on the tab");
  assert.equal(pill.style.transform, "translate3d(80px, 0, 0)");
  assert.equal(pill.style.width, "150px");
});

test("M1: the tabs beside it slide (FLIP) on the second move, and the pill and line never slide as tabs", () => {
  const { pill, line, tabs: [one, two, three] } = bar({ left: 0, width: 54, height: 54 }, { left: 60, width: 54, height: 54 }, { left: 120, width: 54, height: 54 });
  glidePill(pill, one, false);
  two.offsetLeft = 60 + 96; // the name opened on the tab before it
  three.offsetLeft = 120 + 96;
  glidePill(pill, two, false);
  assert.equal(three.animations.length, 1, "a neighbour slides from where it was drawn");
  assert.equal(three.animations[0].frames[0].translate, "-96px 0");
  assert.equal(pill.animations.filter((run) => run.frames[0].translate).length, 0);
  assert.equal(line.animations.filter((run) => run.timing.duration === GLIDE_MS).length, 0);
});

test("M2: a tab with no size (Orbit's dialog not open yet) places nothing; the first real size places it at once", () => {
  const { pill, line, tabs: [tab] } = bar({ left: 0, top: 0, width: 0, height: 0 });
  assert.equal(pillOff(pill, tab), false, "nothing to place on");
  assert.deepEqual(glidePill(pill, tab, false), { placed: false, first: true });
  assert.equal(pill.dataset.placed, undefined, "still unplaced, so CSS keeps it hidden");
  assert.equal(pill.style.width, undefined, "no 0 x 0 box written");
  assert.equal(line.dataset.placed, undefined);
  Object.assign(tab, { offsetLeft: 24, offsetTop: 9, offsetWidth: 180, offsetHeight: 54 }); // showModal() gave it a size
  assert.equal(pillOff(pill, tab), true, "the observer sees it off");
  assert.deepEqual(glidePill(pill, tab, false), { placed: true, first: true });
  assert.equal(pill.animations.length, 0, "placed at once, not glided from the corner");
  assert.equal(pill.style.top, "9px");
  assert.equal(line.style.top, `${9 + 54}px`, "the line sits under the pill, never in the row's corner");
  assert.equal(pillOff(pill, tab), false, "an observer's report that changes nothing leaves the pill alone");
  tab.offsetWidth = 200;
  assert.equal(pillOff(pill, tab), true, "a real resize re-places it");
});

test("a press during a glide starts from where the pill is drawn, and Reduce Motion jumps", () => {
  const { pill, line, tabs: [one, two, three] } = bar({ left: 0, width: 60, height: 54 }, { left: 100, width: 60, height: 54 }, { left: 200, width: 60, height: 54 });
  glidePill(pill, one, false);
  glidePill(pill, two, false);
  drawn = { transform: "matrix(1.1, 0, 0, 1, 40, 0)", translate: "30px" };
  glidePill(pill, three, false);
  assert.ok(pill.animations[0].cancelled, "the running glide gives way");
  assert.match(pill.animations[1].frames[0].transform, /^translate3d\(40px, 0, 0\)/, "from the drawn place");
  assert.equal(line.animations[1].frames[0].translate, "30px 0");
  drawn = { transform: "none", translate: "none" };
  const reduced = bar({ left: 0, width: 60, height: 54 }, { left: 100, width: 60, height: 54 });
  glidePill(reduced.pill, reduced.tabs[0], true);
  glidePill(reduced.pill, reduced.tabs[1], true);
  assert.equal(reduced.pill.animations.length + reduced.line.animations.length, 0);
});

test("M3: the pill stretches toward the tab it's heading for, at most 1.15x, and lands at its size", () => {
  const far = pillFrames({ left: 0, width: 60 }, { left: 300, width: 60 });
  const scale = (frame) => Number(/scaleX\(([^)]+)\)/.exec(frame.transform)[1]);
  const left = (frame) => Number(/translate3d\(([-\d.]+)px/.exec(frame.transform)[1]);
  assert.equal(far[1].offset, .4);
  assert.ok(Math.abs(scale(far[1]) - PILL_STRETCH) < 1e-9, `stretch ${scale(far[1])}`);
  assert.equal(scale(far[2]), 1);
  assert.equal(left(far[2]), 300);
  assert.ok(left(far[1]) + 60 * scale(far[1]) / 2 > 30 + 270 * .4, "its centre leads toward the new tab");
  const near = pillFrames({ left: 0, width: 60 }, { left: 6, width: 60 });
  assert.ok(scale(near[1]) < 1.02, "a small step barely stretches");
  const back = pillFrames({ left: 300, width: 60 }, { left: 0, width: 120 });
  assert.equal(scale(back[0]), .5, "it leaves at its old size");
});

test("M3: the motion set has a pop and a spring, and things that arrive together come 30 ms apart, 240 ms at most", () => {
  assert.deepEqual(CURVE.pop, [.34, 1.5, .64, 1]);
  assert.ok(CURVE.spring[1] > 1, "the spring overshoots");
  assert.deepEqual(STAGGER, { step: 30, cap: 240 });
  assert.equal(staggerMs(0), 0);
  assert.equal(staggerMs(3), 90);
  assert.equal(staggerMs(20), 240);
  assert.equal(SPRING_POP.stiffness, spring.pop.stiffness);
  assert.equal(SPRING_POP.damping, spring.pop.damping);
  const css = read("../look/motion.css");
  assert.match(css, /--core-ease-pop: var\(--ui-ease-pop, cubic-bezier\(\.34, 1\.5, \.64, 1\)\);/);
  assert.match(css, /--core-ease-spring: cubic-bezier\(\.3, 1\.25, \.5, 1\);/);
  assert.match(css, /--core-stagger: 30ms;/);
  assert.match(css, /@keyframes core-name-in \{ from \{ opacity: 0; translate: calc\(-\.75rem \* var\(--core-travel\)\) 0; \} \}/);
});

test("M3: Orbit's tabs arrive 30 ms apart on a spring, names slide in, and the line is its own element", () => {
  const nav = read("../../components/SectionNavigation.tsx");
  assert.match(nav, /delay: reduced \? 0 : coreMarks \? staggerMs\(index\) \/ 1000 :/);
  assert.match(nav, /scale: \{ \.\.\.SPRING_POP, delay: staggerMs\(index\) \/ 1000 \}/);
  assert.match(nav, /\.\.\.\(arrive \? \{ scale: \.9 \} : \{\}\)/);
  assert.match(nav, /className="core-glide-line" data-core-glide-line=""/);
  assert.doesNotMatch(nav, /Math\.min\(\.12, index \* \.012\)/, "3.0.0's 12 ms stagger is gone");
  for (const file of ["./orbit.css", "./libraryBar.css"]) {
    const css = read(file);
    assert.match(css, /animation: core-name-in var\(--core-dur-3\) var\(--core-ease-out\) 60ms backwards;/, file);
    assert.match(css, /\[data-ready\]\[data-placed\] \{ opacity: 1;/, `${file}: shown only once placed`);
    assert.match(css, /scale var\(--core-dur-2\) var\(--core-ease-pop\)/, `${file}: the line draws in on the pop curve`);
    assert.doesNotMatch(css, /-glide::after/, `${file}: the line isn't the pill's ::after (the stretch would smear it)`);
  }
});

test("M3: the Library's and Emulation's grid slides in from the shoulder's side, a row at a time", () => {
  assert.deepEqual(rowsOf([10, 10.2, 10, 300, 300, 590]), [0, 0, 0, 1, 1, 2]);
  assert.deepEqual(rowsOf([]), []);
  const libraryBar = read("./libraryBar.tsx");
  assert.match(libraryBar, /tabDirection\(was, index, count\) === "next" \? 1 : -1/);
  assert.match(libraryBar, /\{ opacity: 0, translate: `\$\{shift\}px 0` \}/);
  assert.match(libraryBar, /delay: staggerMs\(rows\[i\]\), fill: "backwards"/);
  const library = read("../../views/Library.tsx");
  // 3.4.0: console pages pass their own step (covers one after another, M34Motion4).
  assert.match(library, /useGridSlide\(grid, filterPage, f, filters\.length, coreBar && !reduced(\)|, emulation && !custom && filter\.console \? CONSOLE_PAGE_SLIDE : undefined\))/);
});

// ---- M5: the source guard ---------------------------------------------------------------------------------------------
const here = fileURLToPath(new URL(".", import.meta.url));
const src = join(here, "..", "..");
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
function sources(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) { if (name !== "node_modules") sources(path, out); }
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.ts$/.test(name)) out.push(path);
  }
  return out;
}

test("M5: no flag is set to an empty string and then read back with ! (always true)", () => {
  const found = [];
  for (const path of sources(src)) {
    const text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
    for (const [, owner, key] of text.matchAll(/([\w.]+)\.dataset\.(\w+)\s*=\s*""/g)) {
      const reread = new RegExp(`!\\s*${owner.replace(/\./g, "\\.")}\\.dataset\\.${key}\\b(?!\\s*[=!]==)`);
      if (reread.test(text)) found.push(`${path.slice(src.length)}: ${owner}.dataset.${key}`);
    }
  }
  assert.deepEqual(found, [], "an empty-string data attribute reads as false: test it with === undefined (or hasAttribute)");
});

test("M5: the bars' resize observers have no window in which they ignore resizes", () => {
  for (const file of ["../../components/SectionNavigation.tsx", "./libraryBar.tsx"]) {
    const text = read(file);
    assert.doesNotMatch(text, /performance\.now\(\) - started < GLIDE_MS/, file);
    assert.match(text, /pillOff\(glide, (button|tab)\)/, `${file}: re-places only when the tab moved`);
    assert.doesNotMatch(text, /glide\.dataset\.placed = ""/, `${file}: the helper marks placement, not the caller`);
  }
});
