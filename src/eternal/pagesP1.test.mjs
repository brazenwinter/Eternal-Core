// Core 3.0.0 (2.5.0 tour P1, "the pages you left blank"): checks on source text for the small fixes that have no pure rule of
// their own. Run with: node --test src/eternal/pagesP1.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("no message sends him to Settings › Gaming Mode, which Core doesn't have", () => {
  for (const file of ["./game/DlcPage.tsx", "./system/health.ts", "./devices/steamInstall.ts"]) {
    assert.ok(!/"[^"]*Settings › Gaming Mode[^"]*"/.test(read(file)), file);
  }
  assert.match(read("./game/DlcPage.tsx"), /Settings › Library › Steam/);
  assert.match(read("./system/health.ts"), /Settings › System/);
});

test("Settings' first group isn't called Core (it holds the category called Core)", () => {
  assert.ok(!/\["Core", \[/.test(read("./settingsPolishRules.ts")));
});

test("Leaderboard, Hall of Fame and Past picks answer X with Options", () => {
  const club = read("./club/ClubTab.tsx");
  for (const panel of ["function Leaderboard", "function HallOfFame", "function PastPicks"]) {
    const body = club.slice(club.indexOf(panel), club.indexOf("\nfunction ", club.indexOf(panel) + 10));
    assert.match(body, /useMeanings\("screen", \{ options:/, panel);
    assert.match(body, /<OptionsSheet /, panel);
  }
});

test("Discord's L1/R1 stop at the ends in Core's look, and its focus is the accent", () => {
  assert.match(read("../views/DiscordTab.tsx"), /coreMarksOn\(\) && \(next < 0 \|\| next >= SECTIONS\.length\)\) return "edge"/);
  const css = read("./chat/chat.css");
  assert.ok(!/box-shadow: var\(--core-ring\)/.test(css), "no fixed crimson ring");
  assert.match(css, /--dc-focus-ring: var\(--ui-focus-ring/);
});

test("Emulation's lifted tab and source results use the accent, and an empty Installed tab says how to add games", () => {
  const css = read("./emulation/emulation.css");
  assert.ok(!/0 0 0 3px #E0314A, 0 10px/.test(css));
  assert.ok(!/box-shadow: var\(--core-ring\)/.test(css));
  assert.match(read("./library.ts"), /"emulation:installed"\) return "No games on this PC yet\./);
});

test("the Control Center's four: no hole, room for the glow, no grey first row, the Jarvis widget refocuses", () => {
  assert.match(read("./controlCenter/slotPanels.tsx"), /span=\{spans\[index\]\}/);
  assert.match(read("./controlCenter/widgets25.css"), /core-np-left \{[^}]*padding: 1\.5rem; margin: -1\.5rem/);
  assert.ok(!/is-current/.test(read("./controlCenter/player.tsx").split("core-up25")[1] ?? ""));
  assert.match(read("./controlCenter/jarvis.tsx"), /\[page, homeTiles\]\)/);
});
