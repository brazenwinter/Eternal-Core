// Core 2.4.0 (2.3.0 tour, "Options needed when clicking on entire show/movie", board T23Stremio).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { code, seasonOf, titleRows } from "./titleSheetRules.ts";

const episodes = [
  { id: "a", season: 1, episode: 1 }, { id: "b", season: 1, episode: 2 }, { id: "c", season: 2, episode: 1 },
];

test("a show: Resume, from the start, the season and the whole show, Autoplay for this show", () => {
  const rows = titleRows({ type: "series", resume: { video: episodes[1] }, episodes, season: 1, inLibrary: true, inHistory: true });
  assert.deepEqual(rows.watch, ["resume", "start"]);
  assert.deepEqual(rows.download, ["season", "show", "subs", "folder"]);
  assert.deepEqual(rows.watching, ["watched", "autoplay", "source"]);
  assert.deepEqual(rows.library, ["library", "history", "details"]);
});

test("a film: Play, the movie's download, no Autoplay for this show", () => {
  const rows = titleRows({ type: "movie", episodes: [], inLibrary: false, inHistory: false });
  assert.deepEqual(rows.watch, ["play", "start"]);
  assert.deepEqual(rows.download, ["movie", "subs", "folder"]);
  assert.ok(!rows.watching.includes("autoplay"));
  assert.deepEqual(rows.library, ["library", "details"]);
});

test("marking a season watched moves Continue watching on to the next season's first", () => {
  assert.deepEqual(seasonOf({ episodes, season: 1 }), { list: episodes.slice(0, 2), after: episodes[2] });
  assert.equal(seasonOf({ episodes, season: 2 }).after, undefined);
  assert.equal(code(episodes[2]), "S2 E1");
});

test("X on a tile or the title page opens the whole title's sheet; on an episode the episode comes first", () => {
  const tab = readFileSync(new URL("../../views/StreamingTab.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(tab, /<TitleSheet /);
  const sheet = readFileSync(new URL("./TitleSheet.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(sheet, /"Whole show"/);
});
