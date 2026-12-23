// Core 2.4.0 (2.3.0 tour review, Music proof: "A focus test walks every tile so nothing is a dead end"). Walks every tile of
// Music's Home, an album, an artist page, the full player and the Library's sections with the D-pad model the screens use
// (rows.ts): every tile is reached from the first, every press lands on a real tile or stops at an edge, Speed dial is
// reached from every tile, and each row remembers its place.
import assert from "node:assert/strict";
import test from "node:test";
import { endOf, focusLine, homeRows, linesOf, pageRows, playerRows, railOf, railScroll, step, cols, LINE } from "./rows.ts";

const DIRS = ["up", "down", "left", "right"];
const key = (pos) => `${pos.row}:${pos.index}`;

/** Every tile reachable from the screen's first, and no press leaves the screen's tiles. */
function walk(rows) {
  const start = step(rows, { row: -1, index: -1 }, "down", {});
  assert.ok(start, "a screen with tiles has a first tile");
  const seen = new Set([key(start)]);
  const queue = [start];
  while (queue.length) {
    const pos = queue.shift();
    for (const dir of DIRS) {
      for (const memory of [{}, Object.fromEntries(rows.map((row) => [row.id, row.count - 1]))]) {
        const next = step(rows, pos, dir, memory);
        if (!next) continue;
        assert.ok(next.row >= 0 && next.row < rows.length, `row in range from ${key(pos)} ${dir}`);
        assert.ok(next.index >= 0 && next.index < rows[next.row].count, `tile in range from ${key(pos)} ${dir}`);
        if (!seen.has(key(next))) { seen.add(key(next)); queue.push(next); }
      }
    }
  }
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  assert.equal(seen.size, total, "every tile is reachable");
  return seen;
}

/** From every tile, holding Up reaches the first row (no island). */
function topFromEverywhere(rows, top = 0) {
  for (let row = 0; row < rows.length; row++) for (let index = 0; index < rows[row].count; index++) {
    let pos = { row, index };
    for (let presses = 0; presses < 200 && pos.row !== top; presses++) {
      const next = step(rows, pos, "up", {});
      if (!next) break;
      pos = next;
    }
    assert.equal(pos.row, top, `row ${top} is reached from ${row}:${index}`);
  }
}

const HOME = homeRows({ dial: 12, picks: 20, again: 12, shelves: [
  { id: "feed:0", count: 9 }, { id: "feed:1", count: 14, songs: true }, { id: "feed:2", count: 0 }, { id: "feed:3", count: 7 }] });

test("Home: every tile is reached and Speed dial is reached from every tile", () => {
  walk(HOME);
  topFromEverywhere(HOME);
});

test("Home: Up from Quick picks lands on Speed dial (the 2.3.0 island)", () => {
  for (let index = 0; index < 20; index++) {
    let pos = { row: 1, index };
    while (pos.row === 1) pos = step(HOME, pos, "up", {});
    assert.equal(pos.row, 0);
  }
});

test("Home: Quick picks is three tall; Left and Right walk its columns, Down leaves after the third line", () => {
  const memory = {};
  let pos = step(HOME, { row: 0, index: 3 }, "down", memory);
  assert.deepEqual(pos, { row: 1, index: 0 });
  pos = step(HOME, pos, "right", memory);
  assert.deepEqual(pos, { row: 1, index: 3 });
  pos = step(HOME, step(HOME, pos, "down", memory), "down", memory);
  assert.deepEqual(pos, { row: 1, index: 5 });
  pos = step(HOME, pos, "down", memory);
  assert.equal(pos.row, 2);
  // 20 picks: the last column holds 18 and 19; Right from line 3 of the column before takes 19.
  assert.deepEqual(step(HOME, { row: 1, index: 17 }, "right", {}), { row: 1, index: 19 });
});

test("Home: each row remembers its place", () => {
  const memory = {};
  let pos = { row: 0, index: 0 };
  for (let i = 0; i < 5; i++) pos = step(HOME, pos, "right", memory);
  assert.deepEqual(pos, { row: 0, index: 5 });
  pos = step(HOME, pos, "down", memory);
  pos = step(HOME, pos, "down", memory); // Quick picks, line 2
  pos = step(HOME, step(HOME, pos, "down", memory), "down", memory); // Listen again
  assert.equal(pos.row, 2);
  pos = step(HOME, pos, "up", memory);
  assert.deepEqual(pos, { row: 1, index: 2 }, "back to Quick picks where it was left");
  pos = step(HOME, step(HOME, step(HOME, pos, "up", memory), "up", memory), "up", memory);
  assert.deepEqual(pos, { row: 0, index: 5 }, "back to Speed dial where it was left");
});

test("Home: empty rows are skipped and the ends are edges", () => {
  const rows = homeRows({ dial: 0, picks: 0, again: 4, shelves: [{ id: "feed:0", count: 0 }, { id: "feed:1", count: 3 }] });
  walk(rows);
  assert.equal(step(rows, { row: 2, index: 0 }, "up", {}), null);
  assert.equal(step(rows, { row: 4, index: 2 }, "right", {}), null);
  assert.equal(step(rows, { row: 4, index: 0 }, "down", {}), null);
  assert.deepEqual(endOf(rows, 1, {}), { row: 4, index: 2 });
  assert.deepEqual(endOf(rows, -1, {}), { row: 2, index: 0 });
});

test("Album page: buttons, every song and the shelves under an artist", () => {
  const album = pageRows({ actions: 4, songs: 17, shelves: [] });
  walk(album);
  topFromEverywhere(album);
  const artist = pageRows({ actions: 3, songs: 5, shelves: [{ id: "albums", count: 12 }, { id: "singles", count: 8 }] });
  walk(artist);
  topFromEverywhere(artist);
  // Down along the songs one at a time, then into Albums.
  let pos = { row: 1, index: 0 };
  for (let i = 0; i < 4; i++) pos = step(artist, pos, "down", {});
  assert.deepEqual(pos, { row: 1, index: 4 });
  assert.equal(step(artist, pos, "down", {}).row, 2);
});

test("Full player (3.0.0, L10): the transport, the second line, then every song in the open side menu", () => {
  const rows = playerRows({ transport: 5, extras: 3, queue: 40 });
  walk(rows);
  topFromEverywhere(rows);
  const memory = {};
  assert.deepEqual(step(rows, { row: 0, index: 2 }, "down", memory), { row: 1, index: 0 });
  assert.deepEqual(step(rows, { row: 1, index: 0 }, "down", memory), { row: 2, index: 0 });
  assert.deepEqual(step(rows, { row: 2, index: 0 }, "up", memory), { row: 1, index: 0 }, "Up from Up next goes back to the Up next button");
});

test("3.0.0 (L10): with the side menu closed Down from the second line stops; no tab is a focus stop", () => {
  const rows = playerRows({ transport: 5, extras: 3, queue: 0 });
  assert.equal(step(rows, { row: 1, index: 0 }, "down", {}), null);
  assert.equal(step(rows, { row: 0, index: 2 }, "up", {}), null);
  assert.deepEqual(step(rows, { row: -1, index: -1 }, "down", {}), { row: 0, index: 0 });
});

test("Library: the sections column reaches every section, and a long list is one column", () => {
  const rows = [{ id: "sections", count: 6, layout: cols(1) }];
  walk(rows);
  const list = [{ id: "list", count: 1084, layout: cols(1) }];
  walk(list);
  assert.deepEqual(endOf(list, 1, {}), { row: 0, index: 1083 });
});

test("A two-column list with a short last line: Down takes the last item", () => {
  const rows = [{ id: "a", count: 5, layout: cols(2) }, { id: "b", count: 3, layout: LINE }];
  walk(rows);
  assert.deepEqual(step(rows, { row: 0, index: 3 }, "down", {}), { row: 0, index: 4 });
  assert.equal(step(rows, { row: 0, index: 4 }, "down", {}).row, 1);
});

test("The focus line sits a third of the way down, clamped to the page", () => {
  assert.equal(focusLine(900, 900, 3000), 600);
  assert.equal(focusLine(100, 900, 3000), 0);
  assert.equal(focusLine(2900, 900, 3000), 2100);
});

test("A rail keeps one tile of lead before its edge", () => {
  // tiles 230 wide in a 1700 rail: focusing the tile at 1610 scrolls so 230 more show after it.
  assert.equal(railScroll(1610, 230, 1700, 0, 4000), 370);
  assert.equal(railScroll(0, 230, 1700, 370, 4000), 0);
  assert.equal(railScroll(920, 230, 1700, 0, 4000), 0);
});

// ---- The Library (its list is drawn a screenful at a time, so it has its own pure model) ----
import { libraryStep } from "./rows.ts";

/** Walks the Library from the chosen section: every song or tile, both buttons and the column are reached, and every
 *  press lands somewhere real or stops at an edge. "sections" -1 means the chosen section (the screen keeps which). */
function walkLibrary(shape) {
  const key = (pos) => `${pos.zone}:${pos.index}`;
  const start = { zone: "sections", index: 0 };
  const seen = new Set([key(start)]);
  const queue = [start];
  while (queue.length) {
    const pos = queue.shift();
    for (const dir of DIRS) for (const entry of [0, shape.count - 1]) {
      const next = libraryStep(pos, dir, { ...shape, entry });
      if (!next) continue;
      const fixed = next.zone === "sections" && next.index < 0 ? { zone: "sections", index: 0 } : next;
      if (fixed.zone === "list") assert.ok(fixed.index >= 0 && fixed.index < shape.count, `list index in range from ${key(pos)} ${dir}`);
      if (fixed.zone === "sections") assert.ok(fixed.index >= 0 && fixed.index < shape.sections);
      if (fixed.zone === "head") assert.ok(shape.head && fixed.index >= 0 && fixed.index < 2);
      if (!seen.has(key(fixed))) { seen.add(key(fixed)); queue.push(fixed); }
    }
  }
  const listed = [...seen].filter((entry) => entry.startsWith("list:")).length;
  assert.equal(listed, shape.count, "every item of the list is reached");
  assert.equal([...seen].filter((entry) => entry.startsWith("sections:")).length, shape.sections, "every section is reached");
  if (shape.head) assert.ok(seen.has("head:0") && seen.has("head:1"), "Shuffle and Play all are reached");
}

test("Library: 1,084 uploads, every song reached; Shuffle and Play all too", () => {
  walkLibrary({ sections: 6, count: 1084, perLine: 1, head: true, entry: 0 });
});

test("Library: albums as tiles six to a line with a short last line", () => {
  walkLibrary({ sections: 6, count: 212, perLine: 6, head: false, entry: 0 });
  // 212 = 35 lines of 6 and one of 2: Down from 207 (line 34, column 3) takes the last.
  assert.deepEqual(libraryStep({ zone: "list", index: 207 }, "down", { sections: 6, count: 212, perLine: 6, head: false, entry: 0 }), { zone: "list", index: 211 });
});

test("Library: Left from the list goes back to the sections; Right comes back where it was", () => {
  const shape = { sections: 6, count: 50, perLine: 1, head: true, entry: 17 };
  assert.deepEqual(libraryStep({ zone: "list", index: 17 }, "left", shape), { zone: "sections", index: -1 });
  assert.deepEqual(libraryStep({ zone: "sections", index: 0 }, "right", shape), { zone: "list", index: 17 });
  assert.deepEqual(libraryStep({ zone: "sections", index: 0 }, "right", { ...shape, entry: 0 }), { zone: "head", index: 0 });
  assert.equal(libraryStep({ zone: "sections", index: 2 }, "right", { ...shape, count: 0 }), null, "an empty section has nothing to go into");
});

test("2.5.0: Search's rails scroll: the part of a Section that overflows is found, not only the row's own box", () => {
  // Search.tsx's moods: <section data-cm-row> <header/> <div class="cm-cats cinema-rail"> tiles… </div> </section>
  const section = { parentElement: null, scrollWidth: 1200, clientWidth: 1200 };
  const cats = { parentElement: section, scrollWidth: 3400, clientWidth: 1200 };
  const tile = { parentElement: cats, scrollWidth: 220, clientWidth: 220 };
  assert.equal(railOf(tile, section), cats);
  // Home's Shelf: the row is the rail itself.
  const shelf = { parentElement: null, scrollWidth: 3000, clientWidth: 1200 };
  assert.equal(railOf({ parentElement: shelf, scrollWidth: 200, clientWidth: 200 }, shelf), shelf);
  // Nothing overflows: no sideways scroll; and nothing above the row is ever taken.
  const page = { parentElement: null, scrollWidth: 5000, clientWidth: 1000 };
  const fits = { parentElement: page, scrollWidth: 900, clientWidth: 900 };
  assert.equal(railOf({ parentElement: fits, scrollWidth: 100, clientWidth: 100 }, fits), null);
  assert.equal(railOf(tile, null), null);
  // Holding Right along the moods brings the last tile into view with a tile of lead.
  assert.equal(railScroll(3180, 220, 1200, 0, 3400), 2200);
});

test("2.5.0: a shorter button centred beside a row is part of that row's line", () => {
  // An episode row 72 px tall with a 44 px button centred beside it, then the next episode.
  assert.deepEqual(linesOf([{ top: 0, bottom: 72 }, { top: 14, bottom: 58 }, { top: 80, bottom: 152 }, { top: 94, bottom: 138 }]), [2, 2]);
  // A grid's rows don't touch: three lines of three.
  const grid = [0, 0, 0, 200, 200, 200, 400, 400].map((top) => ({ top, bottom: top + 180 }));
  assert.deepEqual(linesOf(grid), [3, 3, 2]);
  // Plain tops still group within 4 px.
  assert.deepEqual(linesOf([0, 2, 50]), [2, 1]);
});
