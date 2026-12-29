// Core 3.4.0 (M34Find, M34Steady, M34Wait, M34Live): trying channels, freezes, score timing and Best match. Run with:
// node --test src/eternal/livetv/steady.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { FREEZE_S, freezeStep, frameRate, missedText, nextDelay, noneWorkLines, stillCard, delayLabel } from "./steadyRules.ts";
import { candidateLines, channelScore, gameKey, learn, nameGuess, rankCandidates, trimLearned, tryable } from "./bestMatch.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("a still card is a picture that barely changes; unsure plays", () => {
  assert.equal(stillCard([40_000, 60_000, 90_000]), true);
  assert.equal(stillCard([40_000, 3_500_000]), false);
  assert.equal(stillCard([null, null]), null);
  assert.equal(stillCard([80_000]), null, "one look isn't enough");
});

test("a freeze is five seconds without the picture moving on; a pause never counts; the end of a live stream does", () => {
  let state = { lastPos: 10, stuckS: 0 };
  for (let i = 0; i < FREEZE_S - 1; i++) {
    const step = freezeStep(state, { pos: 10, buffering: false, paused: false, ended: false });
    assert.equal(step.frozen, false);
    state = step.state;
  }
  assert.equal(freezeStep(state, { pos: 10, buffering: true, paused: false, ended: false }).frozen, true);
  assert.equal(freezeStep(state, { pos: 10, buffering: false, paused: true, ended: false }).frozen, false);
  assert.equal(freezeStep({ lastPos: 10, stuckS: 3 }, { pos: 11, buffering: false, paused: false, ended: false }).state.stuckS, 0);
  assert.equal(freezeStep({ lastPos: 10, stuckS: 0 }, { pos: 10, buffering: false, paused: false, ended: true }).frozen, true);
});

test("frame rates, missed time, the none-work screen and score timing read as drawn", () => {
  assert.equal(frameRate(50, 25), 50);
  assert.equal(frameRate(null, 59.94), 59.94);
  assert.equal(frameRate(0, null), null);
  assert.equal(missedText(18.4), "18 seconds missed");
  assert.equal(missedText(65), "1 min 5 s missed");
  assert.deepEqual(noneWorkLines(["none", "none", "none", "card", "card"]), { title: "None of the 5 channels work right now", detail: "3 gave no picture. 2 only show a still card." });
  assert.equal(nextDelay(60), 120);
  assert.equal(nextDelay(180), 0);
  assert.equal(delayLabel(60), "1 min");
  assert.equal(delayLabel(15), "15 s");
  assert.equal(delayLabel(0), "Off");
});

const channel = (key, name, number = 1) => ({ key, name, number, url: "x" });
const programme = { start: 0, stop: 1, title: "A at B" };
const candidate = (key, name, found = "guide", number = 1) => ({ channel: channel(key, name, number), programme, found, spares: [], score: 0 });

test("best match: steady beats sharp, what he picked wins, and left-out channels go last", () => {
  const learned = {
    arena: { tries: 6, plays: 6, startS: 2, freezes: 0, games: 6, fps: 60, height: 1080, at: 1 },
    north: { tries: 3, plays: 3, startS: 3, freezes: 2, games: 3, fps: 50, height: 2160, at: 1 },
  };
  assert.ok(channelScore("Arena One HD", learned.arena) > channelScore("Northwave Sports 2 4K", learned.north), "steady 60 beats 4K that stutters");
  assert.ok(nameGuess("Courtside 4 HD") > nameGuess("Courtside 4 SD"));
  const list = [candidate("court", "Courtside 4 HD", "name", 4), candidate("north", "Northwave 2"), candidate("arena", "Arena One HD"), candidate("event", "Event 12", "name", 12)];
  let ranked = rankCandidates(list, { learned, failed: new Set(["event"]) });
  assert.deepEqual(ranked.map((entry) => entry.channel.key), ["arena", "north", "court", "event"]);
  assert.equal(ranked[3].left, "failed");
  assert.deepEqual(tryable(ranked).map((entry) => entry.channel.key), ["arena", "north", "court"]);
  ranked = rankCandidates(list, { learned, picked: "court" });
  assert.equal(ranked[0].channel.key, "court");
  assert.equal(ranked[0].found, "picked");
});

test("the X list's lines say what Core knows, in the drawing's words", () => {
  const known = learn(undefined, { played: true, startS: 2, fps: 60, height: 1080 }, 5);
  assert.deepEqual(candidateLines(candidate("a", "Arena One HD"), known), { quality: "1080p · 60 frames a second", history: "Starts in 2 s · no freezes in 1 game" });
  assert.deepEqual(candidateLines(candidate("c", "Courtside 4 HD"), undefined), { quality: "Not tried yet", history: "Its name says HD" });
  const froze = { ...learn(known, { played: true, startS: 2 }, 6), freezes: 2, games: 3 };
  assert.equal(candidateLines(candidate("n", "Northwave"), froze).history, "Froze twice in 3 games");
  assert.equal(candidateLines({ ...candidate("e", "Event 12"), left: "failed" }, undefined).quality, "Didn’t work tonight");
});

test("one key per game across its channels; learned channels are trimmed to the most recent", () => {
  const fold = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const start = 1_736_118_000;
  assert.equal(gameKey({ teams: ["nba:pistons", "nba:timberwolves"], start, channelIdentity: "id:a", title: "x" }, fold),
    gameKey({ teams: ["nba:timberwolves", "nba:pistons"], start: start + 1800, channelIdentity: "id:b", title: "y" }, fold));
  assert.notEqual(gameKey({ teams: [], start, channelIdentity: "id:a", title: "Talk" }, fold), gameKey({ teams: [], start, channelIdentity: "id:b", title: "Talk" }, fold));
  const many = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`k${i}`, { tries: 1, plays: 1, startS: 1, freezes: 0, games: 1, at: i }]));
  assert.deepEqual(Object.keys(trimLearned(many, 3)).sort(), ["k7", "k8", "k9"]);
});

test("code check N0429, N0430, N0433, N0435 stay fixed", () => {
  const view = read("./SportsView.tsx");
  assert.match(view, /redraw\(\(count\) => count \+ 1\)/, "each move in a row redraws");
  const sports = read("./sports.ts");
  assert.match(sports, /keyStart = event && eventStart\(event, now\) === undefined/, "an event with no time keeps its tile id");
  assert.match(sports, /pending = \{ channels, revision \}/, "a newer guide asked for during a search runs after it");
  const data = read("./liveTvData.ts");
  assert.match(data, /failedStatus\(state\.status, text\)/, "a failed load keeps the last good list");
  assert.match(data, /if \(refresh\) again = true/, "a refresh during a load runs after it");
});

import { firstOfNight, noticeDue, onTop, remember, scoresOn, shownAt, sideIs, stateText, turnOrder, FINAL_KEEP_MS, NBA_SCORES } from "./scoreRules.ts";

const game = (home, away, state = "live", extra = {}) => ({ league: "nba", id: "1", start: 1000, state, period: 3, clock: "4:12",
  home: { abbr: "MIN", name: "Timberwolves", score: home }, away: { abbr: "DET", name: "Pistons", score: away }, ...extra });

test("the score waits for the picture: each change is kept with when it came in, and shown a set time later", () => {
  let history = remember([], game(61, 58), 0);
  history = remember(history, game(61, 58), 30_000);
  assert.equal(history.length, 1, "nothing new, nothing kept");
  history = remember(history, game(61, 61, "live", { clock: "3:27" }), 45_000);
  assert.equal(shownAt(history, 50_000, 60_000), null, "held back until the picture gets there");
  assert.equal(shownAt(history, 60_000, 60_000).game.away.score, 58);
  assert.equal(shownAt(history, 105_000, 60_000).game.away.score, 61);
  assert.equal(shownAt(history, 46_000, 0).game.away.score, 61, "Off shows it at once");
});

test("what stays on top, how the time reads, and who goes first", () => {
  assert.equal(onTop({ at: 0, game: game(112, 109, "final") }, FINAL_KEEP_MS - 1), true);
  assert.equal(onTop({ at: 0, game: game(112, 109, "final") }, FINAL_KEEP_MS + 1), false, "a final stays 15 minutes");
  assert.equal(stateText(game(1, 1), () => ""), "Q3 4:12");
  assert.equal(stateText(game(1, 1, "half"), () => ""), "Half");
  assert.equal(stateText(game(1, 1, "live", { period: 5, clock: "1:00" }), () => ""), "OT 1:00");
  assert.equal(stateText(game(null, null, "scheduled"), (s) => `t${s}`), "t1000");
  assert.deepEqual(turnOrder([{ at: 1, game: game(1, 1) }, { at: 5, game: game(2, 2) }]).map((s) => s.at), [5, 1], "the one that just scored first");
  assert.equal(sideIs({ abbr: "PHI", name: "76ers", score: 0 }, ["76ers", "Sixers"]), true);
  assert.equal(sideIs({ abbr: "DET", name: "Detroit Lions", score: 0 }, ["Lions"]), true);
  assert.equal(sideIs({ abbr: "DET", name: "Pistons", score: 0 }, ["Lions"]), false);
});

// The score rules stay league-neutral (the NBA game below is only sample data): the NBA is hidden by one switch, NBA_SCORES.
test("a game notice is due in the 10 minutes before the start; the nightly NBA notice's rule (behind NBA_SCORES)", () => {
  const start = 10_000;
  assert.equal(noticeDue(start, start * 1000 - 9 * 60_000, 10), true);
  assert.equal(noticeDue(start, start * 1000 - 11 * 60_000, 10), false);
  assert.equal(noticeDue(start, start * 1000 + 1, 10), false);
  assert.equal(noticeDue(start, start * 1000 - 60_000, 0), false, "off");
  assert.deepEqual(firstOfNight([20_000, 19_000, 5], 18_000_000), { start: 19_000, count: 2 });
});

// Join of 3.4.0 (Vonn, 27 Dec 3:38 PM ET, "Yes, both"): NBA scores hidden, by one switch; his teams' notices from the guide stay.
test("NBA scores are hidden by one switch; the NFL's stay; guide notices for his teams are untouched", () => {
  assert.equal(NBA_SCORES, false, "3.4.0 ships with NBA scores hidden");
  assert.equal(scoresOn("nba"), false);
  assert.equal(scoresOn("nfl"), true);
  assert.equal(scoresOn("nba", true), true, "the switch brings them back");
  const scores = read("./scores.ts");
  assert.match(scores, /function wants\([^)]*\)[^{]*\{\n\s*if \(!scoresOn\(league\)\) return false;/, "Core never asks for NBA scores");
  assert.match(scores, /prefs\.scoreHidden\.includes\(key\) \|\| !scoresOn\(game\.league\)/, "the top and Activities show no NBA score");
  assert.match(scores, /if \(NBA_SCORES && prefs\.scoreRestOfNba\)/, "no nightly NBA notice");
  assert.match(scores, /"livetv_find"/, "his teams' notices still come from the TV guide");
  const settings = read("./providers.tsx");
  assert.match(settings, /\.\.\.\(NBA_SCORES \? \[\{ kind: "toggle" as const, id: "core-score-rest"/, "no Rest of the NBA row");
  assert.match(settings, /\.\.\.\(NBA_SCORES \? \[\{ kind: "button" as const, id: "core-score-nba-key"/, "no NBA key row");
  assert.match(settings, /flow === "core:livetv-key-nba" && NBA_SCORES/, "the NBA key sheet can't open");
  assert.match(read("./ScoreGames.tsx"), /const nba = NBA_SCORES &&/, "no NBA.com credit line in Tonight's games");
  assert.match(settings, /id: "core-score-nfl-key"/, "the Lions' Highlightly key row stays, off until a key is entered");
});
