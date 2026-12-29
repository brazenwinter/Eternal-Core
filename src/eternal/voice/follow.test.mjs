// Run with: node --test src/eternal/voice/follow.test.mjs
// Core 3.2.0 (board M32Natural): the rules of talking naturally (follow.ts).
import assert from "node:assert/strict";
import test from "node:test";
import { asksBack, cardLine, declinedLine, FOLLOW_MS, leaveLine, noneOfThese, ordinal, PICK_MS, ringLeft, spokenYesCan, yesNo } from "./follow.ts";

test("only a question of his keeps the mic open", () => {
  assert.equal(asksBack("Glasswing takes about twenty minutes, sir. Shall I open it?"), true);
  assert.equal(asksBack("Shall I open it?\u201d"), true);
  assert.equal(asksBack("Sixty hours, sir."), false, "a plain answer ends there");
  assert.equal(asksBack("Done.", true), true, "home's assistant said it waits for an answer");
  assert.equal(FOLLOW_MS, 4000);
  assert.equal(PICK_MS, 500);
});

test("yes and no, and anything else goes on", () => {
  for (const word of ["Yes", "yeah", "yes please", "Sure.", "go ahead", "do it, Jarvis", "okay"]) assert.equal(yesNo(word), "yes", word);
  for (const word of ["No", "nope", "not now", "no thanks", "never mind", "leave it"]) assert.equal(yesNo(word), "no", word);
  for (const word of ["what about Hades", "open ember reach", "", "yes but first pause the music"]) assert.equal(yesNo(word), null, word);
});

test("a spoken yes never closes, buys, deletes or sends", () => {
  for (const kind of ["close", "buy", "delete", "send"]) assert.equal(spokenYesCan(kind), false, kind);
  for (const kind of ["open", "resume", "home", "switch"]) assert.equal(spokenYesCan(kind), true, kind);
});

test("the first one, or the last", () => {
  assert.equal(ordinal("the first one", 3), 0);
  assert.equal(ordinal("Number two", 3), 1);
  assert.equal(ordinal("the third", 3), 2);
  assert.equal(ordinal("the last one", 3), 2);
  assert.equal(ordinal("the last one", 2), 1);
  assert.equal(ordinal("the third", 2), null, "there are only two");
  // Core 3.4.0: "one" inside "the second one" no longer wins.
  assert.equal(ordinal("the second one", 3), 1);
  assert.equal(ordinal("the third one", 3), 2);
  assert.equal(ordinal("the third one", 2), null);
  assert.equal(ordinal("i think the one with the boat that I played last week maybe", 3), null);
  assert.equal(noneOfThese("none of these"), true);
  assert.equal(noneOfThese("Neither."), true);
  assert.equal(noneOfThese("the first one"), false);
});

test("silence lets it go, in a fresh line each time", () => {
  const first = leaveLine(null, 0);
  assert.equal(first, "I'll leave it, sir.");
  assert.notEqual(leaveLine(first, 0), first);
  assert.notEqual(declinedLine("Very well, sir.", 0), "Very well, sir.");
});

test("the ring empties over four seconds", () => {
  assert.equal(ringLeft(0), 1);
  assert.equal(ringLeft(2000), 0.5);
  assert.equal(ringLeft(5000), 0);
  assert.equal(ringLeft(Number.NaN), 1);
});

test("each card says when he last played it", () => {
  const now = new Date(2026, 0, 9, 21, 41).getTime();
  assert.equal(cardLine({ installed: true, lastPlayed: now - 86_400_000 }, now), "Played yesterday");
  assert.equal(cardLine({ installed: true, lastPlayed: 0 }, now), "Never played");
  assert.equal(cardLine({ installed: false, lastPlayed: now }, now), "Not installed");
  assert.equal(cardLine({ installed: true, lastPlayed: (now - 3 * 86_400_000) / 1000 }, now), "Played 3 days ago", "seconds work too");
  assert.equal(cardLine({ app: true, installed: false, lastPlayed: now }, now), "Played today");
});

test("the panel's spoken yes is guarded, and a close never opens the mic", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../controls/VoicePanel.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const follow = source.slice(source.indexOf("function followWords"), source.indexOf("function letGo"));
  assert.ok(follow.includes("spokenYesCan(pending.kind)"), "a spoken yes checks what it would do");
  assert.ok(!follow.includes("closeGame"), "nothing in the follow-up closes a game");
  const close = source.slice(source.indexOf("case \"closeGame\""), source.indexOf("case \"music\""));
  assert.ok(!close.includes("askThenFollow") && !close.includes("beginFollow"), "closing waits for A, the mic stays shut");
  // Over a game, A and B belong to the game.
  assert.ok(source.includes("!document.hasFocus()) return false"));
  // Silence lets it go.
  assert.ok(/heard\.reason === "silence"\) \{ letGo\(\)/.test(source));
});
