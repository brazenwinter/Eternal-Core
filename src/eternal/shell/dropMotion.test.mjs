// Core 3.1.0 (3.0.0 tour M4, M5, and the R3 log line): the Activities drop opens with life again, it's in the [motion]
// probe, and closing it with R3 is logged as a close.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { measureMove, moveLine } from "../look/motionLine.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const css = read("./core-activities.css");
const rule = (selector) => {
  const at = css.indexOf(`${selector} {\n`);
  assert.ok(at >= 0, selector);
  return css.slice(at, css.indexOf("}", at));
};

test("M4: the box clips nothing; its fill and its edge are layers of their own", () => {
  const box = rule(".core-activity-drop");
  assert.match(box, /background: none; box-shadow: none; overflow: visible;/);
  assert.doesNotMatch(css, /\.core-activity-drop\.is-(opening|closing) \{ animation: core-drop-(unroll|rollup)/, "no clip on the whole box");
  assert.doesNotMatch(css.slice(css.indexOf("@keyframes core-drop-unroll")), /clip-path/, "a soft edge, not a hard clip");
  assert.match(css, /\.core-activity-drop::before \{ background: var\(--core-drop-bg\);/);
  assert.match(css, /\.core-activity-drop::after \{ box-shadow: var\(--core-drop-edge\); \}/);
  const frame = read("../look/frame.css");
  assert.match(frame, /\.core-activity-drop \{ --core-drop-bg: rgb\(0 0 0 \/ \.9\); --core-drop-edge: [^}]*var\(--core-frame-outline\); \}/);
  assert.doesNotMatch(frame, /\.core-activity-drop \{ background:/);
});

test("M4: the fill and the list unroll with a soft edge; the edge fades in whole after 60%; rows arrive 30 ms apart", () => {
  assert.match(css, /@property --core-unroll \{ syntax: "<length-percentage>"; inherits: false; initial-value: 200%; \}/);
  assert.match(css, /mask-image: linear-gradient\(to bottom, #000 calc\(var\(--core-unroll\) - 1\.5rem\), transparent var\(--core-unroll\)\);/);
  assert.match(css, /\.core-activity-drop\.is-opening::before,\n\.core-activity-drop\.is-opening > \.core-drop-body \{ animation: core-drop-unroll var\(--core-dur-3\) var\(--core-ease-out\) backwards; \}/);
  assert.match(css, /\.core-activity-drop\.is-opening::after \{ animation: core-fade-in var\(--core-dur-2\) var\(--core-ease-out\) calc\(var\(--core-dur-3\) \* \.6\) backwards; \}/);
  assert.match(css, /animation: core-rise-in var\(--core-dur-3\) var\(--core-ease-out\) 100ms backwards;/);
  for (let n = 2; n <= 5; n++) assert.match(css, new RegExp(`:nth-child\\(${n}\\) \\{ animation-delay: calc\\(100ms \\+ var\\(--core-stagger\\)${n > 2 ? ` \\* ${n - 1}` : ""}\\); \\}`));
  assert.match(css, /:nth-child\(n\+6\) \{ animation-delay: calc\(100ms \+ var\(--core-stagger\) \* 5\); \}/, "150 ms at most");
  assert.match(css, /\.core-activity-drop\.is-opening \.core-activity-row::after \{ animation: core-fade-in [^}]*calc\(var\(--core-dur-3\) \* \.6 \+ 100ms\) backwards; \}/,
    "row outlines come in late");
  assert.match(css, /prefers-reduced-motion: reduce\) \{\n  \.core-activity-drop:is\(\.is-opening, \.is-closing\) \*/, "Reduce Motion: it appears and goes");
});

test("M4: closing fades rows and edge first, then rolls up to the clock; the box's own fade ends it", () => {
  assert.match(css, /\.core-activity-drop\.is-closing::before \{ animation: core-drop-rollup calc\(var\(--core-dur-3\) \* \.75\) var\(--core-ease-in\) var\(--core-dur-1\) both; \}/);
  assert.match(css, /animation: core-drop-close calc\(var\(--core-dur-1\) \+ var\(--core-dur-3\) \* \.75\) linear forwards;/);
  const drop = read("./CoreActivities.tsx");
  assert.match(drop, /event\.animationName === "core-drop-close"/, "a layer's or a row's animation doesn't end the close");
  assert.match(drop, /const CLOCK_BACK_MS = 280;/);
  assert.match(drop, /entering \? " is-opening" : ""/, ".is-opening only while the entrance runs");
  assert.doesNotMatch(drop, /<motion\.div className="core-drop-body"/, "the rows stagger instead of the body moving as one");
});

test("M5: the drop is in the [motion] probe, opening and closing", () => {
  const drop = read("./CoreActivities.tsx");
  assert.match(drop, /traceMove\("drop", \{ el: panel\.current, what: closing \? "close" : "open" \}\)/);
  const trace = read("../look/motionTrace.ts");
  assert.match(trace, /drop: 620 \}/);
  const sample = measureMove("drop", "home", 0, 0, Array.from({ length: 60 }, (_, i) => 10 + i * 8.33), "open");
  assert.match(moveLine(sample), /^\[motion\] kind=drop page=home what=open press_ms=10 /);
});

test("R3 with the drop open logs a close (3.0.0 logged it as another open, lifted over the drop itself)", () => {
  const shell = read("../controls/shellButtons.ts");
  const close = shell.indexOf('if (action === "r3" && !held && activitiesDropOpen())');
  assert.ok(close > 0);
  assert.ok(close < shell.indexOf("coreLiftNext(base)"), "it closes before anything is lifted");
  assert.match(shell.slice(close, close + 200), /log\(`R3 → Activities closed\$\{done \? "" : ": not now"\}`\);\n    return;/);
  assert.match(shell, /document\.querySelector\("\.core-activity-drop:not\(\.is-closing\)"\)/);
});
