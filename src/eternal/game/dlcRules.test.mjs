// Core 3.3.0 (board T25Dlc): one DLC page for four stores, each row only what its store can really do.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { addOnDoes, comesTogether, knowsAccount, othersOf, ownedOf, withDirect } from "./dlcRules.ts";

const add = (id, owned, installed, more = {}) => ({ id, title: id, owned, installed, ...more });

test("an owned add-on installs from its row, an installed one has nothing to press", () => {
  for (const source of ["epic", "xbox", "gog"]) {
    assert.equal(addOnDoes(source, add("a", true, false), false), "install");
    assert.equal(addOnDoes(source, add("a", true, true), false), null);
    assert.equal(addOnDoes(source, add("a", true, false), true), null, "not while the game runs or downloads");
  }
});

test("one he doesn't own opens its store page, where there is one", () => {
  assert.equal(addOnDoes("gog", add("a", false, false, { storeUrl: "https://www.gog.com/x" }), false), "shop");
  assert.equal(addOnDoes("epic", add("a", false, false), false), null);
  assert.equal(addOnDoes("xbox", add("a", false, false), false), "shop");
  assert.equal(addOnDoes("xbox", add("a", null, false), false), null, "the Store hasn't answered yet");
});

test("owned and not owned, and GOG's all at once", () => {
  const list = [add("a", true, true), add("b", true, false), add("c", true, false), add("d", false, false), add("e", null, false)];
  assert.deepEqual(ownedOf(list).map((dlc) => dlc.id), ["a", "b", "c"]);
  assert.deepEqual(othersOf(list).map((dlc) => dlc.id), ["d", "e"]);
  assert.equal(comesTogether("gog", list), true);
  assert.equal(comesTogether("epic", list), false);
});

test("Steam with direct downloads: Core's prices, the sign-in's ownership", () => {
  const core = [{ appid: 1, name: "Erdtree", price: "$39.99", art: "x", owned: false, enabled: false }, { appid: 2, name: "Pack", price: "$4.99", art: "y", owned: false, enabled: false }];
  const all = withDirect(core, [add("1", true, false), add("7", true, true), add("9", false, false)]);
  assert.deepEqual(all.map((dlc) => [dlc.appid, dlc.owned, dlc.enabled]), [[1, true, false], [2, false, false], [7, true, true]]);
  assert.equal(all[1].price, "$4.99");
  assert.deepEqual(all.map((dlc) => dlc.direct === true), [true, true, true].map((_, at) => at !== 1));
});

test("a list of only what is on the PC never says what isn't owned", () => {
  assert.equal(knowsAccount([add("1", true, true)]), false);
  assert.equal(knowsAccount([]), false);
  assert.equal(knowsAccount([add("1", true, true), add("2", false, false)]), true);
});

test("one DLC page: the game's page opens Core's, never Aster's second list", () => {
  const details = readFileSync(new URL("../../views/Details.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(details, /setPickingDlc\(true\)/);
  assert.match(details, /openCoreGamePage\("dlc", game, "page"\)/);
});
