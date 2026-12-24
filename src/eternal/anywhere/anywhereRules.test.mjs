// Run with: node --test src/eternal/anywhere/anywhereRules.test.mjs
// Core 3.2.0, ask from anywhere (board M32Anywhere): the rules anywhere.ts follows, and guards on its source.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  answerFits, askAllowed, asksOn, fromLine, HOME_ASKS, logLine, noticeFor, openReply, planOpen, QUESTION_MS, refusedReply, switchFor, vary,
  volumeTarget,
} from "./anywhereRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

const games = [
  { id: "steam:1", name: "Neon Courier", installed: true, lastPlayed: 10 },
  { id: "steam:2", name: "Ember Reach", installed: true, lastPlayed: 50 },
  { id: "steam:3", name: "Lantern Keep", installed: false },
  { id: "steam:4", name: "Glasswing", installed: true },
  { id: "app:1", name: "Spotify", installed: true, app: true },
];
const base = { wanted: null, resume: false, games, suspended: [], running: [], video: null };

test("six switches, all on unless he turns one off; an older save without the new keys reads as on", () => {
  assert.deepEqual(HOME_ASKS, ["launch", "media", "volume", "search", "movie", "sleep"]);
  assert.equal(askAllowed({ movie: true, sleep: true, launch: true }, "media"), true);
  assert.equal(askAllowed({ launch: false }, "launch"), false);
  assert.equal(askAllowed(undefined, "search"), true);
  assert.equal(asksOn({ movie: true, sleep: false, launch: true }), 5);
  assert.equal(switchFor("resume"), "launch");
  assert.equal(switchFor("answer"), "launch");
  assert.equal(switchFor("mute"), "volume");
  assert.equal(switchFor("refused"), null);
  assert.equal(switchFor("unlock"), null);
});

test("the notice says who asked", () => {
  assert.equal(fromLine("phone"), "Asked from your phone");
  assert.equal(fromLine("kitchen"), "Asked from the kitchen");
  assert.equal(fromLine(null), "Asked from home");
  assert.equal(fromLine("<b>x</b>"), "Asked from home");
});

test("nothing running: it just opens", () => {
  const plan = planOpen({ ...base, wanted: "neon courier" });
  assert.equal(plan.do, "open");
  assert.equal(plan.name, "Neon Courier");
  assert.equal(openReply(plan, 0).result, "opened");
});

test("a game is running: the TV isn't touched, he asks first", () => {
  const plan = planOpen({ ...base, wanted: "Neon Courier", running: [{ id: "steam:2", name: "Ember Reach", canSuspend: true }] });
  assert.equal(plan.do, "ask");
  assert.equal(openReply(plan, 0).text, "Ember Reach is running. Shall I suspend it first?");
  // One that can't be suspended is left alone, never closed by a spoken yes.
  const stuck = planOpen({ ...base, wanted: "Neon Courier", running: [{ id: "steam:2", name: "Ember Reach", canSuspend: false }] });
  assert.equal(stuck.do, "cantSuspend");
  assert.match(openReply(stuck, 0).text, /left it running/);
});

test("not installed: says so, nothing opens or downloads", () => {
  const plan = planOpen({ ...base, wanted: "Lantern Keep" });
  assert.equal(plan.do, "notInstalled");
  assert.equal(openReply(plan, 0).text, "It isn't installed, sir, so I've left things as they are.");
});

test("a suspended game resumes; resume alone takes the newest", () => {
  const suspended = [{ id: "steam:4", title: "Glasswing" }, { id: "steam:2", title: "Ember Reach" }];
  assert.equal(planOpen({ ...base, wanted: "Ember Reach", suspended }).do, "resume");
  const newest = planOpen({ ...base, resume: true, suspended });
  assert.deepEqual([newest.do, newest.name], ["resume", "Glasswing"]);
  assert.equal(planOpen({ ...base, resume: true }).do, "nothingSuspended");
  assert.equal(planOpen({ ...base, wanted: "Ember Reach", running: [{ id: "steam:2", name: "Ember Reach", canSuspend: true }] }).do, "already");
});

test("a film full screen: asks before stopping it", () => {
  const plan = planOpen({ ...base, wanted: "Ember Reach", suspended: [{ id: "steam:2", title: "Ember Reach" }], video: "the film" });
  assert.equal(plan.do, "askVideo");
  assert.equal(openReply(plan, 0).text, "Ember Reach is suspended. Resume it and stop the film?");
});

test("locks, the garage and the alarm are refused; a name nobody has is not found", () => {
  assert.equal(planOpen({ ...base, wanted: "unlock the front door" }).do, "refused");
  assert.match(refusedReply().text, /needs your tap/);
  assert.equal(planOpen({ ...base, wanted: "Zzyzx" }).do, "notFound");
});

test("an answer counts only for the question that waits, and only for two minutes", () => {
  const question = { id: "abc", plan: { do: "ask", id: "steam:1", name: "Neon Courier", resume: false, app: false, running: { id: "steam:2", name: "Ember Reach" } }, at: 1000 };
  assert.equal(answerFits(question, "abc", 2000), true);
  assert.equal(answerFits(question, undefined, 2000), true);
  assert.equal(answerFits(question, "other", 2000), false);
  assert.equal(answerFits(question, "abc", 1000 + QUESTION_MS + 1), false);
  assert.equal(answerFits(null, "abc", 2000), false);
});

test("volume: a number, or up and down from where it is", () => {
  assert.equal(volumeTarget(30, null, 80), 30);
  assert.equal(volumeTarget(null, -10, 80), 70);
  assert.equal(volumeTarget(null, 10, 95), 100);
  assert.equal(volumeTarget(null, null, 50), null);
});

test("lines turn, notices are short, and the log never holds his words", () => {
  assert.notEqual(vary(["a", "b"], 1), vary(["a", "b"], 2));
  assert.equal(noticeFor("open", "Neon Courier"), "Opening Neon Courier");
  assert.equal(noticeFor("pause", "Harbor Lights"), "Paused Harbor Lights");
  assert.equal(logLine("launch", "asked"), "[core:anywhere] launch: asked");
  assert.equal(logLine("launch", "Neon Courier"), "[core:anywhere] launch: other");
  assert.equal(logLine("open the garage", "opened"), "[core:anywhere] other: opened");
});

test("UI words: no em dashes (comments aside)", () => {
  for (const file of ["./anywhereRules.ts", "./anywhere.ts", "./WhatHomeMayAsk.tsx"]) {
    const code = read(file).split("\n").filter((line) => !line.trim().startsWith("//")).join("\n");
    assert.ok(!code.includes("\u2014"), file);
  }
});

test("anywhere.ts logs only through logLine, and never the game, the words or the room", () => {
  const source = read("./anywhere.ts");
  const logs = source.split("\n").filter((line) => line.includes("coreLog(") && !line.includes("import "));
  for (const line of logs) assert.ok(!/command\.(game|words|from)/.test(line), line);
  assert.match(source, /NOTICE_LEAD_MS = 400/); // M32Motion: the notice first, the game behind it 0.4 s later
});

test("Rust's allowlist: the new asks, the reply event, and locks refused", () => {
  const rust = read("../../../src-tauri/src/eternal/home_assistant.rs");
  for (const action of ['"resume"', '"media"', '"volume"', '"mute"', '"search"', '"answer"']) assert.ok(rust.includes(action), action);
  assert.match(rust, /"reply"\]/);
  assert.match(rust, /SECURITY_ACTIONS/);
  assert.match(rust, /\[core:anywhere\] home asked: \{\}/);
});
