// Core 4.0.0 (his 3.5.0 tour 8, "Messages not integrated"): the Xbox page shows "Turn on messages" as its first row until he
// chooses. Run with: node --test src/eternal/friends/xboxOffer.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { offerXboxMessages } from "./friendsRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the offer shows until he chooses, only signed in, never in the Control Center's card", () => {
  const base = { signedIn: true, messages: false, asked: false, embedded: false };
  assert.equal(offerXboxMessages(base), true);
  assert.equal(offerXboxMessages({ ...base, messages: undefined, asked: undefined }), true, "a fresh install offers it");
  assert.equal(offerXboxMessages({ ...base, messages: true }), false, "on: the chat shows instead");
  assert.equal(offerXboxMessages({ ...base, asked: true }), false, "Not now hides it for good");
  assert.equal(offerXboxMessages({ ...base, signedIn: false }), false);
  assert.equal(offerXboxMessages({ ...base, embedded: true }), false);
});

test("the row is the list's first, Not now records the choice, and the Settings switch counts as a choice", () => {
  const pane = read("./XboxPane.tsx");
  const list = pane.slice(pane.indexOf('<SetupScroll label={t("Friends")}'));
  assert.ok(list.indexOf("{offer && <MessagesOffer />}") < list.indexOf('t("Online, {count}"'), "first in the list");
  assert.match(pane, /t\("Turn on messages"\)/);
  assert.match(pane, /t\("Not now"\)/);
  assert.match(pane, /\{ xboxMessages: true, xboxMessagesAsked: true \} : \{ xboxMessagesAsked: true \}/);
  assert.match(read("./xboxRows.ts"), /setEternal\(\{ xboxMessages, xboxMessagesAsked: true \}\)/);
  assert.match(read("../settings.ts"), /xboxMessagesAsked: false,/);
});
