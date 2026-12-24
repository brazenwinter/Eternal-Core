// Run with: node --experimental-strip-types --test src/eternal/home/continueRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { artLine, artSourceOf, continueArt, continueList, knownMetas, leftText, progressOf, shelfLabel, stageLift } from "./continueRules.ts";

const meta = (id, type = "series") => ({ id, type, name: id.toUpperCase() });

test("Continue watching: newest first, one per title, finished ones left out", () => {
  const history = [
    { meta: meta("a"), videoId: "a:1:2", videoTitle: "S1 E2", position: 600, duration: 2400, updated: 100 },
    { meta: meta("b", "movie"), videoId: "b", videoTitle: "B", position: 5900, duration: 6000, updated: 300 },
    { meta: meta("a"), videoId: "a:1:1", videoTitle: "S1 E1", position: 10, duration: 2400, updated: 50 },
  ];
  const account = [
    { id: "c", type: "movie", name: "C", videoId: "c", position: 1200, duration: 6000, lastWatched: new Date(200).toISOString() },
    { id: "d", type: "movie", name: "D", videoId: "d", position: 5998, duration: 6000, lastWatched: new Date(400).toISOString() },
    { id: "e", type: "movie", name: "E" },
  ];
  const list = continueList(history, account);
  assert.deepEqual(list.map((entry) => entry.meta.id), ["c", "a"]);
  assert.equal(list[1].videoId, "a:1:2");
  assert.equal(continueList(history, account, 1).length, 1);
  assert.deepEqual(continueList([], []), []);
});

test("time left and progress", () => {
  assert.deepEqual(leftText({ position: 600, duration: 2400 }), { h: 0, m: 30 });
  assert.deepEqual(leftText({ position: 0, duration: 3900 }), { h: 1, m: 5 });
  assert.equal(progressOf({ position: 600, duration: 2400 }), 0.25);
  assert.equal(progressOf({ position: 5, duration: 0 }), 0);
});

test("Home's own row: Quick Resume for a suspended game, no label otherwise (2.5.0)", () => {
  assert.equal(shelfLabel(true), "Quick Resume");
  assert.equal(shelfLabel(false), null);
});

// 3.0.0 (2.5.0 tour, review L3): back to 2.4.0's Continue watching: a peek at rest, Holiday picks first, the row rises
// from the bottom and sinks back, and Home's shelf and hero never move for it.
test("Continue watching is 2.4.0's again (3.0.0)", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const home = read("../../views/Home.tsx");
  assert.match(home, /return corePicksDown\(\) \|\| coreContinueDown\(\) \|\| "edge";/);
  const css = read("./continue.css");
  assert.match(css, /\.core-cw-peek \{ position: fixed;[^}]*right: 4\.5rem; bottom: (?:1\.4rem|calc\(1\.4rem \+ var\(--core-np-strip-room, 0rem\)\));/);
  assert.match(css, /@keyframes core-cw-rise/);
  assert.match(css, /@keyframes core-cw-sink/);
  assert.doesNotMatch(css, /core-home-cw|--home-shelf-bottom/, "2.5.0's always-on layout stays gone");
  const row = read("./continueWatching.tsx");
  assert.match(row, /className="core-cw-peek"/);
  assert.match(row, /case "up": return close\(\);/);
  assert.match(read("../motion/canon.tsx"), /case "down": if \(!repeat && coreContinueDown\(\)\) \{ close\(\); return; \} return "edge";/);
});

// 3.1.0 (3.0.0 tour H1, board Tour30Home): the row rose over the shelf and cut the games. Now Home's art, hero and shelf
// slide up together by the row's height while it is up, so the shelf ends where the row starts.
test("Continue watching lifts Home's stage instead of covering the games (3.1.0 H1)", () => {
  assert.equal(stageLift({ rowHeight: 333, rowBottom: 0, shelfBottom: 44 }), 289);
  assert.equal(stageLift({ rowHeight: 333, rowBottom: 92, shelfBottom: 92 }), 333);
  assert.equal(stageLift({ rowHeight: 20, rowBottom: 0, shelfBottom: 44 }), 0);
  assert.equal(stageLift({ rowHeight: NaN, rowBottom: 0, shelfBottom: 44 }), 0);
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const css = read("./continue.css");
  assert.match(css, /:root\.core-cw-up:not\(\.core-aster-mode\) \.home > :is\(\.hero-layer, \.shelf\)/);
  assert.match(css, /translate: 0 calc\(-1 \* var\(--core-cw-lift, 0px\)\)/);
  assert.match(css, /translate var\(--core-dur-3\) var\(--core-ease-std\)/);
  assert.ok(!css.includes(":has("), "no :has()");
  const row = read("./continueWatching.tsx");
  assert.match(row, /root\.classList\.add\("core-cw-up"\)/);
  assert.match(row, /\[core:home\] continue watching up: Home's stage lifted/);
});

// 3.1.0 (his words, 23 Dec: "The main problem with continue watching was the artwork getting cut off"). His photo IMG_9560:
// Into the Spider-Verse and The Falcon and the Winter Soldier came from his Stremio account with their portrait posters only
// (Cinemeta's poster/small), and the 16:9 tile cropped them to their middle third.
const SPIDER = { id: "tt4633694", type: "movie", name: "Spider-Man: Into the Spider-Verse", poster: "https://images.metahub.space/poster/small/tt4633694/img" };
const FALCON = { id: "tt9208876", type: "series", name: "The Falcon and the Winter Soldier", poster: "https://images.metahub.space/poster/small/tt9208876/img" };

test("continue art: an account title with only a poster gets Cinemeta's wide background first, its poster only whole", () => {
  const art = continueArt({ meta: SPIDER, videoId: "tt4633694" });
  assert.deepEqual(art.wide, [{ src: "https://images.metahub.space/background/medium/tt4633694/img", source: "background-cinemeta" }]);
  assert.equal(art.poster, SPIDER.poster, "the poster is kept to show whole if no wide art loads");
  assert.ok(!art.wide.some((pick) => pick.src === SPIDER.poster), "a portrait poster is never a wide candidate");
});

test("continue art: a series episode shows that episode's thumbnail first, then the show's background", () => {
  const meta = { ...FALCON, background: "https://images.metahub.space/background/medium/tt9208876/img",
    videos: [{ id: "tt9208876:1:3", thumbnail: "https://episodes.metahub.space/tt9208876/1/3/w780.jpg" }] };
  const art = continueArt({ meta, videoId: "tt9208876:1:3" });
  assert.deepEqual(art.wide.map((pick) => pick.source), ["episode", "background"], "the derived address equals the given one, so it is tried once");
  // Account-only (poster only, no episodes): the episode thumbnail and background come from Cinemeta's own addresses.
  const bare = continueArt({ meta: FALCON, videoId: "tt9208876:1:2" });
  assert.deepEqual(bare.wide, [
    { src: "https://episodes.metahub.space/tt9208876/1/2/w780.jpg", source: "episode-cinemeta" },
    { src: "https://images.metahub.space/background/medium/tt9208876/img", source: "background-cinemeta" },
  ]);
});

test("continue art: what this PC knows of a title fills in for the account's poster-only entry", () => {
  const history = { ...FALCON, background: "https://example.org/falcon-wide.jpg", videos: [{ id: "tt9208876:1:1", thumbnail: "https://example.org/e1.jpg" }] };
  const known = knownMetas([{ ...FALCON }, history, null, { id: "x" }])["series:tt9208876"];
  assert.equal(known.background, "https://example.org/falcon-wide.jpg");
  const art = continueArt({ meta: FALCON, videoId: "tt9208876:1:1" }, known);
  assert.deepEqual(art.wide.map((pick) => pick.source), ["episode", "episode-cinemeta", "background-known", "background-cinemeta"]);
  assert.equal(art.wide[0].src, "https://example.org/e1.jpg");
});

test("continue art: a landscape poster counts as wide; a non-IMDb title with no art has only its poster; junk is skipped", () => {
  const wide = continueArt({ meta: { id: "kitsu:1", type: "movie", name: "W", poster: "https://example.org/w.jpg", posterShape: "landscape" }, videoId: "kitsu:1" });
  assert.deepEqual(wide, { wide: [{ src: "https://example.org/w.jpg", source: "landscape" }], poster: null });
  const tall = continueArt({ meta: { id: "kitsu:2", type: "movie", name: "T", poster: "https://example.org/t.jpg", background: "javascript:alert(1)" }, videoId: "kitsu:2" });
  assert.deepEqual(tall, { wide: [], poster: "https://example.org/t.jpg" });
  assert.deepEqual(continueArt({ meta: { id: "x", type: "movie", name: "X" }, videoId: "x" }), { wide: [], poster: null });
});

test("continue art: which source showed, and its log line", () => {
  const art = continueArt({ meta: SPIDER, videoId: "tt4633694" });
  assert.equal(artSourceOf(art.wide, "https://images.metahub.space/background/medium/tt4633694/img"), "background-cinemeta");
  assert.equal(artLine("Spider-Man: Into the Spider-Verse", "poster"), "[core:home] continue art: Spider-Man: Into the Spider-Verse poster");
});

test("continue art: the tile never crops a poster (3.1.0)", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const row = read("./continueWatching.tsx");
  assert.doesNotMatch(row, /srcs=\{\[entry\.meta\.background, entry\.meta\.poster\]/, "3.0.0's background-then-poster crop is gone");
  assert.match(row, /requireShape="landscape"/);
  assert.match(row, /className="core-cw-art-poster"/);
  const css = read("./continue.css");
  assert.match(css, /img\.core-cw-art-poster \{[^}]*object-fit: contain;/);
  assert.match(css, /img\.core-cw-art-wide \{ object-position: 50% 22%; \}/);
});
