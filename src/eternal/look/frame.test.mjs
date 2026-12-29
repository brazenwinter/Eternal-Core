// Core 3.0.0 page frame (M2, L1, L2, Club P1). Run with: node --test src/eternal/look/frame.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const css = read("./frame.css");
const ts = read("./frame.ts");
const index = read("../index.ts");

/** The rules of a stylesheet as [selector, body], @media blocks opened up. */
function rules(source) {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [];
  let depth = 0, start = 0, selector = "";
  const stack = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "{") {
      const head = text.slice(start, i).trim();
      if (head.startsWith("@")) stack.push(depth);
      else selector = head;
      depth++; start = i + 1;
    } else if (ch === "}") {
      depth--;
      if (stack.length && stack[stack.length - 1] === depth) stack.pop();
      else out.push([selector, text.slice(start, i).trim()]);
      start = i + 1;
    }
  }
  return out;
}
const all = rules(css);
/** Top-level comma split (commas inside :is()/:not() kept). */
function selectors(list) {
  const out = []; let depth = 0, from = 0;
  for (let i = 0; i < list.length; i++) {
    if (list[i] === "(") depth++;
    else if (list[i] === ")") depth--;
    else if (list[i] === "," && depth === 0) { out.push(list.slice(from, i).trim()); from = i + 1; }
  }
  out.push(list.slice(from).trim());
  return out;
}
const body = (needle) => all.filter(([sel]) => sel.includes(needle)).map(([, b]) => b).join("\n");

test("every rule is Core's look only, so Aster mode brings Aster's look back", () => {
  assert.ok(all.length > 40);
  for (const [list] of all) {
    for (const sel of selectors(list)) {
      if (/^(from|to|\d+%)$/.test(sel)) continue; // 3.4.0: the steps of @keyframes core-more-below
      assert.match(sel, /^:root(\.core-[a-z-]+)?:not\(\.core-aster-mode\)/, sel);
    }
  }
});

test("Aster's footer band and catalogue fade are taken back; setup keeps its footer room", () => {
  const root = all.find(([sel]) => sel === ":root:not(.core-aster-mode)")[1];
  assert.match(root, /--ui-hintbar-height:\s*2\.25rem/);
  assert.match(root, /--aster-catalog-fade-height:\s*4rem/);
  assert.match(root, /--core-page-gap:\s*2\.25rem/);
  assert.match(root, /--core-page-end:\s*1\.5rem/, '3.4.0 tour 15: the end rests 24 px up');
  assert.match(root, /--core-page-fade:\s*1\.5rem/, '3.4.0 tour 15: a short 24 px fade');
  assert.match(root, /--core-page-bottom:\s*max\(var\(--core-page-gap\), var\(--core-page-strip\)\)/);
  assert.match(root, /--core-page-strip:\s*0rem;/); // 3.2.0 (P1): the music player is in the top bar
  assert.match(body(".core-in-setup"), /--ui-hintbar-height:\s*5\.5rem/);
});

test("every page in the footer-band table ends at the frame", () => {
  const pages = {
    "tab pages (Discord, Music tabs and full player)": [".aster-tab-page", /bottom: var\(--core-page-bottom\)/],
    "Home without Continue watching": [".home", /--home-shelf-bottom: calc\(var\(--core-page-bottom\) \+ \.5rem\)/],
    "Library and Emulation": [".library-viewport", /var\(--core-page-fade\)/],
    "Library grid": [".grid-scroll", /var\(--core-page-fade\)/],
    "Settings page": [".settings.aster-settings", /padding-bottom: 0/],
    "Settings list": [".aster-settings-panel > .setup-scroll-viewport", /var\(--core-page-fade\)/],
    "Club": [".core-club-body", /bottom: var\(--core-page-bottom\)/],
    "Store": [".core-store-body", /bottom: 0/],
    "Store side panel": [".core-store-panel", /bottom: var\(--core-page-bottom\)/],
    "Forge": [".core-forge-body", /bottom: var\(--core-page-bottom\)/],
    "Media": [".core-media-body", /bottom: 5\.25rem/],
    "Media viewer bar": [".core-media-viewer-bar", /bottom: calc\(var\(--core-page-bottom\) \+ 2\.25rem\)/],
    "Activities, Quick Resume, Achievements pages": [".core-qr-main", /bottom: var\(--core-page-bottom\)/],
    "Core Control band": [".core-ctl-band", /bottom: var\(--core-page-bottom\)/],
    "Core Control panel": [".core-ctl-panel", /bottom: var\(--core-page-bottom\)/],
    "Customization": [".game-workspace", /padding-bottom: var\(--core-page-bottom\)/],
  };
  for (const [page, [needle, pattern]] of Object.entries(pages)) assert.match(body(needle), pattern, page);
  for (const page of [".core-ap-main", ".core-ach-main"]) assert.ok(all.some(([sel]) => sel.includes(page)), page);
  // Stremio's downloads and empty pages follow the tokens (max(hintbar, fade) = 4rem, was 8rem).
  assert.match(read("../../views/cinema.css"), /max\(var\(--ui-hintbar-height\), var\(--aster-catalog-fade-height\)\)/);
});

test("Music's player bar keeps its 7rem, Stremio and embedded pages keep theirs, the full-screen player stays full", () => {
  // The exceptions sit in :where() (no weight), so page rules that place a tab page themselves (power settings, the
  // full-screen player) still win over the frame's bottom.
  const [sel] = all.find(([s]) => s.includes(".aster-tab-page:where("));
  assert.match(sel, /:where\(:not\(\.has-playerbar, \.is-embedded, \.cinema-page\)\)/);
  assert.match(body(".aster-streaming-player.is-expanded"), /bottom: 0/);
  assert.match(body(".power-settings-panel"), /bottom: auto/);
  assert.match(body(":not(.core-home-cw) .home"), /--home-shelf-bottom/);
});

test("scrolling lists run to the edge and fade only in the last 4rem, above the music strip while it shows", () => {
  const root = all.find(([sel]) => sel === ":root:not(.core-aster-mode)")[1];
  assert.match(root, /--core-page-mask: linear-gradient\(180deg, #000 calc\(100% - var\(--core-page-fade\) - var\(--core-page-strip\)\), transparent calc\(100% - var\(--core-page-strip\)\)\)/);
  for (const list of [".cm-scroll", ".core-club-past-grid", ".core-forge-list", ".core-forge-grid", ".core-qr-grid", ".core-cz-scroll", ".core-store-body"]) {
    const b = body(list);
    assert.match(b, /mask-image: var\(--core-page-mask\)/, list);
    assert.match(b, /scroll-padding-bottom/, list);
  }
});

test("3.4.0 tour 15: one rule, the fade shows only while there's more below, set on the list by a scroll-driven animation", () => {
  assert.match(css, /@property --core-more \{ syntax: "<number>"; inherits: false; initial-value: 0; \}/, "a list that doesn't scroll has no fade");
  assert.match(css, /@keyframes core-more-below \{ 0%, 97% \{ --core-more: 1; \} 100% \{ --core-more: 0; \} \}/);
  const start = css.indexOf("@keyframes core-more-below");
  const rule = css.slice(css.indexOf(":root:not(.core-aster-mode) :is(.core-page-scroll", start), css.indexOf("}", css.indexOf("animation-timeline", start)));
  for (const list of [".core-page-scroll", ".cm-scroll", ".core-club-past-grid", ".core-club-lb-table", ".core-store-body", ".core-forge-list",
    ".core-forge-grid", ".core-ap-list", ".core-qr-grid", ".core-cz-scroll", ".library-viewport", ".grid-scroll"]) assert.ok(rule.includes(list), list);
  assert.match(rule, /--core-page-mask: linear-gradient\(180deg, #000 calc\(100% - var\(--core-page-fade\) \* var\(--core-more\)\), transparent 100%\)/);
  assert.match(rule, /animation: core-more-below linear both; animation-timeline: scroll\(self block\);/);
  assert.match(body(".library-viewport"), /var\(--core-page-fade\) \* var\(--core-more\)/);
  assert.doesNotMatch(body(".core-store-body"), /2\.5rem/, "tour 28: no room under the Store's last shelf");
  // No button hints at the foot.
  assert.match(read("../footer/SlimHint.tsx"), /export function CoreSlimHint[^]*?return null;/);
});

test("no grey fill comes from the frame, and it adds no transition and no :has()", () => {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const grey of ["#131315", "#141416", "#1b1b1e", "#1d1e22", "#0e0e10", "#23282E", "rgb(35 40 46", "rgb(24 27 31", "rgb(19 19 21"]) {
    assert.ok(!plain.toLowerCase().includes(grey.toLowerCase()), grey);
  }
  assert.ok(!/(^|[;{\s])transition\s*:/.test(plain), "no transition");
  assert.ok(!plain.includes(":has("), "no :has()");
});

test("the groups listed in the review go black with the outline; focus keeps the ring", () => {
  const groups = [".core-cz-tile", ".core-top", ".core-sr", ".core-store-panel", ".core-club-card", ".core-club-vote-row", ".core-forge-card",
    ".core-ctl-band", ".core-ctl-padchip", ".cm-continue-card", ".cm-cards .cm-row", ".core-ach-tier", ".core-source-hit", ".core-forge-card-tile"];
  const rest = all.find(([sel]) => sel.includes(".core-cz-tile") && sel.endsWith(":not(.is-focused):not(:focus-visible)"));
  assert.ok(rest, "a rest rule");
  for (const group of groups) assert.ok(rest[0].includes(group), group);
  assert.match(rest[1], /background: transparent/);
  assert.match(rest[1], /box-shadow: var\(--core-frame-outline\)/);
  const focused = all.find(([sel]) => sel.includes(".core-cz-tile") && sel.endsWith(":is(.is-focused, :focus-visible)"));
  assert.ok(focused && !/box-shadow/.test(focused[1]), "focused keeps its own ring");
  // Cards that float stay cards: Control Center widgets and options sheets aren't touched.
  for (const card of [".cc-widget", ".core-sheet", ".core-options-sheet", ".core-ctl-picker"]) assert.ok(!css.includes(card), card);
  // The game page's cards are the game worker's (removed there), and so is the search field's inner text box (L5).
  assert.ok(!css.includes(".core-leftoff-card"));
  assert.ok(!/\.core-s-field input/.test(css));
  // Pages redrawn from a newer signed-off board keep their own bottom and look: Apps (Tour25Apps), the Jarvis hub (Tour25Jarvis).
  assert.ok(!css.includes(".core-apps-"), "Apps follows Tour25Apps");
  assert.ok(!css.includes(".core-hub"), "the Jarvis hub follows Tour25Jarvis");
});

test("what floats keeps a dark glass, in black", () => {
  // 3.1.0 (A2): the music strip is a line of text now, with no glass (strip.test.mjs).
  // 3.2.0 (3.1.0 tour P5, Tour31Activities): the Activities drop keeps its gunmetal glass (black on black hid it as it moved).
  for (const float of [".core-notice-card", ".core-volume-pill"]) {
    const b = all.filter(([sel]) => selectors(sel).some((s) => s.endsWith(float))).map(([, x]) => x).join("\n");
    // 3.1.0 (M4): the drop's fill is a layer of its own, so frame.css gives it as --core-drop-bg.
    assert.match(b, /(background|--core-drop-bg): (rgb\(0 0 0 \/ \.\d+\)|var\(--core-float-bg\))/, float);
    assert.match(b, /--core-frame-outline/, float);
  }
});

test("one way to show hints: the slim hint is text over the fade, with no box", () => {
  const b = all.filter(([sel]) => selectors(sel).some((s) => s.endsWith(".core-slim-hint"))).map(([, x]) => x).join("\n");
  assert.match(b, /background: transparent/);
  assert.match(b, /backdrop-filter: none/);
  assert.match(b, /right: var\(--pad-x, 6\.5rem\)/);
});

test("3.2.0 (P1): pages reserve nothing for music; the hand-made lifts for 3.1.0's line are gone", () => {
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ""), /--core-np-strip/, "no rule reads the old strip's room or top");
  assert.match(body(".core-store-focus"), /bottom: 1\.125rem/);
  assert.match(body(".core-media-info"), /bottom: 0/);
});

test("Club Past picks: one cover height per row, the ring on the picture", () => {
  assert.match(body(".core-club-past-grid .core-club-tile-cover"), /height: var\(--core-club-cover-h, 18\.75rem\)/);
  assert.match(body(".core-club-past-grid .core-club-tile-cover"), /align-items: flex-end/);
  const ring = all.find(([sel]) => sel.endsWith(".core-club-tile.is-focused .core-club-tile-art"));
  assert.match(ring[1], /var\(--core-frame-ring\)/);
  assert.match(all.find(([sel]) => sel === ":root:not(.core-aster-mode)")[1], /--core-frame-ring: var\(--ui-focus-ring\)/);
  assert.match(body(".core-club-tile.is-focused .core-club-tile-cover"), /box-shadow: none/);
});

test("the frame's stylesheet is kept last and mounted once from index.ts", () => {
  // Core 3.5.0: a bundled file of the app's own, linked; never a <style> filled at run time (the CSP refuses it).
  assert.match(ts, /import frameHref from "\.\/frame\.css\?url"/);
  assert.match(ts, /createElement\("link"\)/);
  assert.match(ts, /\.rel = "stylesheet"/);
  assert.ok(!/createElement\("style"\)|textContent|\?inline/.test(ts), "no inline style for the frame");
  assert.match(ts, /MutationObserver/);
  assert.match(ts, /appendChild\(own\)/);
  assert.match(ts, /core-in-setup/);
  assert.match(index, /import \{ mountFrame \} from "\.\/look\/frame";\nmountFrame\(\);/);
  assert.ok(!/import "\.\/look\/frame\.css"/.test(index), "not a plain import (it would land before lazily loaded pages)");
});

test("no page builds a <style> at run time: Tauri's nonce in style-src refuses it (Core 3.5.0, tour item 1)", async () => {
  const { readdirSync, statSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  // A file path on every system (a URL's pathname reads /D:/... on Windows).
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const found = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { if (name !== "node_modules") walk(path); continue; }
      if (!/\.(ts|tsx)$/.test(name)) continue;
      if (/createElement\(\s*["']style["']\s*\)/.test(readFileSync(path, "utf8"))) found.push(path.slice(root.length));
    }
  };
  walk(root);
  assert.deepEqual(found, []);
});
