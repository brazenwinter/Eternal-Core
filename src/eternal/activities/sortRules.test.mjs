// Core 3.4.0 (his 3.3.0 tour 20, board M34Activities). Run with: node --test src/eternal/activities/sortRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { arrangeNotices, clearsWithAll, foldCount, foldKey, namesLine, needsYou } from "./sortRules.ts";

const at = (h) => Date.UTC(2027, 0, 9, h);
const item = (id, notice) => ({ notice: { id, tone: "info", at: notice.at, text: id, ...notice }, count: 1, ids: [id], at: notice.at });
const dayOf = (time) => new Date(time).getUTCDate() === 9 ? "today" : "yesterday";

test("Needs you: an invite, a problem with a fix, a save that differs; never an ordinary notice", () => {
  assert.equal(needsYou({ id: "a", text: "Kai asks to join your game", category: "steamFriends", tone: "info", at: 0, media: { kind: "invite" } }), true);
  assert.equal(needsYou({ id: "b", text: "x", category: "system", tone: "warn", at: 0, media: { brand: "problem" } }), true);
  assert.equal(needsYou({ id: "c", text: "Two saves differ", category: "system", tone: "warn", at: 0, media: { brand: "saves" } }), true);
  assert.equal(needsYou({ id: "d", text: "Save sent to your server", category: "system", tone: "good", at: 0, media: { brand: "saves" } }), false);
  assert.equal(needsYou({ id: "e", text: "Installed", category: "installs", tone: "good", at: 0 }), false);
});

test("alike notices on one day fold into one row, a single one stays a notice, none is dropped", () => {
  const list = [
    item("ach1", { category: "achievements", at: at(21), media: { gameId: "g1", gameTitle: "Harbor Lights" } }),
    item("inv", { category: "steamFriends", at: at(21), media: { kind: "invite" } }),
    item("upd1", { category: "installs", tone: "good", at: at(20) }),
    item("ach2", { category: "achievements", at: at(19), media: { gameId: "g1", gameTitle: "Harbor Lights" } }),
    item("upd2", { category: "installs", tone: "good", at: at(18) }),
    item("ach3", { category: "achievements", at: at(17), media: { gameId: "g2", gameTitle: "Glasswing" } }),
    item("old", { category: "system", at: Date.UTC(2027, 0, 8, 12) }),
  ];
  const { needs, days } = arrangeNotices(list, dayOf);
  assert.deepEqual(needs.map((entry) => entry.notice.id), ["inv"]);
  assert.deepEqual(days.map((day) => day.key), ["today", "yesterday"]);
  const today = days[0].rows;
  assert.equal(today[0].type, "fold");
  assert.equal(today[0].fold.kind, "achievements");
  assert.equal(foldCount(today[0].fold), 2);
  assert.equal(today[0].fold.subject, "Harbor Lights");
  assert.equal(today[1].type, "fold");
  assert.equal(today[1].fold.kind, "installed");
  assert.equal(today[2].type, "notice", "one achievement in another game stays a notice");
  const all = days.flatMap((day) => day.rows.flatMap((row) => row.type === "fold" ? row.fold.items : [row.item]));
  assert.equal(all.length + needs.length, list.length, "every notice is kept");
});

test("the fold's keys and the names line", () => {
  assert.equal(foldKey({ id: "x", text: "", category: "system", tone: "info", at: 0 }), null);
  assert.equal(namesLine(["Neon Courier", "Glasswing", "Paper Kingdom"], { and: "and", more: "{n} more" }), "Neon Courier, Glasswing and 1 more");
  assert.equal(namesLine(["A", "B"], { and: "and", more: "{n} more" }), "A and B");
});

test("Clear all leaves Needs you alone", () => {
  assert.equal(clearsWithAll({ id: "a", text: "", category: "steamFriends", tone: "info", at: 0, media: { kind: "invite" } }, () => false), false);
  assert.equal(clearsWithAll({ id: "b", text: "", category: "system", tone: "info", at: 0 }, () => false), true);
  assert.equal(clearsWithAll({ id: "c", text: "", category: "system", tone: "info", at: 0 }, () => true), false);
});

// Core 3.5.0 (tour 7, the suggestion he agreed): battery, controller and save notices show and go.
test("battery, controller and save notices are no longer kept; a save that differs still waits", async () => {
  const { keptInActivities } = await import("./sortRules.ts");
  const notice = (media, extra = {}) => ({ id: "1", text: "x", category: "system", tone: "info", at: 1, media, ...extra });
  assert.equal(keptInActivities(notice({ brand: "battery" })), false);
  assert.equal(keptInActivities(notice({ kind: "controller" })), false);
  assert.equal(keptInActivities(notice({ brand: "saves" })), false);
  assert.equal(keptInActivities(notice({ brand: "saves" }, { tone: "warn", text: "Your saves differ" })), true);
  assert.equal(keptInActivities(notice({ brand: "setupChecklist" })), true);
  assert.equal(keptInActivities(notice({ kind: "achievement" })), true);
});

// Joined 3.5.0: the emu slice's save notices that need him (no save state, two emulators running, "<game>'s save didn't go
// up") are problems (notices/problem.ts, brand "problem"), so the pages slice's "save notices show and go" leaves them in.
test("the emu slice's save problems stay in Activities, under Needs you", async () => {
  const { keptInActivities } = await import("./sortRules.ts");
  for (const text of ["Zelda closed, but no save state turned up", "Zelda closed without a save state", "Zelda's save didn't go up"]) {
    const notice = { id: "p", text, category: "system", tone: "warn", at: 1, media: { brand: "problem", gameId: "rom:1", detail: "x" } };
    assert.equal(keptInActivities(notice), true, text);
    assert.equal(needsYou(notice), true, text);
  }
});
