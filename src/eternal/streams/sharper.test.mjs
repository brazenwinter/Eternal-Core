// Run with: node --test src/eternal/streams/sharper.test.mjs
// Core 3.4.0 (M34Sharper): Core's pick for Stremio, the drawing's table row by row.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { animeKind, ANIME4K_FILES, pickPicture, rememberChoice, showKey } from "./sharperRules.ts";

const hd = { width: 1920, height: 1080, gamma: "bt.1886", primaries: "bt.709" };
test("what gets what", () => {
  assert.equal(pickPicture("auto", "anime", hd, false), "anime4k", "1080p anime: Anime4K");
  assert.equal(pickPicture("auto", "no", hd, false), "high", "shows and films below 4K: High");
  assert.equal(pickPicture("auto", "anime", { width: 720, height: 480 }, false), "high", "old or DVD quality anime: High");
  assert.equal(pickPicture("auto", "anime", { width: 3840, height: 2160 }, false), "left", "4K: left alone");
  assert.equal(pickPicture("anime", "anime", { ...hd, gamma: "pq" }, false), "left", "anything in HDR: left alone, whatever is chosen");
  assert.equal(pickPicture("auto", "unsure", hd, false), "high", "not sure: High");
  assert.equal(pickPicture("auto", "anime", hd, true), "balanced", "picture in picture stays on Balanced");
  assert.equal(pickPicture("balanced", "anime", hd, false), "balanced", "a choice wins");
  assert.equal(pickPicture("auto", "anime", null, false), "left", "no picture yet: nothing touched");
});

test("anime is known from the add-on's ids and genres, and unsure otherwise", () => {
  assert.equal(animeKind({ id: "kitsu:1376" }), "anime");
  assert.equal(animeKind({ id: "tt1" }, "mal:20:1"), "anime");
  assert.equal(animeKind({ id: "tt1", genres: ["Action", "Anime"] }), "anime");
  assert.equal(animeKind({ id: "tt1", genres: ["Animation"], country: "Japan" }), "anime");
  assert.equal(animeKind({ id: "tt1", genres: ["Animation", "Family"], country: "USA" }), "unsure");
  assert.equal(animeKind({ id: "tt1", genres: ["Drama"] }), "no");
  assert.equal(animeKind(undefined), "unsure");
});

test("a choice is remembered per show, Core picks is the default, and the list stays bounded", () => {
  assert.equal(showKey({ id: "tt0388629" }, "tt0388629:1:2"), "tt0388629");
  assert.equal(showKey(undefined, "tt0388629:1:2"), "tt0388629");
  assert.equal(showKey(undefined, "kitsu:12:3"), "kitsu:12");
  assert.deepEqual(rememberChoice({ a: "high" }, "a", "auto"), {});
  const many = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`s${i}`, "high"]));
  assert.deepEqual(Object.keys(rememberChoice(many, "new", "anime", 3)), ["s3", "s4", "new"]);
});

test("the shaders Core ships are the six it asks for, under MIT, and the player hook is one line", () => {
  for (const file of ANIME4K_FILES) assert.ok(readFileSync(new URL(`../../../src-tauri/resources/Anime4K/${file}`, import.meta.url), "utf8").match(/MIT License|public domain/));
  const rust = readFileSync(new URL("../../../src-tauri/src/eternal/sharper.rs", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  for (const file of ANIME4K_FILES) assert.ok(rust.includes(`"${file}"`), file);
  const player = readFileSync(new URL("../../views/MpvPlayback.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.equal(player.match(/usePicturePick\(/g)?.length, 1);
  assert.ok(readFileSync(new URL("../../../CREDITS.md", import.meta.url), "utf8").includes("Anime4K"));
});
