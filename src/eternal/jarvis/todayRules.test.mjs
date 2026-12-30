// Run with: node --test src/eternal/jarvis/todayRules.test.mjs
// Core 3.2.0 (board M32Jarvis): the three new Today cards and Not this one.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { addNotThis, closeToFinishing, storyLeft, dayPart, durationWords, episodeOf, finishKey, finishLine, leftWords, lowDrive, NOT_THIS_KEEP, pcCard, pcKey, pcNeeds,
  watchKey, watchNext } from "./todayRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const NOW = 1_798_131_600; // 24 Dec 2026
const DAY = 86_400;

const entry = (id, videoId, more = {}) => ({ meta: { id, type: videoId.includes(":") ? "series" : "movie", name: id }, videoId, title: id, position: 600, duration: 2880, updated: 1, ...more });

test("Watch next: the newest half-watched title, unless he said Not this one", () => {
  const list = [entry("Harbor Lights", "tt1:2:4"), entry("A Film", "tt2")];
  assert.equal(watchNext(list, [])?.meta.id, "Harbor Lights");
  assert.equal(watchNext(list, [watchKey(list[0])])?.meta.id, "A Film");
  assert.equal(watchNext(list, list.map(watchKey)), null);
  assert.equal(watchNext([], []), null);
  assert.deepEqual(episodeOf("tt0903747:2:4"), { season: 2, episode: 4 });
  assert.equal(episodeOf("tt0903747"), null);
  assert.equal(durationWords(48), "48 min");
  assert.equal(durationWords(65), "1 h 5 min");
  assert.equal(durationWords(120), "2 h");
});

const game = (id, played, more = {}) => ({ id, name: id, playtimeMinutes: played, lastPlayed: NOW - DAY, achievements: null, ...more });

test("Close to finishing (3.4.0, tour 22): only from story achievements or his own answer, never hours", () => {
  const story = (done, left, ending = false) => [
    ...Array.from({ length: done }, (_, i) => ({ name: `Chapter ${i + 1}`, description: "Finish the chapter", unlocked: true })),
    ...Array.from({ length: left }, (_, i) => ({ name: `Chapter ${done + i + 1}`, description: "Finish the chapter", unlocked: false })),
    { name: "Credits", description: "Complete the story", unlocked: ending },
    { name: "Collector", description: "Find every relic", unlocked: false },
  ];
  assert.deepEqual(storyLeft(story(8, 1)), { left: 2, done: 8, total: 10 });
  assert.equal(storyLeft(story(8, 1, true)), null, "an ending unlocked: done, not close");
  assert.equal(storyLeft(story(2, 6)), null, "under 60 % of the story");
  assert.equal(storyLeft([{ name: "Collector", unlocked: true }]), null);
  const lists = { glasswing: story(8, 1), ember: story(9, 0), persona: null, said: null };
  const games = [
    game("glasswing", 550, { achievements: { unlocked: 17, total: 20, percent: 85 } }),
    game("ember", 2200),
    game("persona", 3000), // long play time, no story achievements, no answer: never "close"
    game("said", 100),
    game("old", 560, { lastPlayed: NOW - 200 * DAY }),
  ];
  const picks = closeToFinishing(games, (g) => storyLeft(lists[g.id]), NOW, [], () => false, [finishKey({ id: "said" })]);
  assert.deepEqual(picks.map((pick) => pick.game.id), ["ember", "glasswing", "said"]);
  assert.equal(finishLine(picks[0]), "The last story achievement to go");
  assert.equal(finishLine(picks[1]), "2 story achievements to go · 3 trophies to go");
  assert.equal(finishLine(picks[2]), "You said you're near the end");
  assert.ok(!/\bh\b|hour|min/.test(picks.map(finishLine).join(" ")), "no hours or minutes");
  assert.deepEqual(closeToFinishing(games, (g) => storyLeft(lists[g.id]), NOW, [finishKey(games[1])]).map((pick) => pick.game.id), ["glasswing"]);
  assert.deepEqual(closeToFinishing(games, (g) => storyLeft(lists[g.id]), NOW, [], (g) => g.id === "ember").map((pick) => pick.game.id), ["glasswing"]);
  assert.equal(leftWords({ storyLeft: null, saidSo: true }), "You said you're near the end");
});

const row = (id, state, more = {}) => ({ id, title: id, detail: `${id} detail`, state, fixLabel: null, ...more });

test("Your PC needs: Health's problems first (bad, then warn), a full drive, and Nothing at all when all is well", () => {
  const rows = [row("clock", "warn", { fixLabel: "Sync now" }), row("steam-signin", "bad"), row("hdr", "ok"), row("romm", "unknown")];
  const drives = [{ root: "D:\\", name: "Games", freeBytes: 20e9, totalBytes: 2e12 }, { root: "C:\\", name: "Windows", freeBytes: 412e9, totalBytes: 1e12 }];
  const { needs, fine } = pcNeeds(rows, drives, []);
  assert.deepEqual(needs.map((need) => need.id), ["steam-signin", "clock", "drive:D:\\"]);
  assert.equal(needs[1].fixLabel, "Sync now");
  assert.deepEqual(fine.map((item) => item.detail), ["412 GB free"]);
  assert.equal(pcCard(needs).value, "3 things");
  assert.equal(pcCard(needs).ok, false);
  assert.deepEqual(pcCard([]), { value: "Nothing at all", detail: "Everything is up to date", ok: true });
  assert.equal(pcCard(needs.slice(0, 1)).value, "1 thing");
  // Not this one hides that problem, with that detail: a new one still shows.
  assert.deepEqual(pcNeeds(rows, drives, [pcKey(needs[0])]).needs.map((need) => need.id), ["clock", "drive:D:\\"]);
  assert.equal(lowDrive({ root: "E:\\", name: "", freeBytes: 300e9, totalBytes: 4e12 }), false); // 7.5 % of a big drive is still plenty
  assert.equal(lowDrive({ root: "E:\\", name: "", freeBytes: 30e9, totalBytes: 500e9 }), true);
  assert.equal(lowDrive({ root: "E:\\", name: "", freeBytes: null, totalBytes: null }), false);
});

test("Not this one keeps a short list, newest last, never twice", () => {
  assert.deepEqual(addNotThis(["a", "b"], "a"), ["b", "a"]);
  assert.deepEqual(addNotThis(undefined, "x"), ["x"]);
  const long = Array.from({ length: NOT_THIS_KEEP + 5 }, (_, index) => `k${index}`);
  const kept = addNotThis(long, "new");
  assert.equal(kept.length, NOT_THIS_KEEP);
  assert.equal(kept.at(-1), "new");
});

test("the briefing's heading follows his day", () => {
  assert.equal(dayPart(9), "Your morning");
  assert.equal(dayPart(14), "Your afternoon");
  assert.equal(dayPart(21), "Your evening");
  assert.equal(dayPart(2), "Your night");
});

test("the cards are on Today: X is the card's Options with Not this one; A on Your PC needs opens its sheet; logs are [core:home]", () => {
  const cards = read("./todayCards.tsx");
  assert.match(cards, /label: t\("Not this one"\)/);
  assert.match(cards, /t\("What your PC needs"\)/);
  assert.match(cards, /t\(pcPromise\(needs\)\)/); // Core 4.0.0 (tour 5): the line never promises a press Core can't do
  for (const line of cards.split("\n").filter((text) => text.includes("api.log("))) assert.match(line, /\[core:home\]/);
  assert.ok(!cards.includes("\u2014"));
  const tab = read("./JarvisTab.tsx");
  assert.match(tab, /useNewTodayCards\(active, openPc\)/);
  assert.match(tab, /<PcNeedsSheet open=\{active && pcOpen\}/);
  assert.match(tab, /if \(card\?\.sheet\) rows\(card\.sheet\.rows, \{ title: card\.sheet\.title, context: card\.sheet\.context \}\)/);
  const css = read("./hub.css");
  assert.match(css, /\.core-hub-value-art::after \{[^}]*linear-gradient\(90deg, rgb\(0 0 0 \/ \.86\), rgb\(0 0 0 \/ \.35\)\)/);
  assert.match(css, /\.core-hub-value > \.core-hub-cap \{[^}]*color: #9be9f2/);
});
