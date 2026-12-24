// Core 3.1.0, the pages slice of the 3.0.0 tour review (G1, J1, E1, V2, R1, R2, S1). Text checks on the sources and the pure
// rules. Run with: node --test src/eternal/pages31.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { enhancementsLine, enhancementsState } from "./forge/enhancementsRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("G1: Core's game Options sheet starts on its first row, not on Properties", () => {
  const menu = read("../components/GameQuickMenu.tsx");
  assert.match(menu, /useState\(\(\) => coreItems\.sheet \? "" : "properties"\)/);
  // An unknown focus id falls back to the first row.
  assert.match(menu, /const index = Math\.max\(0, rows\.findIndex\(\(item\) => item\.id === focused\)\);/);
});

test("J1: the hub sits on stars (Play keeps its art under a scrim), one Jarvis mark, Hold Select as the pad's own button", () => {
  const hub = read("./jarvis/JarvisTab.tsx");
  assert.match(hub, /\{!marks && <JarvisCore className="core-hub-mark"/, "the header's mark only in Aster mode");
  assert.match(hub, /<Glyph b="view"/);
  assert.doesNotMatch(hub, /t\("Hold Y"\)/);
  assert.doesNotMatch(hub, /Hold Y /);
  assert.match(hub, /classList\.toggle\("core-hub-stars", bare\)/);
  assert.match(hub, /const bare = active && section !== "play";/);
  const css = read("./jarvis/hub.css");
  assert.match(css, /:root\.core-hub-stars:not\(\.core-aster-mode\) \.bg\.bg-home :is\(\.bg-layer > \*, \.bg-trailer-layer, \.bg-shade, \.bg-grain\) \{ opacity: 0; \}/);
  assert.match(css, /\.core-hub\[data-section="play"\]::before/);
  const added = css.slice(css.indexOf("/* 3.1.0 (3.0.0 tour J1"));
  assert.ok(!added.includes(":has("), "no :has()");
});

test("E1: on box art the install mark is a small chip on the art's edge", () => {
  const mark = read("./game/installMark.tsx");
  assert.match(mark, /export const markOnEdge = \(game: Pick<Game, "emulationPlatform">\) => !!game\.emulationPlatform;/);
  assert.match(mark, /ringSize=\{edge \? \.9375 : undefined\}/);
  const css = read("./game/install.css");
  assert.match(css, /\.core-install-mark\.is-edge \{\n  left: 0; bottom: 0; height: 1\.5rem;[^}]*border-radius: 0 \.625rem 0 0;/);
});

test("V2: the searching orb while Ways to watch loads is about 8rem in Core's look", () => {
  assert.match(read("../views/StreamingTab.tsx"), /<AsterSearching key="sources"[^>]*size=\{core \? "8rem" : undefined\}/);
});

test("R1: no search box beside GameBanana; a search is one quiet line, cleared from X's sheet", () => {
  const page = read("./forge/ForgePage.tsx");
  assert.doesNotMatch(page, /core-forge-pill is-search/);
  assert.match(page, /\{query && <p className="core-forge-searchline">/);
  assert.match(page, /id: "clear-search", label: t\("Clear search"\)/);
});

test("R2: the emulator row opens only with something in it, says why otherwise, and logs it", () => {
  assert.equal(enhancementsState(undefined), "checking");
  assert.equal(enhancementsState({ improvements: { gecko: [], addGecko: false, patches: [] }, texture: { state: "unsupported" } }), "unsupported");
  assert.equal(enhancementsState({ improvements: { gecko: [], addGecko: false, patches: [] }, texture: { state: "none" } }), "none");
  assert.equal(enhancementsState({ improvements: { gecko: [], addGecko: false, patches: [{}] }, texture: { state: "unsupported" } }), "some");
  assert.equal(enhancementsState({ improvements: null, texture: { state: "installed" } }), "some");
  assert.equal(enhancementsState({ improvements: null, texture: null, error: "Game not found" }), "error");
  assert.match(enhancementsLine("Sly 2", { improvements: { gecko: [], addGecko: false, patches: [] }, texture: { state: "unsupported" } }),
    /^enhancements for Sly 2: unsupported, 0 codes, 0 patches, textures unsupported; its emulator isn't one set up from here/);
  const page = read("./forge/ForgePage.tsx");
  assert.match(page, /\[core:forge\] \$\{enhancementsLine\(game\.name, answer\)\}/);
  assert.match(page, /if \(focusedRow\?\.kind === "emulator"\) return emuOpens \? setPopup\("emulator"\) : "silent" as const;/);
  // The panel no longer hides its errors or opens blank.
  const panel = read("../components/EmulationEnhancements.tsx");
  assert.doesNotMatch(panel, /\.then\(\(result\) => \{ if \(live\) setImprovements\(result\); \}, \(\) => \{\}\)/);
  assert.match(panel, /setImprovementsIssue\(errorText\(error\)/);
  assert.match(panel, /t\("Nothing to add for this game"\)/);
});

test("S1: search is solid black, the keyboard docks on the left under the field, results live on the right", () => {
  const search = read("./search/CoreSearch.tsx");
  assert.match(search, /<InlineKeyboard search className="core-s-dock"/);
  assert.match(search, /className="core-s-live"/);
  const css = read("./search/core-search.css");
  assert.match(css, /:root:not\(\.core-aster-mode\) \.core-search \{ background: #000; \}/);
  assert.match(css, /\.aster-inline-keyboard\.core-s-dock \{\n  inset: 18rem auto auto var\(--pad-x, 6\.5rem\); width: 44\.5rem; padding: 0;/);
  assert.match(css, /\.aster-inline-keyboard\.core-s-dock::before \{ content: none; \}/);
  assert.match(css, /\.core-search\.is-typing \.core-s-results \{ left: 56rem; top: 18rem;/);
  assert.match(css, /\.core-s-chip\.core-pill\.is-active::after \{ content: none; \}/);
  const keyboard = read("../components/inline-keyboard.css");
  assert.match(keyboard, /:root:not\(\.core-aster-mode\) \.aster-inline-keyboard \{ padding-bottom: var\(--core-page-gap, 2\.25rem\); \}/);
  assert.match(read("../components/InlineKeyboard.tsx"), /className=\{className \? `aster-inline-keyboard \$\{className\}` : "aster-inline-keyboard"\}/);
});
