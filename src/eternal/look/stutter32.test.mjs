// Core 3.2.0 (3.1.0 tour P6, from the Motion check): the Control Center opened at 42 to 78 fps with stalls up to 320 ms,
// and the Emulation page took 237 ms to show. Guards for what was cut (the PC's [motion] lines prove the rest).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the Control Center's rise runs on the compositor and leaves no transform behind", () => {
  const menu = read("../../components/QuickMenu.tsx");
  assert.doesNotMatch(menu, /className="cc-rise" initial=\{\{ y:/, "no longer motion's JavaScript y");
  assert.match(menu, /<div className=\{`cc-rise\$\{reducedMotion \? "" : centerPresent \? " core-cc-rising" : " core-cc-sinking"\}`\}/);
  const css = read("../../control-center.css");
  assert.match(css, /@keyframes core-cc-rise-in \{ from \{ transform: translate3d\(0, 6vh, 0\); \} \}/);
  assert.match(css, /\.cc-rise\.core-cc-rising \{ animation: core-cc-rise-in \.36s cubic-bezier\(\.2, \.8, \.25, 1\) backwards; \}/,
    "fill backwards: nothing stays transformed once it has landed");
});

test("the page behind is covered only once the rise has landed, and stays up to date while covered", () => {
  const menu = read("../../components/QuickMenu.tsx");
  assert.match(menu, /event\.animationName === "core-cc-rise-in" && centerPresent\) \{\n\s+container\.current\?\.setAttribute\("data-covers-background", ""\);/);
  const css = read("../../control-center.css");
  assert.match(css, /> \.aster-scene:not\(\[data-dashboard-preview\]\) > :is\(\.bg, \.view\) \{ visibility: hidden; \}/);
  assert.doesNotMatch(css, /:is\(\.bg, \.view\) \{ content-visibility: hidden; \}/, "a closing panel no longer redoes the whole page in one frame");
});

test("device readings don't redraw the panel in the middle of its opening", () => {
  const menu = read("../../components/QuickMenu.tsx");
  assert.match(menu, /const CC_SETTLE_MS = 420;/);
  assert.match(menu, /useDeviceControls\(headerVisible, showAudio, hostDocument, CC_SETTLE_MS\)/);
  assert.match(menu, /useState<Power \| null>\(lastPower\)/, "the power reading starts from the last one");
  assert.match(menu, /\}, CC_SETTLE_MS\);\n  \}, \[headerVisible, hostDocument\]\);/);
  const device = read("../../useDeviceControls.ts");
  assert.match(device, /let lastAudio: AudioEndpoints \| null = null;/);
  assert.match(device, /useState<AudioEndpoints \| null>\(lastAudio\)/);
  assert.match(device, /const first = firstAfterMs > 0 \? window\.setTimeout\(refresh, firstAfterMs\) : \(refresh\(\), 0\);/);
  assert.match(device, /window\.clearTimeout\(first\);/);
});

test("the Emulation page: an unchanged RomM list is not published again, and tiles are matched without a pass per tile", () => {
  const romm = read("../romm/rommLibrary.ts");
  assert.match(romm, /if \(publishedKey\(list\) !== lastPublished \|\| !useRommLibrary\.getState\(\)\.tiles\.length\) publish\(list\);/);
  assert.match(romm, /function publish\(games: ServerGame\[\]\) \{\n  lastPublished = publishedKey\(games\);/);
  // 3.4.0 (N0505): still one search per console's block of launch lines, never a pass per game.
  assert.match(romm, /const launches = new Map<string, string>\(\);/);
  assert.match(romm, /\["\\\\\\\\", "\/", "\\""\]\.some\(\(before\) => text\.includes\(before \+ wanted\)\)/);
  assert.match(romm, /const own = byId\.get\(tile\.id\);/);
  assert.doesNotMatch(romm, /launches\.some\(/);
  assert.doesNotMatch(romm, /games\.find\(\(game\) => PREFIX \+ game\.id === tile\.id\)/);
});

test("joining the launch lines finds exactly what a search line by line finds", () => {
  const lines = [JSON.stringify(["c:\\roms\\snes\\mario world (usa).sfc", ""]).toLowerCase(), JSON.stringify(["", "d:/psx/ff7 disc 1.chd"]).toLowerCase()];
  const joined = lines.join("\n");
  const needle = (name) => JSON.stringify(name.toLowerCase()).slice(1, -1);
  for (const name of ["Mario World (USA).sfc", "ff7 disc 1.chd", "zelda.sfc", "sfc\",\"d:"]) {
    assert.equal(joined.includes(needle(name)), lines.some((line) => line.includes(needle(name))), name);
  }
});
