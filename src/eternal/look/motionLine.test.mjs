// Core 3.0.0 (M4): the [motion] probe's numbers (motionLine.ts) and the motion work's guards in the source (M3).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { cleanPage, measureMove, MIN_FRAMES, moveLine, refreshRate } from "./motionLine.ts";
import { tabDirection } from "./motion.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
/** Frame times every `gap` ms from `start`, `count` of them. */
const steady = (start, gap, count) => Array.from({ length: count }, (_, i) => start + i * gap);

test("a smooth move at 120 Hz reads as 120 fps with no long gap", () => {
  const frames = steady(1012, 1000 / 120, 40);
  const sample = measureMove("sheet", "library", 1000, 974, frames);
  assert.ok(sample);
  assert.equal(sample.kind, "sheet");
  assert.equal(sample.page, "library");
  assert.equal(sample.pressMs, 38, "from the press to the first frame");
  assert.equal(sample.firstMs, 12, "from the ask to the first frame");
  assert.equal(sample.frames, 40);
  assert.equal(sample.fps, 120);
  assert.equal(sample.hz, 120);
  assert.equal(sample.worstMs, 8);
  assert.equal(sample.over17, 0);
  assert.equal(sample.over25, 0);
});

test("a stall shows as the longest gap and is counted past 17 and 25 ms", () => {
  const frames = [...steady(0, 8.33, 10), 75 + 158, ...steady(75 + 158 + 8.33, 8.33, 10)];
  const sample = measureMove("controlCenter", "home", 0, null, frames);
  assert.ok(sample);
  assert.equal(sample.pressMs, null, "no press started it");
  assert.ok(sample.worstMs >= 158, `worst ${sample.worstMs}`);
  assert.equal(sample.over17, 1);
  assert.equal(sample.over25, 1);
  assert.ok(sample.fps < 110, `fps ${sample.fps}`);
  assert.equal(sample.hz, 120, "the steady frames still read the screen's rate");
});

test("nothing is logged when nothing moved: too few frames, or no time passed", () => {
  assert.equal(measureMove("tab", "forge", 0, null, steady(5, 8, MIN_FRAMES - 1)), null);
  assert.equal(measureMove("tab", "forge", 0, null, [5, 5, 5]), null);
});

test("a press after the first frame (a later input) gives no press time", () => {
  const sample = measureMove("orbit", "home", 0, 50, steady(10, 8.33, 10), "move");
  assert.equal(sample?.pressMs, null);
  assert.equal(sample?.what, "move");
});

test("the refresh rate snaps to the usual rates from the steady gaps", () => {
  assert.equal(refreshRate(steady(0, 16.67, 30).slice(1).map(() => 16.67)), 60);
  assert.equal(refreshRate([8.3, 8.4, 8.3, 40, 8.3]), 120);
  assert.equal(refreshRate([6.94, 6.95, 6.94]), 144);
  assert.equal(refreshRate([]), 0);
});

test("the line has every field, in order, and page names are safe", () => {
  const sample = measureMove("sheet", "My Page/1", 1000, 974, steady(1012, 8.33, 40));
  assert.ok(sample);
  sample.longMs = 61.4;
  sample.blame = "Window.requestAnimationFrame?x=1";
  assert.equal(moveLine(sample),
    "[motion] kind=sheet page=My-Page-1 press_ms=38 first_ms=12 frames=40 dur_ms=325 fps=120 hz=120 worst_ms=8 over_17ms=0 over_25ms=0 long_ms=61 blame=Window.requestAnimationFrame-x-1");
  assert.equal(cleanPage("   "), "unknown");
  assert.equal(cleanPage("library"), "library");
  const noPress = measureMove("page", "home", 0, null, steady(20, 8.33, 10));
  assert.match(moveLine(noPress), / press_ms=- first_ms=20 /);
});

test("a tab step reads next or prev, wrapping at the ends", () => {
  assert.equal(tabDirection(0, 1, 4), "next");
  assert.equal(tabDirection(2, 1, 4), "prev");
  assert.equal(tabDirection(3, 0, 4), "next");
  assert.equal(tabDirection(0, 3, 4), "prev");
});

test("M3: one options sheet, one slide", () => {
  const adapter = read("../controls/OptionsSheet.tsx");
  assert.match(adapter, /from "\.\.\/ui\/OptionsSheet"/, "the controls sheet is an adapter over the one sheet");
  assert.doesNotMatch(adapter, /motion\/react|createPortal|useInput\(/, "and draws or reads nothing of its own");
  const sheet = read("../ui/OptionsSheet.tsx");
  assert.match(sheet, /export function sheetSlide\(reduced: boolean\)/);
  assert.match(sheet, /\{\.\.\.sheetSlide\(reduced\)\}/);
  assert.match(sheet, /SEC\.move, ease: CURVE\.out/);
  assert.match(sheet, /SEC\.base, ease: CURVE\.in/);
  assert.match(sheet, /traceMove\("sheet"/);
});

test("M3: in-page tabs slide instead of cutting, Core Control by CSS alone", () => {
  const css = read("./motion.css");
  assert.match(css, /\[data-core-tab-dir="next"\] \[data-core-tab-swap\] > \* \{ animation-name: core-tab-in-right; \}/);
  assert.match(css, /\.core-ctl-page > :is\(\.core-ctl-tester, \.core-ctl-top, \.core-ctl-empty\)/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{\n  :root \{ --core-travel: 0; \}/, "Reduce Motion drops the travel");
  for (const page of ["../jarvis/JarvisTab.tsx", "../forge/ForgePage.tsx"]) {
    const text = read(page);
    assert.match(text, /data-core-tab-dir=\{tabDir\}/, page);
    assert.match(text, /data-core-tab-swap=""/, page);
  }
});

test("M3: Warp's close floor is what the close needs, not 1.5 s", () => {
  const warp = read("../motion/warp.tsx");
  const floor = Number(warp.match(/const MIN_MS = (\d+);/)?.[1]);
  assert.ok(floor > 0 && floor <= 600, `MIN_MS ${floor}`);
  assert.match(read("../motion/motion.css"), /core-warp-logo var\(--core-dur-3\) var\(--core-ease-out\) \.15s/, "the logo lands inside the floor");
});

test("M4: the old measurements measure what they say", () => {
  const app = read("../../App.tsx");
  assert.match(app, /startupMark\(`tab-prepared \$\{id\}`, started, "ok"\);\n\s+timer = window\.setTimeout\(step, WARM_GAP_MS\);/,
    "tab-prepared is marked before the quiet gap, not after it");
  const details = read("../../views/Details.tsx");
  assert.doesNotMatch(details, /frames_in_500ms=\$\{/);
  assert.match(details, /draw_fps=/);
  assert.match(details, /if \(!list \|\| !list\.isConnected\) return;/, "a closed page isn't reported");
});

test("M3: no Core stylesheet animates a layout property (transform and opacity only)", async () => {
  const { readdirSync, statSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = fileURLToPath(new URL("..", import.meta.url));
  const walk = (dir, out = []) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path, out); else if (name.endsWith(".css")) out.push(path);
    }
    return out;
  };
  const LAYOUT = /\btransition(?:-property)?\s*:[^;{}]*\b(?:width|height|left|right|top|bottom|inset|margin(?:-[a-z]+)?|padding(?:-[a-z]+)?|grid-template-(?:columns|rows)|(?:max|min)-(?:width|height))\b/;
  const found = [];
  for (const path of walk(root)) {
    const css = readFileSync(path, "utf8").replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");
    css.split("\n").forEach((line, n) => { if (LAYOUT.test(line)) found.push(`${path.slice(root.length)}:${n + 1}`); });
  }
  assert.deepEqual(found, [], "a transition on a layout property re-lays out the page every frame: move it with transform (motion.css)");
});

// 3.2.0 (tour P6): a long frame says what it was made of, so a stall can be told apart (script, rendering, forced layout).
import { longFrameParts } from "./motionLine.ts";

test("a long frame splits into its longest script, its rendering and any forced layout, with where the script is", () => {
  const parts = longFrameParts({
    startTime: 1000, duration: 230, renderStart: 1180, styleAndLayoutStart: 1185,
    scripts: [
      { duration: 20, invoker: "MessagePort.onmessage" },
      { duration: 150, invoker: "FrameRequestCallback", sourceFunctionName: "D", sourceURL: "http://tauri.localhost/assets/index-abc.js?x=1", sourceCharPosition: 123456.4, forcedStyleAndLayoutDuration: 40 },
    ],
  });
  assert.equal(parts.longMs, 230);
  assert.equal(parts.scriptMs, 150);
  assert.equal(parts.renderMs, 50);
  assert.equal(parts.forcedMs, 40);
  assert.equal(parts.src, "index-abc.js:123456", "a minified one-letter name gives the file and character instead");
  assert.equal(parts.blame, "D");
  const line = moveLine({ ...measureMove("controlCenter", "home", 0, 0, [5, 15, 240, 250]), ...parts });
  assert.match(line, / long_ms=230 blame=D script_ms=150 render_ms=50 forced_ms=40 src=index-abc.js:123456$/);
});

test("a long frame with no script time is rendering alone", () => {
  const parts = longFrameParts({ startTime: 0, duration: 180, renderStart: 2, scripts: [] });
  assert.equal(parts.scriptMs, undefined);
  assert.equal(parts.renderMs, 178);
  assert.equal(parts.src, undefined);
  const line = moveLine({ ...measureMove("page", "emulation", 0, 0, [0, 180, 190]), ...parts });
  assert.match(line, / long_ms=180 render_ms=178$/);
});
