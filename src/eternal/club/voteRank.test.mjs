// Core 3.4.0 (tour 35). Run with: node --test src/eternal/club/voteRank.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { isClubDiscord, raiseRank, rankingText, toggleRank } from "./voteRank.ts";

test("the club's Discord is recognised by its own addresses only", () => {
  assert.equal(isClubDiscord("https://discord.gg/retroclub"), true);
  assert.equal(isClubDiscord("https://discord.com/invite/retroclub"), true);
  assert.equal(isClubDiscord("https://discord.com/channels/123456789012345678/987654321098765432"), true);
  assert.equal(isClubDiscord("https://discord.com/channels/@me"), false);
  assert.equal(isClubDiscord("https://discord.gg.example.com/x"), false);
  assert.equal(isClubDiscord("http://discord.gg/x"), false);
  assert.equal(isClubDiscord("https://forum.example.com/"), false);
  assert.equal(isClubDiscord(null), false);
});

test("his ranking: add, raise, take out, and the text he pastes", () => {
  let list = toggleRank([], "Okami");
  list = toggleRank(list, "Super Metroid");
  list = raiseRank(list, "Super Metroid");
  assert.deepEqual(list, ["Super Metroid", "Okami"]);
  assert.equal(rankingText("Game of the month", list), "Game of the month\n1. Super Metroid\n2. Okami");
  assert.deepEqual(toggleRank(list, "Okami"), ["Super Metroid"]);
});
