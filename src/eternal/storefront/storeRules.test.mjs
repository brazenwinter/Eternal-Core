// Core 2.5.0: the one Store's rules (storeRules.ts): the L2/R2 turn, each store's sections, the deal carousel's picks and
// turns, the stat row, Buy and Get, the after-buy watch's end, Xbox's Owned/Played, and DLC lookups only on screen.
import assert from "node:assert/strict";
import test from "node:test";
import {
  DEAL_TURN_MS, OWNED_AFTER_CLOSE_MS, OWNED_EVERY_MS, SECTIONS, STORES, shownSections, ownedPollGoes, autoSlide, interleave, onScreen, sectionOr, showingLine,
  steamDealPicks, stepSlide, slideDelta, DEAL_SOURCE_LINES, storeActionFor, storeOr, storeStatCells, turnStore, watchOver, xboxMark,
} from "./storeRules.ts";

test("L2/R2 turn Coming up, Steam, Xbox, Epic, GOG and round again; EA, Battle.net and Ubisoft stay out", () => {
  // Core 3.4.0 (board M33Coming): Coming up is its own stop, first, beside the four stores.
  assert.deepEqual(STORES, ["coming", "steam", "xbox", "epic", "gog"]);
  assert.equal(turnStore("steam", 1), "xbox");
  assert.equal(turnStore("gog", 1), "coming");
  assert.equal(turnStore("steam", -1), "coming");
  assert.equal(storeOr("coming"), "coming");
  assert.equal(storeOr("ea"), "steam");
  assert.equal(storeOr("epic"), "epic");
});

test("each store has its own sections, and a remembered one only if the store has it", () => {
  assert.deepEqual(SECTIONS.steam.map((s) => s.id), ["featured", "deals", "new", "top", "wishlist", "categories"]);
  assert.deepEqual(SECTIONS.xbox.map((s) => s.label), ["Featured", "Game Pass", "Deals"]);
  assert.deepEqual(SECTIONS.epic.map((s) => s.label), ["Free this week", "Not on Steam", "Deals"]);
  assert.deepEqual(SECTIONS.gog.map((s) => s.label), ["Best sellers", "Deals", "Not on Steam"]);
  assert.equal(sectionOr("gog", "free"), "best");
  assert.equal(sectionOr("epic", "deals"), "deals");
  assert.equal(showingLine("xbox", "gamepass", 40), "[core] store: showing xbox/gamepass (40 games)");
});

test("deal of the day (3.0.0, L9): featured, special, top deal, one wishlist deal, owned out, five at most, each with its source", () => {
  const wishlist = [{ id: "w1", discount: 20 }, { id: "w2", discount: 60 }, { id: "w3", discount: 0 }, { id: "w4", discount: 90, owned: true }];
  const specials = [{ id: "d1", discount: 75, score: 8 }, { id: "d2", discount: 80, score: 5 }, { id: "w1", discount: 20, score: 9 },
    { id: "d3", discount: 40, score: 7 }, { id: "d4", discount: 30, score: 9 }];
  const featured = [{ id: "f1", discount: 35 }, { id: "f2", discount: 0 }, { id: "f3", discount: 50 }];
  const topDeals = [{ id: "t1", discount: 70 }, { id: "d1", discount: 75 }];
  const picks = steamDealPicks({ wishlist, specials, featured, topDeals });
  assert.deepEqual(picks.map((g) => [g.id, g.source]), [["f1", "featured"], ["d1", "special"], ["t1", "top"], ["w2", "wish"], ["f3", "featured"]]);
  assert.equal(picks.filter((g) => g.source === "wish").length, 1, "the wishlist has its own shelf: one slide at most");
  // In a sale the wishlist alone no longer fills it.
  const sale = steamDealPicks({ wishlist: [1, 2, 3, 4, 5, 6].map((n) => ({ id: `w${n}`, discount: 50 })), specials: [{ id: "s", discount: 30, score: 8 }] });
  assert.deepEqual(sale.map((g) => g.id), ["s", "w1"]);
  assert.equal(DEAL_SOURCE_LINES.top, "Top deal");
});

test("a game free to keep takes the last slide; nothing on sale falls back to Steam's own specials", () => {
  const featured = [1, 2, 3, 4, 5].map((n) => ({ id: `f${n}`, discount: 20 }));
  const picks = steamDealPicks({ featured, specials: [{ id: "free", discount: 100, score: 9 }] });
  assert.deepEqual(picks.map((g) => g.id), ["f1", "f2", "f3", "f4", "free"]);
  assert.equal(picks[4].source, "free");
  assert.deepEqual(steamDealPicks({ specials: [{ id: "a", discount: 10, score: 2 }] }).map((g) => g.id), ["a"]);
  assert.deepEqual(steamDealPicks({}), []);
  assert.deepEqual(interleave([[{ id: "p1" }, { id: "p2" }], [{ id: "d1" }]], 5).map((g) => g.id), ["p1", "d1", "p2"]);
});

test("the carousel wraps round with Left/Right and the 8 s turn, and the track takes the short way round", () => {
  assert.equal(stepSlide(0, -1, 5), 4);
  assert.equal(stepSlide(4, 1, 5), 0);
  assert.equal(stepSlide(2, 1, 5), 3);
  assert.equal(stepSlide(0, 1, 1), null);
  assert.equal(autoSlide(4, 5), 0);
  assert.equal(slideDelta(4, 0, 5), 1);
  assert.equal(slideDelta(0, 4, 5), -1);
  assert.equal(slideDelta(1, 3, 5), 2);
  assert.equal(DEAL_TURN_MS, 8000);
});

test("prices in the stat row: cheapest only when it beats Steam, DLC only when there is some, five at most", () => {
  const cells = storeStatCells({ steam: { price: "$19.99", amount: 19.99 }, cheapest: { price: "$14.49", amount: 14.49, shop: "Fanatical" },
    lowest: "$9.99", dlc: 0, hours: 11.4 });
  assert.deepEqual(cells, [
    { value: "$19.99", label: "Steam" }, { value: "$14.49", label: "Cheapest, Fanatical" }, { value: "$9.99", label: "Lowest ever" },
    { value: "11 h", label: "To beat" }]);
  const dearer = storeStatCells({ steam: { price: "$9.99", amount: 9.99 }, cheapest: { price: "$12.00", amount: 12, shop: "X" }, dlc: 3 });
  assert.deepEqual(dearer.map((c) => c.label), ["Steam", "DLC"]);
  const many = storeStatCells({ steam: { price: "$1", amount: 1, cut: 40 }, cheapest: { price: "$0.50", amount: 0.5, shop: "Y" }, lowest: "$0.40", dlc: 8, hours: 3, userScore: 91 });
  assert.equal(many.length, 5);
  assert.equal(many[0].label, "Steam · −40%");
  assert.deepEqual(storeStatCells({ free: true, steam: { price: "$9", amount: 9 } }).map((c) => c.value), ["Free"]);
});

test("a free game says Get; a priced one Buy", () => {
  assert.equal(storeActionFor({ price: "Free" }), "get");
  assert.equal(storeActionFor({ price: "$9.99" }), "buy");
  assert.equal(storeActionFor({}), "buy");
});

test("after buying, only time ends the watch: 10 s reads, 10 minutes after the window closes", () => {
  assert.equal(OWNED_EVERY_MS, 10_000);
  assert.equal(watchOver(5 * 60_000, 0, null), false); // window still open after 5 minutes
  assert.equal(watchOver(61 * 60_000, 0, null), true);  // an hour with the window never closed
  assert.equal(watchOver(OWNED_AFTER_CLOSE_MS, 0, 1000), false);
  assert.equal(watchOver(OWNED_AFTER_CLOSE_MS + 2000, 0, 1000), true);
});

test("Xbox: Owned only when bought or in the library; history alone reads Played", () => {
  assert.equal(xboxMark({ inLibrary: true, played: false }), "Owned");
  assert.equal(xboxMark({ inLibrary: false, storeSays: "owned", played: true }), "Owned");
  assert.equal(xboxMark({ inLibrary: false, storeSays: "pass", played: true }), "Played");
  assert.equal(xboxMark({ inLibrary: false, played: false }), null);
});

test("DLC lookups ask only for the tiles on screen", () => {
  assert.deepEqual(onScreen(30, 0), [0, 6]);
  assert.deepEqual(onScreen(30, 10), [9, 15]);
  assert.deepEqual(onScreen(30, 29), [24, 30]);
  assert.deepEqual(onScreen(3, 1), [0, 3]);
});

test("the deal carousel is centred on the screen (each side's own gutter), wraps, and drops the instruction line (3.0.0, L9)", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const css = read("./store.css");
  assert.match(css, /\.core-deal \{[^}]*margin: \.25rem calc\(-1 \* var\(--ui-gutter-end\)\) 0 calc\(-1 \* var\(--pad-x\)\)/);
  assert.match(css, /\.core-deal-card \{[^}]*transform: translate\(calc\(var\(--off, 0\)/, "cards move by transform only");
  const chrome = read("./StoreChrome.tsx");
  assert.doesNotMatch(chrome, /left and right · turns every 8 s/);
  assert.match(chrome, /\[-2, -1, 0, 1, 2\]\.map\(\(off\) => pos \+ off\)/, "a card on each side from the first slide");
  const page = read("./Storefront.tsx");
  assert.match(page, /store_deal_sources/);
  assert.match(page, /kicker: t\(DEAL_SOURCE_LINES\[source\]\)/);
});

test("a section with nothing hides, but never the first one or the one he is on (3.1.0, A7)", () => {
  const ids = (list) => list.map((s) => s.id);
  assert.deepEqual(ids(shownSections(SECTIONS.epic, new Set(), "free")), ["free", "notOnSteam", "deals"]);
  assert.deepEqual(ids(shownSections(SECTIONS.epic, new Set(["notOnSteam", "free"]), "free")), ["free", "deals"]);
  assert.deepEqual(ids(shownSections(SECTIONS.epic, new Set(["deals"]), "deals")), ["free", "notOnSteam", "deals"]);
  assert.deepEqual(ids(shownSections(SECTIONS.gog, new Set(["deals", "notOnSteam"]), "best")), ["best"]);
});

test("the owned check rests off the Store once every buying window has closed (3.1.0, A8)", () => {
  assert.equal(ownedPollGoes(true, false), true);
  assert.equal(ownedPollGoes(false, true), true);
  assert.equal(ownedPollGoes(false, false), false);
});

test("the key prompt shows only the key's last four, and Steam's own page takes the key in its field (3.2.0, B2)", async () => {
  const { maskKey, KEY_STEP } = await import("./storeRules.ts");
  assert.equal(maskKey("AAAAA-BBBBB-C7QX4"), "\u2022\u2022\u2022\u2022\u2022-\u2022\u2022\u2022\u2022\u2022-\u20227QX4");
  assert.equal(maskKey("aaaaa-bbbbb-ccccc-ddddd-e7qx4").split("-").length, 5);
  assert.ok(!maskKey("AAAAA-BBBBB-CCCCC").includes("AAAAA"));
  assert.equal(maskKey(""), "");
  assert.match(KEY_STEP.line, /in its field/);
  const { readFileSync } = await import("node:fs");
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const rust = read("../../../src-tauri/src/eternal/store_window.rs");
  assert.ok(!/append_pair\("key"/.test(rust), "the key never goes in the page's address");
  const js = read("../../../src-tauri/src/eternal/store_registerkey.js");
  assert.ok(!/accept_ssa|register_btn|\.click\(\)/.test(js), "Core never ticks Steam's agreement or presses Continue");
  assert.match(js, /Core won't try again/);
  const sheet = read("./BuySheet.tsx");
  assert.ok(!/console\.(log|info|warn)\([^)]*key/i.test(sheet), "the key is never logged");
});
