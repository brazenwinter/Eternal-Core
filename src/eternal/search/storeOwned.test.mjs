// Core 3.0.0 (B6): Store search keeps games he owns, marked Owned, as the library's copy (A opens his game page).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ownedDetail, storeSearchList } from "./storeOwned.ts";

const game = (id, name, extra = {}) => ({ id, source: id.split(":")[0], sourceId: id.split(":")[1], name, art: { cover: [], hero: [], icon: [], logo: [] },
  playtimeMinutes: 0, favorite: false, hidden: false, installed: false, ...extra });

test("owned matches come first as the library copy, store answers he owns are swapped, the rest keep their price line", () => {
  const library = [game("steam:1", "Ember Reach", { playtimeMinutes: 372, installed: true }), game("steam:9", "Quiet Orbit"),
    game("custom:2", "Ember Tool", { kind: "app" })];
  const stores = [game("steam:1", "Ember Reach", { price: "$29.99" }), game("steam:3", "Emberline Tactics", { price: "$13.99", discount: 30 })];
  const list = storeSearchList("ember", library, stores);
  assert.deepEqual(list.map((hit) => [hit.game.id, hit.owned]), [["steam:1", true], ["steam:3", false]]);
  assert.equal(list[0].game, library[0], "A opens the library's own copy");
  assert.equal(list[0].detail, "In your library · 6.2 hours played");
  assert.equal(list[1].detail, "Steam · −30%");
});

test("an owned game the store's search missed still shows; hidden games and apps don't", () => {
  const library = [game("xbox:5", "Lanterns and Embers"), game("steam:6", "Ember Secret", { hidden: true })];
  const list = storeSearchList("embers", library, []);
  assert.deepEqual(list.map((hit) => hit.game.id), ["xbox:5"]);
  assert.equal(ownedDetail(library[0]), "In your library · Not installed");
});

test("the search draws Owned in place of the price, and the old filter that dropped owned games is gone", () => {
  const sources = readFileSync(new URL("./sources.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.doesNotMatch(sources, /!owned\.has\(game\.id\)/);
  assert.match(sources, /storeSearchList\(/);
  const view = readFileSync(new URL("./CoreSearch.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(view, /found\.owned && t\("Owned"\)/);
});
