// Run with: node --test src/eternal/controlCenter/cc23.test.mjs
// Core 2.3.0, the Control Center's small rules, and the one-rule checks that read source text.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { dialSlots, nowPlayingPages } from "./cc23.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n"); // Windows checkouts have CRLF

test("Now Playing's pages: the game you're in, then your Quick Resume games, each once", () => {
  assert.deepEqual(nowPlayingPages("sf", ["hades", "p3r", "sf", "rdr"]), ["sf", "hades", "p3r", "rdr"]);
  assert.deepEqual(nowPlayingPages("sf", []), ["sf"]);
  assert.deepEqual(nowPlayingPages("sf", ["a", "a"]), ["sf", "a"]);
});

test("Speed dial always has six places", () => {
  assert.deepEqual(dialSlots(["a", "b"]), ["a", "b", null, null, null, null]);
  assert.equal(dialSlots(Array.from({ length: 9 }, (_, i) => i)).length, 6);
});

test("the D-pad never acts on an unentered Player or Club card", () => {
  const player = read("./player.tsx");
  assert.ok(!player.includes("stickPushed"), "the Player no longer tells the stick from the D-pad on its card");
  const face = player.slice(player.indexOf("export function PlayerFace"), player.indexOf("// ---- The extended view"));
  assert.ok(!/action === "left" \|\| action === "right"/.test(face), "the card's face doesn't answer left or right");
  const club = read("../club/ClubWidget.tsx");
  assert.ok(!club.includes("setInterval"), "Club's picks don't turn by themselves");
  assert.match(club, /active && !card\)/, "Club's D-pad answers only in its extended view");
});

test("one page-dot style: the old kinds are gone from the widgets this build fixed", () => {
  for (const file of ["./slot.tsx", "./musicCard.tsx", "../club/ClubWidget.tsx"]) {
    const source = read(file);
    assert.ok(source.includes("WidgetDots"), `${file} uses the shared dots`);
    assert.ok(!/core-music-pages|core-slot-dots|core-club-widget-dots|NowPlayingDots/.test(source), `${file} has no dots of its own`);
  }
});

test("the overlay's levels never change as the focus passes them", () => {
  const tiles = read("./perfTiles.tsx");
  const rows = tiles.slice(tiles.indexOf("export function useOverlaySheetRows"));
  assert.match(rows, /chosen: row\.level === choice/);
  const sheet = read("./options.tsx");
  const moves = sheet.slice(sheet.indexOf("const step ="), sheet.indexOf("const end ="));
  assert.ok(!moves.includes("press"), "moving in a sheet only moves the focus");
  assert.ok(!read("./slot.tsx").includes("OverlayPage"), "the overlay list left the card");
});

test("hold A on Close game closes fully, with the one-second ring", () => {
  assert.match(read("../controls/map.ts"), /export const CONFIRM_MS = 1000;/);
  const options = read("./options.tsx");
  assert.match(options, /export \{ CONFIRM_MS \} from "\.\.\/controls\/map";/);
  // 2.4.0: the hold now lives in Core's one Options sheet (ui/OptionsSheet.tsx), through the map's forGood meaning.
  assert.match(read("../ui/OptionsSheet.tsx"), /forGood: current\?\.forGood && !current\.disabled/);
  assert.match(read("./slot.tsx"), /forGood: \{ label: "Hold: close fully"/);
  // 2.4.0: Now Playing's Close game is on the one Close helper (resume/closeFully.tsx), closing its own way on the hold.
  assert.match(read("./slotPanels.tsx"), /useHoldToCloseFully\(\{ game, active: !sheet && focus === "close", priority: priority \+ 1, onTap: closeNow, forGood: closeFull,/);
  assert.match(read("./player.tsx"), /usePressHold\(\{ action: "b", ms: CONFIRM_MS,/);
});
