// Core 3.4.0 (the dated log). Run with: node --test src/eternal/datedLog/rules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { dayOf, historyEntries, kindOn, sessionEntry, yesterdaySection } from "./rules.ts";

test("days, switches and sessions", () => {
  assert.equal(dayOf(new Date(2027, 0, 9, 23, 59).getTime()), "2027-01-09");
  assert.equal(kindOn(undefined, "games"), true);
  assert.equal(kindOn({ music: false }, "music"), false);
  const start = new Date(2027, 0, 9, 20, 0).getTime();
  assert.deepEqual(sessionEntry({ id: "g", name: "Okami", source: "steam" }, start, start + 72 * 60_000),
    { kind: "game", day: "2027-01-09", at: start, minutes: 72, name: "Okami", detail: null, source: "steam", id: "g" });
  assert.equal(sessionEntry({ id: "g", name: "Okami" }, start, start + 20_000), null);
});

test("YouTube Music's yesterday is copied without the songs Core played itself", () => {
  const days = [{ title: "Today", items: [] }, { title: "Yesterday", items: [{ id: "a", title: "One", byline: "X" }, { id: "b", title: "Two", byline: null }] }];
  const yesterday = yesterdaySection(days);
  assert.equal(yesterday.title, "Yesterday");
  const lines = historyEntries("2027-01-08", yesterday.items, new Set(["a"]));
  assert.deepEqual(lines.map((line) => line.id), ["b"]);
  assert.equal(lines[0].at, null);
  assert.equal(lines[0].kind, "song-history");
});

test("a show or film: watched minutes, finished, one line when the viewing ends", async () => {
  const { stepViewing, viewingEntry, episodeLabel, finishedAt, VIEWING_GAP_MS } = await import("./rules.ts");
  const start = new Date(2027, 0, 9, 21, 0).getTime();
  const event = (position, videoId = "tt1:1:3") => ({ key: "series:tt1", videoId, film: false, name: "Severance", label: episodeLabel(1, 3, "In Perpetuity"), position, duration: 3000 });
  let step = stepViewing(null, event(10), start);
  assert.equal(step.done, null);
  // Ten minutes of reports a second apart, then a seek forward (not counted), then the credits.
  for (let s = 11; s <= 610; s += 1) step = stepViewing(step.viewing, event(s), start + (s - 10) * 1000);
  step = stepViewing(step.viewing, event(2500), start + 601_000);
  step = stepViewing(step.viewing, event(2890), start + 602_000);
  assert.equal(step.viewing.finished, true);
  assert.equal(Math.round(step.viewing.watchedMs / 60_000), 10);
  // Another video starts: the first one's line comes out.
  step = stepViewing(step.viewing, event(5, "tt1:1:4"), start + 700_000);
  assert.deepEqual(step.done, { kind: "watched", day: "2027-01-09", at: start, minutes: 10, name: "Severance", detail: "S1 E3 · In Perpetuity · finished", source: "stremio", id: "tt1:1:3" });
  // Left for longer than the gap: a new viewing of the same video.
  const later = stepViewing(step.viewing, event(6, "tt1:1:4"), start + 700_000 + VIEWING_GAP_MS + 1);
  assert.equal(later.done, null); // under a minute and not finished: nothing logged
  assert.equal(finishedAt(100, 6000), false);
  assert.equal(finishedAt(5900, 6000), true);
  assert.equal(viewingEntry({ ...later.viewing, film: true, watchedMs: 3 * 60_000 }).detail, "film");
  assert.equal(episodeLabel(null, null, ""), null);
});

test("sports games watched on Live TV, by team, a line per game seen", async () => {
  const { sportsEntries } = await import("./rules.ts");
  const at = (h, m) => new Date(2027, 0, 9, h, m).getTime();
  const programmes = [
    { start: at(19, 0) / 1000, stop: at(19, 30) / 1000, title: "SportsCenter" },
    { start: at(19, 30) / 1000, stop: at(22, 0) / 1000, title: "NBA: Celtics at Knicks" },
    { start: at(22, 0) / 1000, stop: at(23, 0) / 1000, title: "Postgame" },
  ];
  const teamsOf = (p) => p.title.includes("Celtics") ? { teams: [{ id: "nba-knicks", name: "Knicks" }, { id: "nba-celtics", name: "Celtics" }], matchup: "Celtics at Knicks", league: "NBA" } : null;
  const lines = sportsEntries({ key: "c1", name: "MSG", startedAt: at(19, 20), endedAt: at(22, 1) }, programmes, teamsOf);
  assert.equal(lines.length, 1);
  assert.deepEqual(lines[0], { kind: "sports", day: "2027-01-09", at: at(19, 30), minutes: 150, name: "Celtics at Knicks", detail: "Knicks, Celtics · NBA", source: "live-tv:MSG", id: "nba-celtics+nba-knicks" });
  // A minute of a game is zapping past.
  assert.equal(sportsEntries({ key: "c1", name: "MSG", startedAt: at(20, 0), endedAt: at(20, 1) }, programmes, teamsOf).length, 0);
});
