// Run with: node --experimental-strip-types --test src/eternal/pads/iconMap.test.mjs
// Core 3.1.0: his small controller icons (signed off 23 Dec, "Lock them in"), and every small controller in Core using them.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { PAD_ICONS, PAD_ICON_CHIP_PX, PAD_ICON_MIN_PX, PAD_ICON_NOTICE_PX, padIconName, svgDataUrl, tintedSvg } from "./iconMap.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const kinds = JSON.parse(read("./kinds.json")).kinds;

test("each of his thirteen icons is in the repo, one 44 x 34 box in currentColor, with nothing else in it", () => {
  const files = readdirSync(new URL("./icons/", import.meta.url)).filter((name) => name.endsWith(".svg")).map((name) => name.slice(0, -4)).sort();
  assert.deepEqual(files, [...PAD_ICONS].sort());
  for (const name of PAD_ICONS) {
    const svg = read(`./icons/${name}.svg`);
    assert.match(svg, /^<svg [^>]*viewBox="0 0 44 34"/, name);
    assert.match(svg, /fill-opacity="0\.14" stroke="currentColor" stroke-width="2"/, `${name}: body 14%, line 2`);
    assert.doesNotMatch(svg, /#[0-9a-f]{3,6}\b|<image|<script|href=|<metadata/i, `${name}: colour from currentColor only, no pictures or extras`);
  }
});

test("every pad kind maps to its own icon; a Wii Remote with a Nunchuk to wiinun; anything else to pad", () => {
  const expected = { dualsense: "dualsense", xbox: "xbox", steam: "steam", steam2026: "steam", pro3: "pro3", arcade: "arcade", n64: "n64",
    gamecube: "gamecube", wiimote: "wii", "steam-virtual": "pad", guitar: "guitar", generic: "pad" };
  assert.deepEqual(Object.keys(kinds).sort(), Object.keys(expected).sort(), "a new kind in kinds.json needs its icon here");
  for (const [kind, icon] of Object.entries(expected)) assert.equal(padIconName(kind), icon, kind);
  assert.equal(padIconName("wiimote", { nunchuk: true }), "wiinun");
  assert.equal(padIconName("xbox", { nunchuk: true }), "xbox");
  assert.equal(padIconName("thor"), "thor");
  assert.equal(padIconName("portal"), "portal");
  assert.equal(padIconName(undefined), "pad");
  assert.equal(padIconName("something new"), "pad");
});

test("the README's sizes: 28 px in a chip, 37 px in a notice, never under 20 px", () => {
  assert.equal(PAD_ICON_CHIP_PX, 28);
  assert.equal(PAD_ICON_NOTICE_PX, 37);
  assert.equal(PAD_ICON_MIN_PX, 20);
  assert.match(read("./battery-chips.css"), /\.core-bat-pad \{ height: 1\.75rem; \}/, "28 px at 1080p");
  assert.match(read("./pad-icon.css"), /min-height: max\(20px, 1\.25rem\)/);
  assert.match(read("../shell/core-activities.css"), /\[data-icon="battery"\] img \{[^}]*max-height: 2\.3125rem;[^}]*object-fit: contain;/, "37 px in a notice");
  assert.match(read("../control/guitar/guitar.css"), /\.core-gtr-pad-art \.core-pad-icon \{ height: 1\.5rem; \}/, "the guitar pill: 24 px");
});

test("a notice's icon is the drawing in one colour, as a data: URL", () => {
  const svg = '<svg><path stroke="currentColor" fill="currentColor"/></svg>';
  assert.equal(tintedSvg(svg, "#ffb040"), '<svg><path stroke="#ffb040" fill="#ffb040"/></svg>');
  assert.ok(svgDataUrl(tintedSvg(svg, "#ffb040")).startsWith("data:image/svg+xml;charset=utf-8,%3Csvg%3E"));
});

test("every small controller in Core uses his icons; the old outlines and small drawings are gone", () => {
  const chips = read("./BatteryChips.tsx");
  assert.match(chips, /<PadIcon kind=\{kind\} className="core-bat-pad" \/>/);
  assert.doesNotMatch(chips, /OUTLINES|viewBox="0 0 32 28"/);
  assert.match(read("./batteryWatch.ts"), /brand: "battery", icon: padIconUrl\(kinds\[pad\.id\], NOTICE_AMBER\)/);
  const settings = read("../devices/controllers.tsx");
  assert.match(settings, /leading: <PadMark controller=\{controller\} \/>/);
  assert.match(settings, /<PadMark controller=\{remoteCard\} nunchuk=\{remote\.nunchuk\} \/>/);
  const page = read("../control/ControlPage.tsx");
  assert.match(page, /core-ctl-padchip-art"><PadIcon kind=\{entry\.kind\} nunchuk=\{remote\?\.nunchuk\} \/>/);
  assert.doesNotMatch(page, /ControllerDrawing pad=\{entryDef\} width=\{52\}/);
  const extended = read("../control/Extended.tsx");
  assert.match(extended, /core-ctlx-mini"><PadIcon kind=\{entry\.kind\} \/>/);
  assert.doesNotMatch(extended, /ControllerDrawing pad=\{entryDef\} width=\{52\}/);
  const guitar = read("../control/guitar/GuitarPage.tsx");
  assert.match(guitar, /core-gtr-pad-art"><PadIcon kind="guitar" \/>/);
});
