// Run with: node --test src/eternal/controlCenter/cc24.test.mjs
// Core 2.4.0, the Control Center (his 2.3.0 tour, signed off 22 Dec): the small rules, and checks that read source text.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { freeCorner, jarvisCardTiles, slotTitleKind, SLOT_TITLES, weatherHour } from "./cc24.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n"); // Windows checkouts have CRLF

test("the game slot's title follows the page", () => {
  assert.equal(SLOT_TITLES[slotTitleKind({ suspended: true })], "Quick Resume");
  assert.equal(SLOT_TITLES[slotTitleKind({ suspended: false })], "Recently played");
  assert.equal(SLOT_TITLES[slotTitleKind({ playing: true, suspended: false })], "Now Playing");
  assert.equal(SLOT_TITLES[slotTitleKind(null)], "Quick Resume");
});

test("Quick Resume has no square badge on its art, and its title comes from the page", () => {
  const slot = read("./slot.tsx");
  assert.ok(!slot.includes("core-slot-arm"), "no \"A to resume\" badge");
  assert.ok(slot.includes("usePublishSlotTitle"), "the faces say which page shows");
  const menu = read("../../components/QuickMenu.tsx");
  assert.match(menu, /<SlotTitle fallback=/, "the card header reads it");
});

test("the Control Center's grid has no hint line; Aster mode and widget pages keep it", () => {
  const menu = read("../../components/QuickMenu.tsx");
  assert.match(menu, /\{\(widget \|\| !coreGrid\) && <HintBar singleLine/);
});

test("weather hours follow the clock setting (Aster printed the raw 24-hour hour)", () => {
  assert.equal(weatherHour("2026-12-22T04:00", "12", "en-US"), "4 AM");
  assert.equal(weatherHour("2026-12-22T16:00", "12", "en-US"), "4 PM");
  assert.equal(weatherHour("2026-12-22T04:00", "24", "en-US"), "04:00");
  assert.equal(weatherHour("2026-12-22T04:00", "system", "en-US"), "4 AM");
  assert.equal(weatherHour("2026-12-22T04:00", "system", "en-GB"), "04:00");
  assert.equal(weatherHour("not a time", "12", "en-US"), "");
  const card = read("../../components/ControlCenterWidgets.tsx");
  assert.ok(!card.includes("time.slice(11, 16)"), "the card no longer prints the raw hour");
});

test("picture in picture waits in the corner the extended view leaves free", () => {
  const view = { width: 1920, height: 1080 };
  // The extended view at 1080p: 72rem wide, 46rem tall, centred.
  const panel = { left: 384, top: 172, right: 1536, bottom: 908 };
  const box = freeCorner(view, panel, 16 / 9, "bottom-right");
  assert.ok(box, "there's room");
  assert.ok(box.left >= panel.right, "beside the panel, not over it");
  assert.ok(box.left + box.width <= view.width && box.top + box.height <= view.height, "on the screen");
  assert.ok(Math.abs(box.width / box.height - 16 / 9) < .01, "the video's shape");
  assert.ok(box.top + box.height > view.height * .8, "at the bottom, where it lives");
  const left = freeCorner(view, panel, 16 / 9, "top-left");
  assert.ok(left.left + left.width <= panel.left && left.top < view.height * .2, "a top-left video waits top left");
  // A panel that fills the screen leaves no room: no box, the video stays where it was.
  assert.equal(freeCorner(view, { left: 20, top: 20, right: 1900, bottom: 1060 }, 16 / 9), null);
  // 4K: the same place, twice the size.
  const big = freeCorner({ width: 3840, height: 2160 }, { left: 768, top: 344, right: 3072, bottom: 1816 }, 16 / 9);
  assert.ok(big && Math.abs(big.width - box.width * 2) < 2);
});

test("the Jarvis card keeps one row of three buttons", () => {
  const tiles = ["talk", "surprise", "short", "finish", "where", "left", "tip"].map((id) => ({ id }));
  assert.deepEqual(jarvisCardTiles(tiles.slice(0, 4), false).map((tile) => tile.id), ["talk", "surprise", "finish"]);
  assert.deepEqual(jarvisCardTiles([tiles[0], ...tiles.slice(4)], true).map((tile) => tile.id), ["talk", "where", "left"]);
  const jarvis = read("./jarvis.tsx");
  assert.ok(!jarvis.includes('<header className="core-jw-head"><strong>Jarvis</strong>'), "no second title on the card");
  assert.ok(!/value: t\("(the die|closest|hold Y)"\)/.test(jarvis), "no clutter labels on the buttons");
  // 2.5.0: the opening line comes from the one shared row (jarvis/picks.ts), which never holds a tool.
  const api = read("../jarvis/api.ts");
  const picks = read("../jarvis/picks.ts");
  assert.match(api, /todayPicks\(games, 1\)/, "the widget's line is the page's first pick");
  assert.match(picks, /isGame\(game\) && !isTool\(game\)/, "his opening line never recommends a tool");
});

test("2.5.0: the Jarvis card's buttons get their room first, and Home is its second page", () => {
  const jarvis = read("./jarvis.tsx");
  const css = read("./jarvis23.css");
  assert.match(jarvis, /useFit\(panel/, "the card measures itself instead of guessing the cell's size");
  assert.match(jarvis, /useWidgetPager\("jarvis"/, "the right stick turns to Home");
  assert.match(jarvis, /widgetTiles\(hub\.entities, chosen\)/, "his six, from Settings");
  assert.match(css, /\.core-jw\.is-25 \.core-jw-tiles \{ flex: none;/, "the buttons never shrink");
  assert.match(css, /is-tight \.core-jw-say \{ grid-template-columns: auto minmax\(0, 1fr\) auto; grid-template-areas: "mark bubble act"/,
    "Play joins the bubble's line when short");
  assert.ok(!/[\w\])]:has\(/.test(css), "no :has() selector");
});

test("the widgets' X sheet is Core's one Options sheet", () => {
  const options = read("./options.tsx");
  assert.match(options, /from "\.\.\/ui\/OptionsSheet"/);
  assert.ok(!options.includes("createPortal"), "no sheet of its own");
  const control = read("../control/ControlWidget.tsx");
  assert.ok(control.includes("WidgetOptionsSheet") && !control.includes('act === "x"'), "Core Control's X opens the shared sheet");
  assert.ok(control.includes("<WidgetDots") && !control.includes("core-ctl-dots"), "Core Control uses the shared page dots");
});

test("Now Playing's extended view: equal columns, one action to a row", () => {
  const panels = read("./slotPanels.tsx");
  assert.match(panels, /const left = \[\["achievements"\], \["guide"\], \["suspend"\], \["close"\]\];/);
  const css = read("./widgets23.css");
  assert.match(css, /\.core-np-x \{ grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\); \}/);
});
