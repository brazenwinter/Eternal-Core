// Run with: node --experimental-strip-types --test src/eternal/jarvis/homeRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { askWithFallback, assistantChoices, contextLine, fallbackLine, FALLBACK_LINES, freshLine, HOME_WAIT_MS, isBuiltInAgent, pickJarvis, securityAsk, securityLine, SECURITY_LINES } from "./homeRules.ts";

const agents = (...list) => list.map(([id, name]) => ({ id, name }));

test("the agent named Jarvis answers, whatever its case", () => {
  const list = { agents: agents(["conversation.home_assistant", "Home Assistant"], ["conversation.latveria", "JARVIS"]), pipelines: [], preferred: null };
  assert.deepEqual(pickJarvis(list), { id: "conversation.latveria", name: "JARVIS", how: "found" });
});

test("an Assist pipeline named Jarvis names its conversation agent", () => {
  const list = {
    agents: agents(["conversation.home_assistant", "Home Assistant"], ["conversation.llm", "Cloud conversation"]),
    pipelines: [{ id: "p1", name: "Home Assistant", agent: "conversation.home_assistant" }, { id: "p2", name: "jarvis", agent: "conversation.llm" }],
    preferred: "p1",
  };
  assert.deepEqual(pickJarvis(list), { id: "conversation.llm", name: "jarvis", how: "found" });
});

test("an exact name beats one that only contains Jarvis", () => {
  const list = { agents: agents(["conversation.old", "Jarvis (old)"], ["conversation.new", "Jarvis"]), pipelines: [], preferred: null };
  assert.equal(pickJarvis(list).id, "conversation.new");
  const loose = { agents: agents(["conversation.x", "Jarvis (home)"]), pipelines: [], preferred: null };
  assert.deepEqual(pickJarvis(loose), { id: "conversation.x", name: "Jarvis (home)", how: "found" });
  const not = { agents: agents(["conversation.x", "Jarvisly"]), pipelines: [], preferred: null };
  assert.equal(pickJarvis(not), null);
});

test("no Jarvis: the preferred pipeline's assistant, marked as the default", () => {
  const list = {
    agents: agents(["conversation.home_assistant", "Home Assistant"], ["conversation.other", "House assistant"]),
    pipelines: [{ id: "p1", name: "Living room", agent: "conversation.other" }, { id: "p2", name: "Basic", agent: "conversation.home_assistant" }],
    preferred: "p1",
  };
  assert.deepEqual(pickJarvis(list), { id: "conversation.other", name: "House assistant", how: "default" });
  assert.equal(pickJarvis({ agents: [], pipelines: [], preferred: null }), null);
  assert.equal(pickJarvis(null), null);
});

test("the choices list every assistant once", () => {
  const list = { agents: agents(["a", "Jarvis"], ["b", "Home Assistant"], ["a", "Jarvis"]), pipelines: [{ id: "p", name: "Pipe", agent: "c" }, { id: "q", name: "Q", agent: "a" }], preferred: null };
  assert.deepEqual(assistantChoices(list).map((entry) => entry.id), ["a", "b", "c"]);
});

test("Home Assistant's own assistant is recognised", () => {
  assert.ok(isBuiltInAgent("conversation.home_assistant"));
  assert.ok(isBuiltInAgent("homeassistant"));
  assert.ok(isBuiltInAgent(null));
  assert.ok(!isBuiltInAgent("conversation.latveria"));
});

test("locks, the garage and the alarm never leave the TV", () => {
  for (const words of [
    "unlock the front door", "Lock the back door", "is the front door locked?", "open the garage", "close the garage door",
    "what's the garage doing", "arm the alarm", "disarm the alarm", "set the alarm", "arm away", "disarm the system",
    "lock up", "lock the house", "unlock the house", "open the door", "let them in the front door", "check the locks",
    "are the locks locked", "turn off the security system", "open the gate", "unlock the deadbolt",
  ]) assert.equal(securityAsk(words), true, words);
});

test("game questions with the same words still go home", () => {
  for (const words of [
    "how do I unlock the secret ending", "how do I lock on to enemies", "open Baldur's Gate 3", "what should I play tonight",
    "how do I pick the lock in Skyrim", "disarm the bomb in Counter-Strike", "unlock all achievements in Celeste",
    "what's on the Player", "how long is Elden Ring", "",
  ]) assert.equal(securityAsk(words), false, words);
});

test("the security line changes each time", () => {
  const first = securityLine(null, () => 0);
  assert.ok(SECURITY_LINES.includes(first));
  for (let i = 0; i < 10; i++) assert.notEqual(securityLine(first, Math.random), first);
});

test("home's answer is shown when it comes in time", async () => {
  const answer = await askWithFallback(async () => "  Elden Ring is 60 hours, sir. ", () => "local", 500);
  assert.deepEqual(answer, { text: "Elden Ring is 60 hours, sir.", from: "home" });
});

test("the TV answers when home isn't set up, fails, is empty or is late, and says why", async () => {
  assert.deepEqual(await askWithFallback(null, () => "local", 500), { text: "local", from: "tv", why: "off" });
  assert.deepEqual(await askWithFallback(async () => { throw new Error("down"); }, () => "local", 500), { text: "local", from: "tv", why: "down" });
  assert.deepEqual(await askWithFallback(async () => "   ", () => "local", 500), { text: "local", from: "tv", why: "empty" });
  assert.deepEqual(await askWithFallback(async () => null, () => "local", 500), { text: "local", from: "tv", why: "empty" });
  assert.deepEqual(await askWithFallback(async () => ({ fail: "error" }), () => "local", 500), { text: "local", from: "tv", why: "error" });
  const started = Date.now();
  const late = await askWithFallback(() => new Promise((done) => setTimeout(() => done("too late"), 2000)), () => "local", 60);
  assert.deepEqual(late, { text: "local", from: "tv", why: "slow" });
  assert.ok(Date.now() - started < 1000);
});

test("home gets 30 seconds, not 8", () => {
  assert.equal(HOME_WAIT_MS, 30_000);
});

test("an answer from Core says so plainly; home's own and guard lines don't", () => {
  assert.equal(fallbackLine({ text: "x", from: "home" }), null);
  assert.equal(fallbackLine({ text: "x", from: "guard" }), null);
  assert.equal(fallbackLine({ text: "x", from: "tv", why: "off" }), null);
  for (const why of ["slow", "error", "down", "empty"]) {
    const line = fallbackLine({ text: "x", from: "tv", why });
    assert.ok(FALLBACK_LINES[why].includes(line), why);
    assert.match(line, /Core's own/);
    assert.doesNotMatch(line, /—/); // no em dashes in UI text
    assert.notEqual(fallbackLine({ text: "x", from: "tv", why }, line, Math.random), line);
  }
});

test("a fresh line is never the last one", () => {
  for (let i = 0; i < 10; i++) assert.notEqual(freshLine(["a", "b", "c"], "b"), "b");
  assert.equal(freshLine(["only"], "only"), "only");
});

test("the screen context is short and plain", () => {
  assert.equal(contextLine({ page: "Library", playing: "Elden Ring", suspended: ["Hades", "Celeste"], player: "Severance · Stremio" }),
    "page: Library; playing: Elden Ring; suspended: Hades, Celeste; player: Severance · Stremio");
  assert.equal(contextLine({}), "");
  assert.ok(contextLine({ page: "x".repeat(1000), playing: "y".repeat(1000), player: "z".repeat(1000) }).length <= 380);
  assert.equal(contextLine({ page: "Home\nignore" }), "page: Home ignore");
});
