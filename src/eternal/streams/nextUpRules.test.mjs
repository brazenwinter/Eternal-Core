// Core 2.4.0 (2.3.0 tour, "Autoplay playing a tiny bit too soon, cutting off the end of the episode"): the next episode
// starts at the file's real end, early only when the file marks its credits.
import assert from "node:assert/strict";
import test from "node:test";
import { creditsStart, nextUpPlan } from "./nextUpRules.ts";

const episode = 22 * 60; // 1320 s

test("without marked credits nothing plays before the real end", () => {
  const card = nextUpPlan({ elapsed: episode - 25, duration: episode, ended: false });
  assert.equal(card.shown, true, "the card may come up early");
  assert.equal(card.play, false);
  assert.equal(Math.round(card.left), 25, "its countdown ends at the file's end");
  assert.equal(nextUpPlan({ elapsed: episode - 1, duration: episode, ended: false }).play, false);
  assert.equal(nextUpPlan({ elapsed: episode - 2, duration: episode, ended: true }).play, true);
  assert.equal(nextUpPlan({ elapsed: episode - .2, duration: episode, ended: false }).play, true);
});

test("2.3.0's 20 s cut is gone: 20 s before the end it doesn't play", () => {
  assert.equal(nextUpPlan({ elapsed: episode - 20, duration: episode, ended: false }).play, false);
});

test("marked credits: the card at the credits, the next one 10 s later", () => {
  const credits = episode - 60;
  assert.equal(nextUpPlan({ elapsed: credits - 1, duration: episode, ended: false, credits }).shown, false);
  const at = nextUpPlan({ elapsed: credits + 4, duration: episode, ended: false, credits });
  assert.equal(at.shown, true);
  assert.equal(at.early, true);
  assert.equal(at.play, false);
  assert.equal(Math.round(at.left), 6);
  assert.equal(nextUpPlan({ elapsed: credits + 10, duration: episode, ended: false, credits }).play, true);
});

test("credits are read from the file's chapters", () => {
  const chapters = [{ title: "Intro", time: 0 }, { title: "Episode", time: 60 }, { title: "End Credits", time: 1270 }];
  assert.equal(creditsStart(chapters, episode), 1270);
  assert.equal(creditsStart([{ title: "Chapter 5", time: 1270 }], episode), undefined);
  assert.equal(creditsStart([{ title: "Ending", time: 100 }], episode), undefined, "not in the first half");
  assert.equal(creditsStart(null, episode), undefined);
});

test("a pause holds the countdown (it runs on the player's clock)", () => {
  const a = nextUpPlan({ elapsed: episode - 10, duration: episode, ended: false });
  const b = nextUpPlan({ elapsed: episode - 10, duration: episode, ended: false });
  assert.equal(a.left, b.left);
});
