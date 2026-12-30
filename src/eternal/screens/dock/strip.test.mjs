// Core 4.0.0 (board M40Strip): the strip's order, times and merging. Run with: node --test src/eternal/screens/dock/strip.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { CARD_MS, EMPTY_STRIP, MERGE_MS, namesLine, newsAllows, STRIP_MS, STRIP_OUT_MS, stripDone, stripHold, stripPush, stripStep, stripWake, newsItem } from "./strip.ts";


const strip = { news: "strip", nothingOpen: true };
const card = { news: "card", nothingOpen: true };
const msg = (key, title, face = null) => ({ kind: "message", key, title, detail: "hi", face });
const cheevo = (key, title) => ({ kind: "achievement", key, title });
const jump = (key) => ({ kind: "jump", key, title: "Jump to The Bell Stairs?", detail: "You just got there", action: "guide:jump" });

/** Push at a time, then let the strip step. */
const push = (state, item, at, look = strip) => stripStep(stripPush(state, item, at), at, look);

test("one at a time, messages first: message 8 s, achievement 8 s, jump 12 s", () => {
  let state = push(EMPTY_STRIP, jump("j"), 0);
  assert.equal(state.showing.kind, "jump", "alone, it shows at once");
  state = stripPush(state, cheevo("c", "Lantern Bearer"), 100);
  state = stripPush(state, msg("m", "Rhea"), 200);
  state = stripStep(state, 11_999, strip);
  assert.equal(state.showing.kind, "jump", "12 s for a jump");
  state = stripStep(state, 12_000, strip);
  assert.equal(state.showing, null, "it slides away first");
  state = stripStep(state, 12_000 + STRIP_OUT_MS, strip);
  assert.equal(state.showing.kind, "message", "then messages first");
  state = stripStep(state, 12_300 + STRIP_MS.message - 1, strip);
  assert.equal(state.showing.kind, "message");
  state = stripStep(state, 12_300 + STRIP_MS.message, strip);
  state = stripStep(state, 12_300 + STRIP_MS.message + STRIP_OUT_MS, strip);
  assert.equal(state.showing.kind, "achievement");
  assert.equal(STRIP_MS.achievement, 8000);
  assert.equal(STRIP_MS.missable, 8000);
  assert.equal(STRIP_MS.jump, 12_000);
});

test("three of a kind in 10 s become one line, and the one showing rolls over in place", () => {
  let state = push(EMPTY_STRIP, msg("1", "Rhea", "a.png"), 0);
  state = push(state, msg("2", "Kai", "b.png"), 1000);
  assert.equal(state.showing.key, "1");
  assert.equal(state.queue.length, 1);
  state = push(state, msg("3", "Rhea"), 2000);
  assert.equal(state.showing.title, "3 messages");
  assert.equal(state.showing.detail, "from Rhea and Kai");
  assert.deepEqual(state.showing.faces, ["a.png", "b.png"], "the second face slides in beside the first");
  assert.equal(state.since, 2000, "its time starts again");
  assert.equal(state.queue.length, 0, "the queued one went into the line");
  assert.ok(stripWake(state, 2000) === STRIP_MS.message);
});

test("arrivals more than 10 s apart stay apart", () => {
  let state = push(EMPTY_STRIP, msg("1", "Rhea"), 0);
  state = push(state, msg("2", "Kai"), MERGE_MS + 1);
  state = push(state, msg("3", "Jun"), MERGE_MS + 2);
  assert.ok(![state.showing, ...state.queue].some((entry) => entry?.title === "3 messages"));
  assert.equal(state.queue.length + (state.showing ? 1 : 0), 2, "the second and third wait their turn");
  assert.equal(namesLine(["Rhea", "Kai", "Jun", "Tess"]), "Rhea, Kai and 2 others");
  assert.equal(namesLine(["Rhea", "Rhea"]), "Rhea");
});

test("a newer jump replaces the older one; the same item twice shows once", () => {
  let state = push(EMPTY_STRIP, msg("m", "Rhea"), 0);
  state = stripPush(state, jump("a"), 10);
  state = stripPush(state, jump("b"), 20);
  assert.equal(state.queue.filter((entry) => entry.kind === "jump").length, 1);
  assert.equal(state.queue.find((entry) => entry.kind === "jump").key, "b");
  state = stripPush(state, msg("m", "Rhea"), 30);
  assert.equal(state.queue.filter((entry) => entry.key === "m").length, 0, "already showing");
});

test("a full card only with nothing open, 10 s, and a controller arriving stops its timer", () => {
  let state = push(EMPTY_STRIP, msg("m", "Rhea"), 0, { news: "card", nothingOpen: false });
  assert.equal(state.showing.as, "strip", "something open: the strip");
  state = push(EMPTY_STRIP, msg("m", "Rhea"), 0, card);
  assert.equal(state.showing.as, "card");
  assert.equal(stripStep(state, CARD_MS - 1, card).showing?.as, "card");
  assert.equal(stripStep(state, CARD_MS, card).showing, null, "then the page comes back");
  const held = stripHold(state);
  assert.equal(stripStep(held, CARD_MS * 5, card).showing?.as, "card", "Home twice: it waits for A or B");
  assert.equal(stripWake(held, CARD_MS * 5), null);
  assert.equal(stripDone(held, 1).showing, null, "A or B");
  assert.equal(stripHold(push(EMPTY_STRIP, msg("m", "Rhea"), 0, strip)).held, false, "a strip line is never held");
});

test("News off lets messages through and drops the rest", () => {
  assert.equal(newsAllows("message", "off"), true);
  assert.equal(newsAllows("achievement", "off"), false);
  assert.equal(newsAllows("jump", "off"), false);
  let state = stripPush(EMPTY_STRIP, cheevo("c", "Lantern Bearer"), 0);
  state = stripStep(state, 0, { news: "off", nothingOpen: true });
  assert.equal(state.showing, null);
  assert.equal(state.queue.length, 0);
});

test("the news feeder: messages by his Chat setting, achievements, nothing else", () => {
  const message = { id: "n1", category: "steamFriends", media: { kind: "message", detail: "Found the key", icon: "https://x/a.png" } };
  assert.deepEqual(newsItem(message, "Rhea", "direct"), { kind: "message", key: "notice:n1", title: "Rhea", detail: "Found the key", face: "https://x/a.png" });
  assert.equal(newsItem(message, "Rhea", "off"), null);
  const chatter = { id: "n2", category: "discord", message: { key: "New messages in {name}" }, media: { kind: "message", detail: "Game Night" } };
  assert.equal(newsItem(chatter, "New messages in Game Night", "direct"), null, "chatter is only a dot on Friends");
  assert.equal(newsItem(chatter, "New messages in Game Night", "all").kind, "message");
  assert.equal(newsItem({ id: "n3", category: "achievements", media: { kind: "achievement" } }, "Lantern Bearer", "direct").kind, "achievement");
  assert.equal(newsItem({ id: "n4", category: "installs", media: {} }, "Ready", "all"), null);
});
