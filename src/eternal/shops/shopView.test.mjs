// Run with: node --test src/eternal/shops/shopView.test.mjs
// Core 4.0.0 (3.5.0 tour, items 9, 10 and 11; drawing 69, T35Shop): finding the game in the shop window, the ring's stops,
// L2 / R2, X's every link, the keyboard beside a text box, Go to Buy, the top line and the ad blocker's tries.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const SRC = "../../../src-tauri/src/eternal/";
const site = () => new Function(`${read(SRC + "shop_site.js")}
return { coreSite, coreWords, coreSameGame, coreFindAnswer, coreProductPath, coreStopsFrom, coreNextStop, coreJumpOrder, coreJumpTo,
  coreBuyTarget, coreKeyboardScroll, coreBuys, corePays, CORE_SHOPS };`)();

test("item 9: a game's name matches the shop's link whatever the shop adds after it", () => {
  const s = site();
  assert.deepEqual(s.coreWords("Portal 2 - Steam Key (PC) GLOBAL"), ["portal", "2"]);
  assert.deepEqual(s.coreWords("Tide Runner\u2122 II: Standard Edition"), ["tide", "runner", "ii"]);
  assert.equal(s.coreSameGame("Portal 2", "PORTAL 2 Steam Key"), "exact");
  assert.equal(s.coreSameGame("Mario & Sonic", "Mario and Sonic"), "exact");
  assert.equal(s.coreSameGame("Portal 2", "Portal 2 Soundtrack"), "near");
  assert.equal(s.coreSameGame("Portal 2", "Portal"), null);
  assert.equal(s.coreSameGame("Portal 2", ""), null);
});

test("item 9: exactly one match opens it; several or near names stay to pick; none tries the next search", () => {
  const s = site();
  const one = s.coreFindAnswer("Portal 2", [
    { href: "https://www.gamebillet.com/portal-2", name: "Portal 2" },
    { href: "https://www.gamebillet.com/portal-2?ref=img", name: "Portal 2 PC" }, // the same page, linked from its picture
    { href: "https://www.gamebillet.com/portal-2-soundtrack", name: "Portal 2 Soundtrack" },
  ]);
  assert.equal(one.kind, "one");
  assert.equal(one.href, "https://www.gamebillet.com/portal-2");
  const many = s.coreFindAnswer("Portal 2", [
    { href: "https://www.gamebillet.com/portal-2", name: "Portal 2" },
    { href: "https://www.gamebillet.com/portal-2-eu", name: "Portal 2" },
  ]);
  assert.deepEqual([many.kind, many.count], ["many", 2]);
  const near = s.coreFindAnswer("Portal 2", [{ href: "https://www.gamebillet.com/portal-2-dlc", name: "Portal 2 DLC Pack" }]);
  assert.deepEqual([near.kind, near.count], ["many", 1], "a near name alone never opens by itself");
  assert.equal(s.coreFindAnswer("Portal 2", [{ href: "https://x.com/a", name: "Half-Life" }]).kind, "none");
  assert.equal(s.coreFindAnswer("Portal 2", []).kind, "none");
});

test("item 9: every shop Core knows has a line in the parts table, and only game pages count as results", () => {
  const s = site();
  const keyshops = read(SRC + "keyshops.rs");
  const homes = keyshops.slice(keyshops.indexOf("const SHOP_HOMES"), keyshops.indexOf("];", keyshops.indexOf("const SHOP_HOMES")));
  const domains = [...homes.matchAll(/\("\w+", "[^"]+", "([^"]+)", "[^"]+"\)/g)].map((match) => match[1]);
  assert.ok(domains.length >= 16);
  for (const domain of domains) assert.ok(s.CORE_SHOPS[domain], `${domain} has no line in shop_site.js`);
  assert.equal(s.coreProductPath("www.gamebillet.com", "/portal-2"), true);
  assert.equal(s.coreProductPath("www.gamebillet.com", "/search"), false);
  assert.equal(s.coreProductPath("www.fanatical.com", "/en/game/portal-2"), true);
  assert.equal(s.coreProductPath("www.fanatical.com", "/en/search"), false);
  assert.equal(s.coreProductPath("www.example.com", "/cart"), false);
  assert.equal(s.coreProductPath("www.example.com", "/games/portal-2"), true);
});

test("item 11: the ring stops at search, basket, results, editions, buy and pay, and every link only when asked or nothing's found", () => {
  const s = site();
  const parts = { search: ["search"], basket: ["basket"], results: [], editions: ["standard", "deluxe"], buy: ["buy", "standard"], pay: [] };
  assert.deepEqual(s.coreStopsFrom(parts, false).map(([el, kind]) => `${kind}:${el}`),
    ["search:search", "basket:basket", "editions:standard", "editions:deluxe", "buy:buy"]);
  assert.equal(s.coreStopsFrom(parts, true), null, "X › Visit every link");
  assert.equal(s.coreStopsFrom({ search: [], basket: [], results: [], editions: [], buy: [], pay: [] }, false), null, "no parts: today's ring");
});

test("item 11: the ring looks inside the same group first and lets the page scroll when nothing lies that way", () => {
  const s = site();
  const box = (left, top, width = 100, height = 40) => ({ left, top, width, height });
  // The drawing's page: search top right, editions side by side, Add to basket under them.
  const list = [["search", "search", box(1290, 20, 380, 56)], ["standard", "editions", box(990, 278, 290, 104)],
    ["deluxe", "editions", box(1300, 278, 290, 104)], ["buy", "buy", box(990, 420, 600, 92)]];
  const at = (name) => list.find(([el]) => el === name)[2];
  assert.equal(s.coreNextStop(list, "standard", at("standard"), 1, 0), "deluxe");
  assert.equal(s.coreNextStop(list, "standard", at("standard"), 0, 1), "buy");
  assert.equal(s.coreNextStop(list, "buy", at("buy"), 0, -1), "standard");
  assert.equal(s.coreNextStop(list, "standard", at("standard"), 0, -1), "search");
  assert.equal(s.coreNextStop(list, "buy", at("buy"), 0, 1), null, "nothing below: the page scrolls");
});

test("item 11: L2 / R2 go round search, the game and the basket", () => {
  const s = site();
  const order = s.coreJumpOrder({ search: ["search"], buy: ["buy"], results: ["result"], pay: ["pay"], basket: ["basket"] });
  assert.deepEqual(order, ["search", "buy", "basket"]);
  assert.deepEqual(s.coreJumpOrder({ search: [], buy: [], results: ["result"], pay: [], basket: ["basket"] }), ["result", "basket"]);
  assert.equal(s.coreJumpTo(3, -1, 1), 0);
  assert.equal(s.coreJumpTo(3, -1, -1), 2);
  assert.equal(s.coreJumpTo(3, 2, 1), 0);
  assert.equal(s.coreJumpTo(3, 0, -1), 2);
  assert.equal(s.coreJumpTo(0, -1, 1), -1);
  const js = read(SRC + "shop_window.js");
  assert.match(js, /const order = coreJumpOrder\(parts\(\)\)/);
  assert.match(read(SRC + "shop_window.rs"), /0xAE => "jump\(-1\)", 0xAF => "jump\(1\)"/);
});

test("item 11: X's sheet lets the ring visit every link", () => {
  const js = read(SRC + "shop_window.js");
  assert.match(js, /data-do="every"><b>Visit every link/);
  assert.match(js, /if \(what === "every"\) \{ every = !every; moved = true; \}/);
  assert.match(js, /if \(every\) return null;/);
});

test("item 11: the keyboard opens beside a text box, never over it", () => {
  const s = site();
  const height = 952;
  assert.equal(s.coreKeyboardScroll({ top: 20, bottom: 76 }, height), 0, "the drawing's search box at the top stays put");
  const by = s.coreKeyboardScroll({ top: 700, bottom: 756 }, height);
  assert.ok(by > 0 && 700 - by + 56 <= height * 0.42, "a box low on the page goes to the top part");
  const js = read(SRC + "shop_window.js");
  assert.match(js, /const by = coreKeyboardScroll\(r0, innerHeight\);/);
  assert.match(js, /addEventListener\("focusin"/);
  // Up and Down leave a single-line box, unless its own suggestions are open.
  assert.match(js, /if \(d\[0\] !== 0 \|\| el\.tagName !== "INPUT" \|\| suggesting\(el\)\) return;/);
});

test("item 11: Go to Buy only moves the ring to the shop's own button, and nothing presses, fills or sends on a shop's page", () => {
  const s = site();
  assert.equal(s.coreBuyTarget({ buy: ["add"], pay: ["checkout"] }), "add");
  assert.equal(s.coreBuyTarget({ buy: [], pay: ["checkout"] }), "checkout");
  assert.equal(s.coreBuyTarget({ buy: [], pay: [] }), null);
  assert.equal(s.coreBuys("Add to basket"), true);
  assert.equal(s.coreBuys("Proceed to checkout"), false);
  assert.equal(s.corePays("Proceed to checkout"), true);
  assert.equal(s.coreBuys("Buy now and get a free gift with every purchase this week only"), false, "a paragraph is no button");
  const js = read(SRC + "shop_window.js");
  const go = js.slice(js.indexOf("function goBuy()"), js.indexOf("function choose("));
  assert.match(go, /show\(el\);/);
  assert.match(go, /tell\("say:to-buy"\)/);
  for (const text of [js, read(SRC + "shop_site.js"), read(SRC + "shop_cookies.js")]) {
    assert.doesNotMatch(text, /\.click\(|\.submit\(|requestSubmit|dispatchEvent|\.value\s*=|fetch\(|XMLHttpRequest/, "never presses, submits, fills or sends");
  }
  // Start is Go to Buy only outside a text box (the keyboard's own Enter still goes to the box).
  assert.match(js, /if \(event\.key === "Enter" && !typing\(\)/);
  assert.match(read("../../../public/shop-bar.html"), /Go to Buy/);
});

test("item 9: the shop window looks for the game on the search page and Rust opens only a page of the shop's own site", () => {
  const js = read(SRC + "shop_window.js");
  assert.match(js, /tell\(`find:one:\$\{answer\.href\}`\)/);
  assert.match(js, /tell\(`find:many:\$\{answer\.count\}`\)/);
  assert.match(js, /tell\("find:none"\)/);
  assert.match(js, /Date\.now\(\) - began < 9000/, "it waits for the results instead of looking once");
  const rust = read(SRC + "shop_window.rs");
  assert.match(rust, /Found::One\(href\) if super::keyshops::shop_page\(href, &job\.shown\)/);
  assert.match(rust, /let _ = app\.emit_to\("main", "core-buy-note", line\);/);
});

test("item 10: the ad blocker is added by its plain address, then from a copy in LOCALAPPDATA, before the shop opens", () => {
  const rust = read(SRC + "shop_window.rs");
  assert.match(rust, /pub fn plain_path\(path: &str\) -> String/);
  assert.match(rust, /pub fn copy_addon\(from: &Path, local: &Path\)/);
  assert.match(rust, /pub fn copied\(name: &str\) -> bool \{ !name\.starts_with\('_'\) \|\| name == "_locales" \}/);
  assert.match(rust, /WebviewUrl::External\(blank\)/, "the window starts blank");
  assert.match(rust, /ad blocker running \(uBlock Origin Lite\), checked before the shop opened/);
  const cookies = read(SRC + "shop_cookies.js");
  assert.match(cookies, /#onetrust-banner-sdk/);
  assert.match(cookies, /opacity:0!important;pointer-events:none!important/);
  assert.doesNotMatch(cookies, /optIn|acceptAll|accept all/i, "never accepts");
});

test("drawing 69: the top line has the game, its price here, the four steps and Go to Buy, at the drawing's sizes", () => {
  const html = read("../../../public/shop-bar.html");
  for (const id of ["art", "game", "detail", "price", "steps", "go"]) assert.match(html, new RegExp(`id="${id}"`));
  const css = read("../../../public/shop-bar.css");
  assert.match(css, /--u: calc\(100vh \/ 128\)/);
  assert.match(css, /font-size: calc\(var\(--u\) \* 34\)/);
  assert.match(css, /font-size: calc\(var\(--u\) \* 46\)/);
  assert.match(css, /height: calc\(var\(--u\) \* 68\)/);
  assert.doesNotMatch(css, /transition:[^;]*(width|height|left|top)\b/, "transform and opacity only");
  assert.match(read(SRC + "shop_window.rs"), /const BAR_1080: f64 = 128\.0;/);
  assert.match(read(SRC + "buy.rs"), /"Steam key \\u\{b7\} \{cut\}% off"/);
});
