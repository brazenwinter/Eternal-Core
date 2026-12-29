// Core 3.4.0 (drawing 25). Run with: node --test src/eternal/streams/busyRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { busyMinutes, carryOnPick, hostOf, saysTooMany } from "./busyRules.ts";

test("busy for as long as asked, 1 to 30 minutes", () => {
  assert.equal(busyMinutes(undefined), 5);
  assert.equal(busyMinutes(0), 1);
  assert.equal(busyMinutes(90), 30);
  assert.equal(busyMinutes(12.4), 12);
});

test("a link's server is its host", () => {
  assert.equal(hostOf("https://User:pw@Cdn.Example.com:8443/a/b?c"), "cdn.example.com");
  assert.equal(hostOf("magnet:?xt=urn:btih:abc"), undefined);
});

test("too many requests is read from the player's words", () => {
  assert.equal(saysTooMany("https: HTTP error 429 Too Many Requests"), true);
  assert.equal(saysTooMany("HTTP error 404 Not Found"), false);
});

test("the next ready link of the same quality, else a smaller one, never a tried or busy one", () => {
  const ways = [
    { index: 0, height: 2160, ready: true, tried: true, busy: false, playable: true },
    { index: 1, height: 1080, ready: true, tried: false, busy: false, playable: true },
    { index: 2, height: 2160, ready: true, tried: false, busy: true, playable: true },
    { index: 3, height: 2160, ready: false, tried: false, busy: false, playable: true },
    { index: 4, height: 2160, ready: true, tried: false, busy: false, playable: true },
  ];
  assert.equal(carryOnPick(ways, [0, 1, 2, 3, 4], 2160), 4);
  assert.equal(carryOnPick(ways.filter((w) => w.index !== 4), [0, 1, 2, 3], 2160), 1);
  assert.equal(carryOnPick(ways.slice(0, 1), [0], 2160), -1);
});
