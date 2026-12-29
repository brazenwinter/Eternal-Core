// Core 3.5.0 (his 3.4.0 tour 32, board T34Activities): a game on TV is a notice in Needs you, and A plays its channel.
// Joined 3.5.0: the pages slice's notice-opener registry and the live slice's game notice became one path, the live
// slice's (livetv/gameNotice.ts: liveNoticeAction names A, runLiveNotice plays it). This guards that there is one path:
// the row and both hint lines say "Watch" through liveNoticeAction, and A runs runLiveNotice once.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { needsYou } from "./sortRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("a watch notice waits in Needs you and A runs the live slice's watch once", () => {
  const notice = { id: "w", text: "Pistons at Timberwolves", category: "system", tone: "info", at: 1, media: { brand: "liveGame", eventId: "nba:1" } };
  assert.equal(needsYou(notice), true);
  const model = read("./model.tsx");
  assert.equal((model.match(/runLiveNotice\(entry\.notice, close\)/g) ?? []).length, 1, "A on it runs the watch once");
  assert.match(model, /liveNoticeAction\(notice\) \? <span className="core-activity-when is-action">/, "the row names the A word");
  assert.doesNotMatch(model, /noticeOpener|runNoticeOpener/, "no second opener path");
  for (const file of ["./ActivitiesPage.tsx", "../shell/CoreActivities.tsx"]) {
    const source = read(file);
    assert.equal((source.match(/hints\.push\(\["a", liveNoticeAction/g) ?? []).length, 1, `${file}: one Watch hint`);
    assert.doesNotMatch(source, /noticeOpener/, `${file}: no second opener path`);
  }
});

test("the score chip, like the music mark, sits above the Activities drop", () => {
  const css = read("../shell/core-activities.css");
  assert.match(css, /\[data-core-drop-up\][^{]*\.topbar \.status :is\([^)]*\.core-chip[^)]*\.core-score-chip[^)]*\)\s*\{ position: relative; z-index: 61; \}/);
});
