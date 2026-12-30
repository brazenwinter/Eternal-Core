// Core 3.5.0 (3.4.0 tour note 12, Past picks): the strip keeps up with the selection, a refresh keeps the place, every pick
// gets wide art, the last cover's outline isn't cut and the months line up.
// Run with: node --test src/eternal/club/pastPicks35.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { keepFocus, pastYears } from "./pastYears.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const at = (y, m) => Date.UTC(y, m, 10);
const picks = [{ title: "Okami", at: at(2026, 1) }, { title: "FF6", at: at(2026, 0) }, { title: "Chrono", at: at(2025, 10) }];

test("a refresh keeps the focus on the same pick, a gone pick goes to the newest", () => {
  const years = pastYears(picks, (pick) => pick.at);
  const okami = keepFocus(years, "Okami", (pick) => pick.title);
  assert.equal(years[okami.year].games[okami.pick].title, "Okami");
  const chrono = keepFocus(years, "Chrono", (pick) => pick.title, true);
  assert.equal(years[chrono.year].games[chrono.pick].title, "Chrono");
  assert.equal(chrono.months, true, "the months mark stays where it was");
  // The list is read again with one more pick: the focus follows Chrono to its new place.
  const more = pastYears([{ title: "New", at: at(2026, 5) }, ...picks], (pick) => pick.at);
  const again = keepFocus(more, "Chrono", (pick) => pick.title);
  assert.equal(more[again.year].games[again.pick].title, "Chrono");
  const gone = keepFocus(more, "Gone", (pick) => pick.title);
  assert.deepEqual(gone, { year: 0, pick: more[0].games.length - 1, months: false });
});

test("the strip has no native smooth scrolling under Core's glide, and nothing else in Club does", () => {
  const css = read("./club.css");
  const strip = css.split("\n").find((line) => line.startsWith(".core-club-py-strip {"));
  assert.ok(strip, "the strip's rule is there");
  assert.doesNotMatch(strip, /scroll-behavior/);
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ""), /scroll-behavior:\s*smooth/);
  assert.match(css, /\.core-club-py-years \{ padding-inline: 8px; margin-inline: -8px; \}/, "room for the first and last outline");
  // 4.0.0 (tour 7): the months are no longer a grid of their own; each sits over its own covers (pastYears.test.mjs).
  assert.match(css, /\.core-club-py-month \{/, "each month is a column over its covers");
});

test("every pick asks for wide art and the page keeps its place", () => {
  const club = read("./ClubTab.tsx");
  assert.match(club, /askWide\(/);
  assert.match(club, /wideArt\(game\) \|\| catalogWide\(game\.console, game\.title\)/);
  assert.match(club, /keepFocus\(years, sameView \? focusedTitle\.current : null/);
  assert.doesNotMatch(club, /useEffect\(\(\) => \{ setYearFocus\(newestFocus\(years\)\); \}, \[years\]\)/);
  const wide = read("./wideArt.ts");
  assert.match(wide, /plugin:eternal\|catalog_art/);
  assert.match(wide, /queue\.splice\(6\)/, "only what's near the focus is asked");
  assert.match(wide, /\[core:club\]/);
});

test("4.0.0: a press keeps the big picture and the title (nothing is keyed to the pick), the new picture fades in over the old", () => {
  const club = read("./ClubTab.tsx");
  const byYear = club.slice(club.indexOf("function PastByYear"), club.indexOf("// ---- Vote ----"));
  assert.doesNotMatch(byYear, /key=\{art\}/, "the picture isn't thrown away on each press");
  assert.doesNotMatch(byYear, /className="core-club-py-hero" key=/, "the title changes in place");
  assert.match(byYear, /<PastArt src=\{art\} \/>/);
  assert.match(byYear, /monthColumns\(year\)/, "the months are laid out over their own covers");
  const css = read("./club.css");
  assert.match(css, /\.core-club-py-art > img\.is-shown \{ opacity: \.62; \}/);
});
