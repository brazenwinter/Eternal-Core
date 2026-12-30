// Core 4.0.0 (his 3.5.0 tour, item 25): four of his teams' games announced at once at 2:50 PM on a Tuesday. Replays are left out
// and games at the same time share one notice. Run with: node --test src/eternal/livetv/sportsNotices40.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { gameTeams } from "./classify.ts";
import { groupTitle, PREVIOUSLY_SHOWN, sameTime, serviceKnows, shownAgain } from "./gameNoticeRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("a game the guide marks as shown before, or whose description says so, is a replay", () => {
  assert.equal(shownAgain({ title: "Pistons at Knicks", tags: [PREVIOUSLY_SHOWN] }), true);
  assert.equal(shownAgain({ title: "Pistons at Knicks", tags: [PREVIOUSLY_SHOWN, "live"] }), false, "live wins");
  assert.equal(shownAgain({ title: "Pistons at Knicks", desc: "From December 28. The Pistons visit Madison Square Garden." }), true);
  assert.equal(shownAgain({ title: "Lions vs Bears", desc: "Originally aired Sunday." }), true);
  assert.equal(shownAgain({ title: "Lions vs Bears", desc: "A re-air of Sunday's game." }), true);
  assert.equal(shownAgain({ title: "Timberwolves at Nuggets", desc: "Recorded on Dec. 27." }), true);
  assert.equal(shownAgain({ title: "Timberwolves at Nuggets", desc: "Live coverage from Ball Arena in Denver." }), false);
  assert.equal(shownAgain({ title: "Timberwolves at Nuggets", desc: "Anthony Edwards and the Wolves visit Denver in a playoff rematch." }), false);
  assert.equal(shownAgain({ title: "Pistons at Knicks" }), false);
});

test("a score service that lists the day's games rules out a guide game it doesn't know at that time", () => {
  const known = [{ teams: ["nba:pistons"], start: 1_800_000_000 }];
  assert.equal(serviceKnows(["nba:pistons", "nba:knicks"], 1_800_000_000 + 3600, known), true, "an hour off is the same game");
  assert.equal(serviceKnows(["nba:pistons", "nba:knicks"], 1_800_000_000 - 20 * 3600, known), false, "yesterday's game shown again");
  assert.equal(serviceKnows(["nba:timberwolves", "nba:nuggets"], 1_800_000_000, known), false);
  assert.equal(serviceKnows(["nba:timberwolves", "nba:nuggets"], 1_800_000_000, null), true, "no list: nothing is left out");
  assert.equal(serviceKnows(["nba:timberwolves", "nba:nuggets"], 1_800_000_000, []), true);
});

test("games at the same time share one notice; later ones get their own", () => {
  const at = 1_800_000_000;
  const games = [{ start: at + 300, title: "B" }, { start: at, title: "A" }, { start: at + 120, title: "C" }, { start: at + 2 * 3600, title: "D" }];
  const groups = sameTime(games);
  assert.deepEqual(groups.map((group) => group.map((game) => game.title)), [["A", "C", "B"], ["D"]]);
  assert.deepEqual(groupTitle(["Pistons at Knicks"]), { key: "{title}", vars: { title: "Pistons at Knicks" } });
  assert.deepEqual(groupTitle(["Pistons at Knicks", "Lions vs Bears"]), { key: "{first} and {second}", vars: { first: "Pistons at Knicks", second: "Lions vs Bears" } });
  assert.deepEqual(groupTitle(["A at B", "C at D", "E at F", "G at H"]), { key: "{first} and {n} more", vars: { first: "A at B", n: "3" } });
});

test("a title that says replay was already no game (classify), and still isn't", () => {
  assert.equal(gameTeams({ title: "NBA Replay: Pistons at Knicks", category: "Basketball" }), null);
  assert.ok(gameTeams({ title: "Pistons at Knicks", category: "Basketball" }));
});

test("the notices use the rules: one notice per start, replays left out of the guide's games", () => {
  const source = read("./scores.ts");
  assert.match(source, /shownAgain\(programme\)/);
  assert.match(source, /serviceKnows\(/);
  assert.match(source, /for \(const group of sameTime\(due\)\)/);
  assert.match(source, /gameEvent\(teams, first\.start\)/);
});
