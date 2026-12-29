// Core 3.5.0 (N0504): the newest save didn't come down, so Core asks before the game starts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { newestMissing, newestWords } from "./newestSave.ts";

test("asked only when a newer save is known to be on the server", () => {
  assert.equal(newestMissing({ state: "failed", rommAt: 200, pcAt: 100 }, false), true);
  assert.equal(newestMissing({ state: "late", rommAt: 200, pcAt: null }, false), true);
  assert.equal(newestMissing({ state: "failed", rommAt: 100, pcAt: 200 }, false), false);
  assert.equal(newestMissing({ state: "failed", rommAt: null, pcAt: 100 }, false), false); // server not answering: today's notice
  assert.equal(newestMissing({ state: "failed", rommAt: null, pcAt: null }, true), true); // he chose the server's save
  assert.equal(newestMissing({ state: "done", rommAt: 200, pcAt: 100 }, true), false);
});

test("Not now comes first and the words are the drawing's", () => {
  const words = newestWords(1000, () => "yesterday, 8:40 PM");
  assert.equal(words.title, "Your newest save didn't come down");
  assert.equal(words.context, "The save on this PC is from yesterday, 8:40 PM.");
  assert.deepEqual(words.rows.map((row) => row.label), ["Not now", "Try again", "Start without it"]);
});

test("Not now keeps the game from starting", () => {
  const api = readFileSync(new URL("./api.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(api, /if \(pick === "not-now"\) return false;/);
  assert.match(api, /onBack: \(\) => done\("not-now"\)/);
});
