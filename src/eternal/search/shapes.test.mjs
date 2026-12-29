// Core 3.4.0 (his 3.3.0 tour 18, board M34Search): every Search tab looks like what it finds.
// Run with: node --test src/eternal/search/shapes.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { searchBadge, searchLine } from "./shapeRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const words = { installed: "Installed", owned: "Owned", pass: "Game Pass" };
const lines = { ago: () => "Played yesterday", hours: "{n} h", server: "On your server", pc: "On this PC", notInstalled: "Not installed" };
const base = { lastPlayed: null, playtimeMinutes: null, installed: false, romm: false, emulated: false, now: 2_000_000_000_000 };

test("the cover's mark: the console, Installed, Owned or Game Pass", () => {
  assert.equal(searchBadge({ platform: "snes", installed: false, romm: true, pass: false, owned: false }, words), "SNES");
  assert.equal(searchBadge({ platform: null, installed: true, romm: false, pass: false, owned: false }, words), "Installed");
  assert.equal(searchBadge({ platform: null, installed: false, romm: false, pass: false, owned: false }, words), null);
  assert.equal(searchBadge({ platform: null, installed: false, romm: false, pass: true, owned: false }, words), "Game Pass");
  assert.equal(searchBadge({ platform: null, installed: true, romm: false, pass: false, owned: true }, words), "Owned");
});

test("the line under the cover: last played, else hours, else where it is", () => {
  assert.equal(searchLine({ ...base, lastPlayed: 1_999_000_000 }, lines), "Played yesterday", "seconds count");
  assert.equal(searchLine({ ...base, playtimeMinutes: 1680 }, lines), "28 h");
  assert.equal(searchLine({ ...base, romm: true, emulated: true }, lines), "On your server");
  assert.equal(searchLine({ ...base, emulated: true, installed: true }, lines), "On this PC");
  assert.equal(searchLine(base, lines), "Not installed");
});

test("M34Search sizes at 1080p, and each tab uses its own shape", () => {
  const css = read("./core-search.css");
  assert.match(css, /\.core-sx-cover-art \{[^}]*width: 16\.375rem; height: 24\.5625rem; border-radius: 1rem/, "tall covers 262 x 393");
  assert.match(css, /\.core-sx-square-art \{[^}]*width: 20rem; height: 20rem; border-radius: 1\.125rem/, "squares 320");
  assert.match(css, /\.core-sx-price-art \{[^}]*width: 34\.5rem; height: 18\.75rem/, "wide store art 552 x 300");
  assert.match(css, /\.core-sx-price-value i \{[^}]*color: #4fd58b/, "a sale in green");
  const page = read("./CoreSearch.tsx");
  for (const shape of ["<CoverTile", "<PosterTile", "<SquareTile", "<PriceCard", "<StoreRow"]) assert.ok(page.includes(shape), shape);
  for (const head of ['"{n} games"', '"Not in your library"', '"Films and shows"', '"Songs and albums"', '"To buy"']) assert.ok(page.includes(head), head);
});
