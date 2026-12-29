import assert from "node:assert/strict";
import test from "node:test";
import { directOrder, downloadPick, nextChoice, notDirect, seasonEpisodes, subtitleChoices } from "./downloadRules.ts";

const ways = [
  { direct: false, height: 2160 },                       // a torrent: never offered
  { direct: true, height: 1080, sizeBytes: 2.1e9 },
  { direct: true, height: 2160, sizeBytes: 14e9 },
  { direct: true, height: 1080, sizeBytes: 1.9e9 },
  { direct: true, height: 720, sizeBytes: 0.8e9, rank: 1 },
];

test("direct links only, best picture first, the smaller file on a tie", () => {
  assert.deepEqual(directOrder(ways), [2, 3, 1, 4]);
  assert.equal(notDirect(ways), 1);
});

test("the best match downloads when it's a direct link, else the best direct one", () => {
  assert.equal(downloadPick(ways, 1), 1);
  assert.equal(downloadPick(ways, 0), 2);
  assert.equal(downloadPick(ways, -1), 2);
  assert.equal(downloadPick([{ direct: false }], 0), -1);
});

test("a season download takes the rest of the season, or all of it", () => {
  const season = [{ id: "e1" }, { id: "e2" }, { id: "e3" }];
  assert.deepEqual(seasonEpisodes(season, "e2", "rest").map((v) => v.id), ["e2", "e3"]);
  assert.deepEqual(seasonEpisodes(season, "e2", "all").map((v) => v.id), ["e1", "e2", "e3"]);
  assert.deepEqual(seasonEpisodes(season, "gone", "rest").map((v) => v.id), ["e1", "e2", "e3"]);
});

test("subtitle choices start with Off and name each language once; values go round", () => {
  assert.deepEqual(subtitleChoices(["en", "es", "en", ""]), ["off", "en", "es"]);
  assert.equal(nextChoice(["off", "en", "es"], "es"), "off");
  assert.equal(nextChoice(["off", "en"], "missing"), "off");
});

test("3.4.0 (N1311): a way that played an error clip today goes last", () => {
  const marked = ways.map((way, index) => index === 2 ? { ...way, failed: true } : way);
  assert.deepEqual(directOrder(marked), [3, 1, 4, 2]);
  assert.equal(downloadPick(marked, -1), 3);
});
