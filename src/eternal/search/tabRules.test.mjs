// Core 3.5.0 (3.4.0 tour note 6, drawing 54 T34Search): every Search tab opens on its own things, a panel says more about
// the one you're on, and L2/R2 change tabs, also while the keyboard is up.
// Run with: node --test src/eternal/search/tabRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { gameRows, jarvisTries, lastUsedApps, nothingLine, notStarted, playedWhen, SETTINGS_FIRST, sizeText, stepTab } from "./tabRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const when = { today: "Today", yesterday: "Yesterday", lastWeek: "Last week", weeks: "{n} weeks ago", days };
const rowWords = { played: "Played", achievements: "Achievements", toFinish: "To finish", hours: "{n} h", minutes: "{n} min", last: "last {when}",
  of: "{n} of {total}", left: "About {n} h left", done: "Main story done", ...when };

test("Not started yet: installed games never played, newest install first, no apps, tools or hidden games", () => {
  const games = [
    { id: "a", name: "Played", installed: true, lastPlayed: 100 },
    { id: "b", name: "Old install", installed: true, installedAt: 10 },
    { id: "c", name: "New install", installed: true, installedAt: 20 },
    { id: "d", name: "Not here", installed: false },
    { id: "e", name: "An app", installed: true, kind: "app" },
    { id: "f", name: "Hidden", installed: true, hidden: true },
    { id: "g", name: "Lossless Scaling", installed: true },
    { id: "h", name: "Some minutes", installed: true, playtimeMinutes: 5 },
  ];
  const out = notStarted(games, (game) => game.kind !== "app", (game) => game.name === "Lossless Scaling");
  assert.deepEqual(out.map((game) => game.id), ["c", "b"]);
});

test("Apps: last used first, then by name", () => {
  const out = lastUsedApps([{ id: "1", name: "Zed", lastPlayed: 5 }, { id: "2", name: "Alpha" }, { id: "3", name: "Beta", lastPlayed: 9 }, { id: "4", name: "Gone", hidden: true }]);
  assert.deepEqual(out.map((app) => app.id), ["3", "1", "2"]);
});

test("L2 and R2 step one tab and stop at either end", () => {
  const tabs = ["all", "games", "apps", "jarvis"];
  assert.equal(stepTab(tabs, "games", 1), "apps");
  assert.equal(stepTab(tabs, "games", -1), "all");
  assert.equal(stepTab(tabs, "all", -1), null);
  assert.equal(stepTab(tabs, "jarvis", 1), null);
});

test("Nothing found: each tab says so in its own words", () => {
  assert.equal(nothingLine("games", " zelda ").text, "No games match «{query}».");
  assert.equal(nothingLine("games", " zelda ").query, "zelda");
  assert.equal(nothingLine("watch", "x").text, "No films or shows match «{query}».");
  assert.equal(nothingLine("whatever", "x").text, "Nothing matches «{query}».");
});

test("Panel facts: size, played, achievements, time left", () => {
  assert.equal(sizeText(62 * 1024 ** 3), "62 GB");
  assert.equal(sizeText(1.5 * 1024 ** 3), "1.5 GB");
  assert.equal(sizeText(300 * 1024 ** 2), "300 MB");
  assert.equal(sizeText(null), "");
  const now = new Date(2027, 0, 9, 21, 41).getTime();
  const yesterday = new Date(2027, 0, 8, 20, 0).getTime() / 1000;
  assert.equal(playedWhen(yesterday, now, when), "Yesterday");
  assert.equal(playedWhen(new Date(2027, 0, 5, 12).getTime(), now, when), "Tuesday");
  assert.equal(playedWhen(new Date(2026, 11, 30, 12).getTime(), now, when), "Last week");
  assert.equal(playedWhen(new Date(2026, 11, 1, 12).getTime(), now, when), "5 weeks ago");
  const rows = gameRows({ id: "g", name: "Ember Reach", playtimeMinutes: 2460, lastPlayed: yesterday, achievements: { unlocked: 31, total: 48 } }, 50, now, rowWords);
  assert.deepEqual(rows, [
    { label: "Played", value: "41 h, last yesterday" },
    { label: "Achievements", value: "31 of 48", good: false },
    { label: "To finish", value: "About 9 h left" },
  ]);
  assert.deepEqual(gameRows({ id: "n", name: "New" }, 0, now, rowWords), [], "a game never played shows no made-up facts");
  assert.equal(gameRows({ id: "d", name: "Done", playtimeMinutes: 3000 }, 20, now, rowWords).at(-1).value, "Main story done");
});

test("Jarvis's questions are ones it answers, and Settings opens on rows that exist", () => {
  assert.deepEqual(jarvisTries("Ember Reach", ["something short", "under 10 hours"]), ["something short", "under 10 hours", "Ember Reach"]);
  assert.deepEqual(jarvisTries(null, ["short"]), ["short"]);
  const sources = read("./sources.ts");
  for (const label of SETTINGS_FIRST) assert.ok(sources.includes(`["${label}",`), `${label} is a row in SETTINGS`);
});

test("Search wires the first pages, the panel and L2/R2 while typing", () => {
  const search = read("./CoreSearch.tsx");
  assert.match(search, /useMeanings\("screen", \{ subTabs: \(direction\) => stepGroup\(direction < 0 \? -1 : 1\) \}, Layer\.overlay \+ 2, open && !picked && !voice\.listening\)/,
    "L2/R2 reach Search above the keys (Layer.overlay + 1), through the controls map");
  assert.match(search, /group === "all" \? emptyView\(\) : firstView\(group\)/);
  assert.match(search, /panelFor\(findItem\(focusKey\)/);
  assert.match(search, /nothingLine\(group, query\)/);
  const css = read("./core-search.css");
  assert.match(css, /\.core-sx-split\.has-panel \{ grid-template-columns: minmax\(0, 1fr\) 32\.5rem; \}/);
  assert.doesNotMatch(css.slice(css.indexOf("3.5.0 (3.4.0 tour note 6")), /:has\(/);
});
