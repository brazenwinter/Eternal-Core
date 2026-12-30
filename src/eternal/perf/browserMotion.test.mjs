// Run with: node --test src/eternal/perf/browserMotion.test.mjs
// Core 3.4.0 (boards Tour31Shop, M34Browser, M34Motion, M34Motion3): Core's browser parts and the perf slice's motion.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the shop page script draws only Core's own layer, needs real presses and carries the window's token", () => {
  const js = read("../../../src-tauri/src/eternal/shop_window.js");
  assert.match(js, /attachShadow\(\{ mode: "closed" \}\)/);
  assert.match(js, /if \(!event\.isTrusted\) return;/);
  assert.match(js, /core-shop:\$\{token\}:/);
  assert.match(js, /Open it in Edge/);
  assert.match(js, /Stay here/);
  assert.doesNotMatch(js, /\.value\s*=|\.click\(\)|form\.submit|fetch\(/, "never fills, presses or sends anything on the page");
  const rust = read("../../../src-tauri/src/eternal/shop_window.rs");
  assert.match(rust, /PENDING/);
  assert.doesNotMatch(rust, /refuses_embedded\(next\) \{[^}]*open_site_window/, "a refused sign-in asks first");
});

test("Core's top line has the drawing's four steps and no script of its own beyond the file", () => {
  const html = read("../../../public/shop-bar.html");
  // Core 4.0.0 (drawing 69): 1 The game, 2 Basket, 3 Pay, 4 Your key, and Go to Buy.
  for (const step of ["The game", "Basket", "Pay", "Your key", "Go to Buy"]) assert.ok(html.includes(step), step);
  assert.doesNotMatch(html, /<script>/, "no inline script (Core's CSP)");
});

test("motion: the 4K steps tick 420 ms apart, the keyboard over a game rises and leaves, the page grows from the press", () => {
  assert.match(read("./motion34.tsx"), /TICK_STEP_MS = 420/);
  assert.match(read("./motion34.css"), /cubic-bezier\(\.3, 1\.45, \.5, 1\)/);
  const keyboard = read("../../components/ExternalKeyboard.tsx");
  assert.match(keyboard, /y: "22vh", scale: \.96/);
  assert.match(keyboard, /ease: \[\.16, 1, \.3, 1\]/);
  assert.match(read("../storefront/data.ts"), /growFromPress\(\);/);
});
