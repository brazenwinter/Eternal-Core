// Core 3.3.0 (board T25GameSettings): the Files rows say why when a store or the moment doesn't allow them.
import assert from "node:assert/strict";
import test from "node:test";
import { checkWhy, languageWhy, moveWhy } from "./fileRowRules.ts";

const free = { source: "steam", managed: false, inUse: false, downloading: false, moving: false };

test("a game that runs or is suspended isn't moved, checked or changed", () => {
  const now = { ...free, inUse: true };
  assert.equal(moveWhy(now, 2), "close_game");
  assert.equal(checkWhy(now, undefined), "close_game");
  assert.equal(languageWhy(now, true, 5), "close_game");
  assert.equal(languageWhy({ ...now, source: "epic", managed: true }, false, 5), null, "Epic's is only how it starts next time");
});

test("Steam closes for a move, so never with another game running or in Quick Resume", () => {
  assert.equal(moveWhy({ ...free, blocker: "Elden Ring" }, 2), "close_other");
  assert.equal(moveWhy({ ...free, source: "epic", managed: true, blocker: "Elden Ring" }, 2), null);
  assert.equal(checkWhy({ ...free, blocker: "Elden Ring" }, undefined), null, "a check doesn't close Steam");
});

test("where it can go decides", () => {
  assert.equal(moveWhy(free, 1), null);
  assert.equal(moveWhy(free, 0), "nowhere");
  assert.equal(moveWhy(free, undefined), "asking");
  assert.equal(moveWhy({ ...free, source: "gog", managed: true }, 0), null, "any folder will do");
  assert.equal(moveWhy({ ...free, source: "xbox" }, undefined), "store_moves");
  assert.equal(moveWhy({ ...free, source: "epic" }, null), "store_moves");
  assert.equal(moveWhy({ ...free, source: "gog" }, null, true), "permission");
  assert.equal(moveWhy({ ...free, moving: true }, 2), "moving");
});

test("checking: Steam always, Epic, GOG and Ubisoft when Aster can, the rest in their store", () => {
  assert.equal(checkWhy(free, undefined), null);
  assert.equal(checkWhy({ ...free, source: "epic", managed: true }, true), null);
  assert.equal(checkWhy({ ...free, source: "epic" }, false), "store_checks");
  assert.equal(checkWhy({ ...free, source: "xbox", inUse: true }, false), "store_checks");
  assert.equal(checkWhy({ ...free, source: "gog", managed: true, downloading: true }, true), "downloading");
});

test("a Steam game's language needs direct downloads", () => {
  assert.equal(languageWhy(free, false, 5), "needs_direct");
  assert.equal(languageWhy(free, true, 5), null);
  assert.equal(languageWhy(free, true, null), "one_language");
  assert.equal(languageWhy({ ...free, source: "ea" }, true, undefined), "store_language");
  assert.equal(languageWhy({ ...free, source: "gog", managed: true }, false, undefined), "asking");
});
