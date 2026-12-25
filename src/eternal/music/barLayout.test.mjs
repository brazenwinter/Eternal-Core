// Core 3.2.0 (M2): the Music card's layout line and its checks. Run with: node --test src/eternal/music/barLayout.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { barLayoutLine, barLayoutVerdict } from "./barLayout.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("a card at the foot and a list that scrolls is ok; the 3.1.0 picture is not", () => {
  const good = { card: { top: 572, bottom: 672 }, page: { top: 116, bottom: 696 }, list: { height: 600, content: 2400 }, screen: 720 };
  assert.equal(barLayoutVerdict(good).ok, true);
  assert.match(barLayoutLine(good), /^bar: card top=572, bottom=672; page top=116, bottom=696; list box h=600, content h=2400; screen h=720; ok$/);
  // 3.1.0 on his TV: the card under the top bar, the page as tall as its rows.
  const bad = { card: { top: 116, bottom: 216 }, page: { top: 116, bottom: 2600 }, list: { height: 2480, content: 2480 }, screen: 720 };
  assert.equal(barLayoutVerdict(bad).ok, false);
  assert.match(barLayoutLine(bad), /the card isn't at the foot/);
  assert.equal(barLayoutVerdict({ ...good, page: { top: 116, bottom: 2600 } }).ok, false);
  // 3.3.0 (Tour32MusicCard): 84 px up at 1080 is at the foot; 120 px up is not.
  assert.equal(barLayoutVerdict({ card: { top: 900, bottom: 996 }, page: null, list: null, screen: 1080 }).ok, true);
  assert.equal(barLayoutVerdict({ card: { top: 864, bottom: 960 }, page: null, list: null, screen: 1080 }).ok, false);
});

test("the card is pinned to the screen and the page's bottom can't vanish (bar.css)", () => {
  const css = read("./bar.css");
  assert.match(css, /\.cm-playerbar\.is-card \{[^}]*position: fixed;/);
  assert.match(css, /bottom: var\(--cm-bar-bottom, 5\.25rem\);/);
  assert.match(css, /bottom: var\(--core-page-bottom, 2\.25rem\);/);
  assert.match(css, /max-height: 100%/);
  // The layout line is written when the card first shows.
  assert.match(read("./PlayerBar.tsx"), /barLayoutLine/);
});
