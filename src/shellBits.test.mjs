// Core 2.2.0 shell: time to beat for multiplayer-only games, the download bar under the clock, Activities' five rows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { beatGoal, multiplayerHours, storyLengths } from "./eternal/game/beatRules.ts";
import { clockBar } from "./eternal/shell/clockProgressRules.ts";

test("a multiplayer-only game shows no story lengths, and its multiplayer hours only in Options", () => {
  const cs2 = { main: 0, extras: 0, completionist: 0, multiplayer: 500, multiplayerOnly: true };
  assert.deepEqual(storyLengths(cs2), []);
  assert.equal(beatGoal(cs2, 12), null, "the page keeps Aster's own Played figure");
  assert.equal(multiplayerHours(cs2), 500);
  const stray = { main: 10, extras: 20, completionist: 0, multiplayer: 500, multiplayerOnly: true };
  assert.deepEqual(storyLengths(stray), [], "stray story submissions stay out");
  const hades = { main: 20, extras: 32, completionist: 60, multiplayer: 0 };
  assert.deepEqual(storyLengths(hades).map(([label]) => label), ["Main", "Main + extras", "Completionist"]);
  assert.equal(beatGoal(hades, 12), 20);
  assert.equal(beatGoal(hades, 25), 32);
  assert.equal(beatGoal(hades, 99), 60);
  assert.equal(multiplayerHours(hades), 0);
});

test("the game page has no breakdown of its own any more", () => {
  const details = readFileSync(new URL("./views/Details.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(details, /TimeToBeatDetails/);
  assert.match(details, /<TimeToBeatStat beat=\{coreBeat\} \/>/);
});

const row = (title, state, done, total, speed) => ({ kind: "install", title, state, progress: { done, total, unit: "bytes" }, speed });

test("the bar: one download's percent, several as all of it together, grey when paused", () => {
  assert.equal(clockBar([]), null);
  assert.equal(clockBar([{ kind: "backup", title: "Backup", state: "running", progress: { done: 1, total: 2, unit: "items" } }]), null);
  const one = clockBar([row("Hades II", "running", 42, 100, 1)]);
  assert.equal(one.fraction, .42);
  assert.equal(one.title, "Hades II");
  assert.equal(one.paused, false);
  assert.equal(one.secondsLeft, 58);
  const two = clockBar([row("A", "running", 50, 100, 1), row("B", "paused", 250, 300, 0)]);
  assert.equal(two.count, 2);
  assert.equal(two.fraction, 300 / 400);
  assert.equal(clockBar([row("A", "paused", 1, 4, 0)]).paused, true);
  const mixed = clockBar([row("A", "running", 1, 2, 1), { kind: "stremio", title: "Film", state: "running", progress: { done: 1, total: 4, unit: "percent" } }]);
  assert.equal(mixed.fraction, (.5 + .25) / 2);
  // 2.5.0 (T24Activities): every byte down, not installed yet: the bar breathes.
  assert.equal(clockBar([row("Among Us", "running", 693574192, 693574192, 0)]).installing, true);
  assert.equal(clockBar([row("Among Us", "running", 1, 2, 1)]).installing, false);
  assert.equal(clockBar([row("A", "running", 2, 2, 0), row("B", "running", 1, 2, 1)]).installing, false);
});

test("Activities shows six rows (3.5.0, T34Activities; 3.4.0 had eight), then the count of the rest, with no scroll bar", () => {
  const drop = readFileSync(new URL("./eternal/shell/CoreActivities.tsx", import.meta.url), "utf8");
  assert.match(drop, /const VISIBLE_ROWS = 6;/);
  assert.doesNotMatch(drop, /SetupScroll/);
  // 2.5.0 (T24Activities): the box is notice-narrow, 29.375 rem (470 px at 1080p), the clock as its header.
  const place = readFileSync(new URL("./eternal/shell/dropRules.ts", import.meta.url), "utf8");
  assert.match(place, /widthRem: 29\.375/);
});
