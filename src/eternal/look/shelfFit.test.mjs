// Core 3.5.0 (3.4.0 tour note 15): the Store's shelves are sized with their headings.
// Run with: node --test src/eternal/look/shelfFit.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { shelfOverhead } from "./shelfFit.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("a shelf's room besides its tiles is measured from what's drawn", () => {
  // Deal 300 tall at 100, two shelves of 120 tall tiles ending at 720: 720 - 100 - 300 - 240 = 80, so 40 a shelf.
  assert.equal(shelfOverhead({ dealTop: 100, dealHeight: 300, lastBottom: 720, tileHeight: 120, shelves: 2 }), 40);
  assert.equal(shelfOverhead({ dealTop: 100, dealHeight: 300, lastBottom: 720, tileHeight: 0, shelves: 2 }), null, "nothing drawn yet");
  assert.equal(shelfOverhead({ dealTop: 100, dealHeight: 300, lastBottom: 90, tileHeight: 120, shelves: 1 }), null);
  assert.equal(shelfOverhead({ dealTop: 0, dealHeight: 10, lastBottom: 5000, tileHeight: 10, shelves: 1 }), null, "an absurd answer keeps the CSS's own room");
});

test("Featured uses the measured room, and keeps 5.4rem until it has one", () => {
  const css = read("../storefront/storefront.css");
  assert.match(css, /var\(--core-store-shelf-extra, 5\.4rem\) \* var\(--core-store-shelves, 2\)/);
  const page = read("../storefront/Storefront.tsx");
  assert.match(page, /"--core-store-shelf-extra": `\$\{overhead\}px`/);
  assert.match(page, /shelfOverhead\(\{ dealTop/);
});
