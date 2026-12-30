// Core 3.5.0 (tour 26 and 32; drawings 60 T34LiveOptions and 55 T34Activities): hiding channels, groups, sports and leagues,
// the Live TV settings, and the game notice that needs a real game. Run with: node --test src/eternal/livetv/hide.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { classify, gameTeams, notSportsCategory } from "./classify.ts";
import { gameHidden, groupKey, hideChannel, leagueOn, leaguesSummary, setOff, showChannel, sportOf, withoutHidden } from "./hideRules.ts";
import { gameEvent, gameLine, gameOver, nightEvent, readGameEvent, GAME_KEEP_S, LIVE_GAME_BRAND } from "./gameNoticeRules.ts";
import { needsYou } from "../activities/sortRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const ids = (pair) => pair?.map((team) => team.id) ?? null;
const at = (title, extra = {}) => ({ start: 0, stop: 1, title, ...extra });

test("tour 32: a nature film with an animal named like a team is never a game", () => {
  const sea = at("Sea Hunters", { subtitle: "Sea Lions vs. Orcas", category: "Documentary" });
  assert.equal(gameTeams(sea), null, "Sea Lions vs. Orcas is one team's word and an animal");
  assert.equal(gameTeams(at("Sea Hunters: Sea Lions vs. Orcas")), null, "also with no category at all");
  assert.equal(gameTeams(at("Sea Hunters: Sea Lions vs. Orcas"), { name: "ESPN 2", group: "US | SPORTS" }), null, "also on a sports channel");
  assert.equal(gameTeams(at("Lions vs. Bears", { category: "Nature" })), null, "two team words filed as a nature programme");
  assert.equal(notSportsCategory({ category: "Wildlife", tags: ["Sports"] }), false, "a sports category wins");
});

test("tour 32: a real game is two real teams of one league, either side, with or without the city", () => {
  assert.deepEqual(ids(gameTeams(at("NBA Basketball", { subtitle: "Pistons at Timberwolves", category: "Sports" }))), ["nba:pistons", "nba:timberwolves"]);
  assert.deepEqual(ids(gameTeams(at("NFL Football: Detroit Lions at Chicago Bears"))), ["nfl:lions", "nfl:bears"]);
  assert.deepEqual(ids(gameTeams(at("Lions vs. Packers", { category: "Football" }))), ["nfl:lions", "nfl:packers"]);
  assert.equal(gameTeams(at("Lions vs. Pistons")), null, "two leagues aren't one game");
  assert.equal(gameTeams(at("Lions Weekly: Bears preview", { category: "Sports talk" })), null, "no matchup, no game");
  assert.equal(gameTeams(at("NFL Football: Lions at Bears (R)")), null, "a replay gets no notice");
  assert.ok(classify(at("NBA Basketball: Pistons at Timberwolves"), { name: "", group: "" }), "the same programme still counts as sports");
});

test("tour 26: hiding a sport or a league takes its games out of Sports; his teams' games stay", () => {
  const nba = { league: { id: "nba", sport: "basketball" }, sport: { id: "basketball" }, teams: [{ id: "nba:pistons" }, { id: "nba:knicks" }] };
  const ncaa = { league: { id: "ncaab", sport: "basketball" }, sport: null, teams: [] };
  assert.equal(sportOf(ncaa), "basketball", "a league's sport when the guide names no sport");
  assert.equal(gameHidden(nba, [], []), false);
  assert.equal(gameHidden(ncaa, ["sport:basketball"], []), true);
  assert.equal(gameHidden(ncaa, ["league:ncaab"], []), true);
  assert.equal(gameHidden(nba, ["sport:basketball"], ["nba:pistons"]), false, "Your own four teams stay");
  assert.equal(gameHidden(nba, ["league:ncaab"], []), false, "another league hidden leaves this one");
  assert.deepEqual(setOff(["sport:golf"], "league:nba", true), ["sport:golf", "league:nba"]);
  assert.deepEqual(setOff(["sport:golf", "league:nba"], "league:nba", true), ["sport:golf", "league:nba"], "no repeats");
  assert.deepEqual(setOff(["sport:golf", "league:nba"], "sport:golf", false), ["league:nba"]);
  assert.equal(leagueOn({ id: "nba", sport: "basketball" }, ["sport:basketball"]), false, "a sport off turns its leagues off");
});

test("tour 26: Settings › Leagues says how many are on, and which", () => {
  const leagues = [{ id: "nfl", name: "NFL", sport: "american-football" }, { id: "nba", name: "NBA", sport: "basketball" },
    { id: "nhl", name: "NHL", sport: "hockey" }, { id: "epl", name: "Premier League", sport: "soccer" }, { id: "f1", name: "Formula 1", sport: "motorsport" }];
  assert.deepEqual(leaguesSummary(leagues, []), { value: "All on", line: "Every league and sport", on: 5 });
  assert.deepEqual(leaguesSummary(leagues, ["sport:motorsport"]), { value: "4 on", line: "NFL, NBA, NHL, Premier League", on: 4 });
  assert.equal(leaguesSummary(leagues, ["league:nfl", "league:nba", "league:nhl", "league:epl", "league:f1"]).value, "None on");
});

test("tour 26: hidden channels leave the list by key (never an address) and come back", () => {
  const list = [{ key: "news.us", name: "Local 7" }, { key: "name:arena one", name: "Arena One HD" }];
  const hidden = hideChannel({}, "news.us", "Local 7");
  assert.deepEqual(hidden, { "news.us": "Local 7" });
  assert.deepEqual(withoutHidden(list, hidden).map((entry) => entry.key), ["name:arena one"]);
  assert.equal(withoutHidden(list, {}), list, "nothing hidden: the same list");
  assert.deepEqual(showChannel(hidden, "news.us"), {});
  assert.equal(groupKey({ provider: 2, group: " Local " }), "2|local", "the backend's own group key (livetv.rs group_key)");
  assert.equal(groupKey({ group: null }), "1|");
});

test("tour 32: a game notice carries what A needs, and leaves once the game is over", () => {
  const event = gameEvent(["nba:timberwolves", "nba:pistons"], 1_767_000_000);
  assert.equal(event, "livegame:nba:pistons+nba:timberwolves|1767000000", "one id for one game, whichever team is first");
  assert.deepEqual(readGameEvent(event), { teams: ["nba:pistons", "nba:timberwolves"], start: 1_767_000_000, night: false });
  assert.deepEqual(readGameEvent(nightEvent(5)), { teams: [], start: 5, night: true });
  assert.equal(readGameEvent("new-game:steam:1"), null);
  assert.equal(readGameEvent("livegame:|x"), null);
  const game = readGameEvent(event);
  assert.equal(gameOver(game, game.start + GAME_KEEP_S - 1), false);
  assert.equal(gameOver(game, game.start + GAME_KEEP_S + 1), true);
  assert.deepEqual(gameLine(100, 50, "8:00 PM", "Arena One HD"), { key: "Starts at {time}, {channel}", vars: { time: "8:00 PM", channel: "Arena One HD" } });
  assert.deepEqual(gameLine(100, 150, "8:00 PM", "Arena One HD"), { key: "On now, {channel}", vars: { channel: "Arena One HD" } });
  assert.deepEqual(gameLine(100, 50, "8:00 PM"), { key: "Starts at {time}", vars: { time: "8:00 PM" } });
  assert.equal(needsYou({ id: "g", text: "Pistons at Timberwolves", category: "system", tone: "info", at: 0, media: { brand: LIVE_GAME_BRAND, eventId: event } }), true,
    "drawing 55: it waits under Needs you for his Watch");
});

test("tour 32: the card over the Control Center is gone; the notice is kept, Watch plays it", () => {
  assert.doesNotMatch(read("../../components/QuickMenu.tsx"), /TipCard/, "no quick-start card (drawing 15) in the Control Center");
  assert.match(read("../shell/notices.ts"), /CORE_KEPT_BRANDS = \[[^\]]*"liveGame"/, "kept in Activities whatever the history switch says");
  const model = read("../activities/model.tsx");
  assert.match(model, /if \(runLiveNotice\(entry\.notice, close\)\) return;/, "A on it plays the channel");
  assert.match(read("../activities/ActivitiesPage.tsx"), /liveNoticeAction\(selected\.notice\)\)\s*hints\.push\(\["a", liveNoticeAction/, "the A hint says Watch");
  const scores = read("./scores.ts");
  assert.match(scores, /const pair = gameTeams\(programme, channel \?\? undefined\)/, "only a real game of two teams gets a notice");
  assert.match(scores, /brand: LIVE_GAME_BRAND, eventId: gameEvent\(teams, first\.start\)/); // Core 4.0.0 (tour 25): one notice for games that start together
  assert.match(scores, /if \(!prefs\.liveTvSports \|\| !prefs\.liveTvTab\) return;/, "Sports or the tab off: no notices");
  assert.doesNotMatch(scores, /Home, then A/, "the notice no longer sends him to the Control Center");
});

test("tour 26: X in the guide and on a game, and one place in Settings, as drawing 60 shows", () => {
  const live = read("./LiveTv.tsx");
  for (const id of ['id: "hide"', 'id: "hide-group"', 'id: "favourite"', 'id: "keep"', 'id: "settings"']) assert.ok(live.includes(id), id);
  assert.match(live, /t\("In your group \{group\}"/);
  assert.match(live, /case "x": if \(undoLast\(\)\) return; return channel \? setSheet\(true\) : "edge";/, "X brings a hidden channel back while the notice is up");
  assert.match(live, /openAsterSettings\("cinema", "core-livetv-tab"\)/, "Live TV settings opens on its rows");
  const sports = read("./SportsView.tsx");
  for (const id of ['id: "channels"', 'id: "hide-sport"', 'id: "hide-sports"']) assert.ok(sports.includes(id), id);
  assert.match(sports, /t\("The guide opens first instead"\)/);
  assert.match(sports, /gameHidden\(entry\.info, sportsOff, mine\)/);
  const settings = read("./providers.tsx");
  for (const id of ["core-livetv-tab", "core-livetv-sports", "core-livetv-leagues", "core-livetv-groups", "core-livetv-hidden"]) assert.ok(settings.includes(`id: "${id}"`), id);
  assert.match(settings, /\[\{ kind: "group", label: t\("Live TV"\) \}, \.\.\.liveTvShownRows\(setFlow\)\]/, "always there, at the top of Live TV");
  assert.doesNotMatch(settings, /if \(status\?\.configured\) \{\n\s*const total/, "Channels you keep no longer waits for Live TV to load");
  assert.match(read("../../views/StreamingTab.tsx"), /\.filter\(\(id\) => id !== "livetv" \|\| liveTvTab\)/, "the Live TV tab can leave Stremio");
  assert.match(read("./liveTvData.ts"), /const status = shown\(read\);/, "hidden channels leave the list everywhere");
});

test("3.5.0 review: undoing a hidden channel gives back the star it had", () => {
  const data = read("./liveTvData.ts");
  assert.match(data, /const wasFavourite = prefs\.liveTvFavourites\.includes\(channel\.key\);/);
  assert.match(data, /bringBackChannel\(channel\.key, wasFavourite\)/);
  assert.match(data, /favourite && !prefs\.liveTvFavourites\.includes\(key\) \? \{ liveTvFavourites: \[\.\.\.prefs\.liveTvFavourites, key\] \}/);
});
