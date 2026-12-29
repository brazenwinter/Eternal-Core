// Core 3.5.0 (tour note 14, board T34Xbox): Xbox messages behind a switch that starts off, sent only on his press.
// Run with: node --test src/eternal/friends/xboxMessages.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as rules from "./friendsRules.ts";

const text = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const key = (n) => String(n).padStart(18, "a");

test("the switch starts off, and the friends' last game starts on", () => {
  const settings = text("../settings.ts");
  assert.match(settings, /\n  xboxMessages: false,\n/);
  assert.match(settings, /\n  xboxLastPlayed: true,\n/);
  const rows = text("./xboxRows.ts");
  assert.match(rows, /Xbox messages in Core/);
  assert.match(rows, /Uses your Xbox sign-in\. Microsoft may close this way in/);
  assert.match(rows, /Last game each friend played/);
  assert.match(text("../settingsRows.ts"), /xboxMessageRows\(\)/);
});

test("nothing is asked while the switch is off, and a send happens only from a press", () => {
  const store = text("./xboxMessages.ts");
  assert.match(store, /export const xboxMessagesOn = \(\) => isTauri && eternalSettings\(\)\.xboxMessages === true/);
  for (const fn of ["readXboxInbox", "readXboxThread", "sendXboxMessage"]) {
    const body = store.slice(store.indexOf(`export async function ${fn}`)).split("\n}\n")[0];
    assert.match(body, /xboxMessagesOn\(\)/, `${fn} checks the switch`);
  }
  // The only caller of the send is the chat's own buttons (a quick reply, the field, "send it again").
  const chat = text("./XboxChat.tsx");
  assert.equal((chat.match(/sendXboxMessage\(/g) ?? []).length, 1, "one way to send");
  assert.match(chat, /onClick=\{\(\) => \{ if \(!busy\) void go\(failed\.text, failed\.key\); \}\}/, "sending again waits for his press");
  assert.doesNotMatch(store, /setInterval\([^)]*send/, "nothing sends on a timer");
});

test("a row says what they play, the last game they played, or how they are", () => {
  assert.deepEqual(rules.xboxRowLine({ status: "online", game: "Night Parcel" }, true), { text: "Night Parcel", playing: true });
  assert.deepEqual(rules.xboxRowLine({ status: "offline", lastGame: "Ember Reach" }, true), { text: "Last played {game}", playing: false });
  assert.deepEqual(rules.xboxRowLine({ status: "offline", lastGame: "Ember Reach" }, false), { text: "Offline", playing: false });
  assert.deepEqual(rules.xboxRowLine({ status: "online" }, true), { text: "Online", playing: false });
  assert.deepEqual(rules.xboxRowLine({ status: "idle" }, true), { text: "Away", playing: false });
});

test("the time at a row's end reads like the board: minutes, Yesterday, a weekday, a date", () => {
  const now = new Date(2027, 0, 9, 21, 41).getTime();
  assert.deepEqual(rules.xboxWhen(now - 2 * 60_000, now), { key: "{n} min", vars: { n: 2 } });
  assert.deepEqual(rules.xboxWhen(new Date(2027, 0, 8, 20, 0).getTime(), now), { key: "Yesterday" });
  assert.equal(rules.xboxWhen(new Date(2027, 0, 5, 20, 0).getTime(), now).key, "weekday");
  assert.equal(rules.xboxWhen(new Date(2026, 11, 28, 20, 0).getTime(), now).key, "date");
  assert.equal(rules.xboxWhen(null, now), null);
});

test("unread counts what he hasn't opened here, and only theirs", () => {
  const row = { key: key(1), unread: 2, last: "Still on for nine?", mine: false, at: 1000 };
  assert.equal(rules.xboxUnread(row, {}), 2);
  assert.equal(rules.xboxUnread(row, { [key(1)]: 1000 }), 0, "opened here since");
  assert.equal(rules.xboxUnread({ ...row, at: 2000 }, { [key(1)]: 1000 }), 2, "a newer one counts again");
  assert.equal(rules.xboxUnread({ ...row, mine: true }, {}), 0);
});

test("one small notice per new message, never for what was there at start", () => {
  const first = [{ key: key(1), unread: 1, last: "hi", mine: false, at: 1000 }];
  assert.deepEqual(rules.xboxNewMessages(null, first), [], "the first look only learns");
  const later = [{ key: key(1), unread: 2, last: "Still on for nine?", mine: false, at: 2000 }, { key: key(2), unread: 0, last: "ok", mine: true, at: 3000 }];
  assert.deepEqual(rules.xboxNewMessages(first, later).map((row) => row.key), [key(1)]);
  assert.deepEqual(rules.xboxNewMessages(later, later), []);
});

test("the chat opens on the friend asked for, else the newest unread, else the newest conversation", () => {
  const friends = [{ key: key(1) }, { key: key(2) }, { key: key(3) }];
  const conversations = [{ key: key(1), unread: 0, mine: true, at: 3000 }, { key: key(2), unread: 1, mine: false, at: 2000 }];
  assert.equal(rules.xboxChatFor(key(3), friends, conversations, {}), key(3));
  assert.equal(rules.xboxChatFor("", friends, conversations, {}), key(2));
  assert.equal(rules.xboxChatFor("", friends, conversations, { [key(2)]: 2000 }), key(1));
  assert.equal(rules.xboxChatFor("gone", friends, [], {}), key(1));
});

test("a closed way in is said calmly, and friends stay", () => {
  assert.match(rules.xboxMessagesLine("closed"), /Your friends are still here/);
  assert.equal(rules.xboxMessagesLine("ok"), null);
  assert.equal(rules.xboxTextProblem(" "), "Write something first");
  assert.equal(rules.xboxTextProblem("a".repeat(257)), "Xbox takes up to 256 characters");
  assert.equal(rules.xboxTextProblem("On my way"), null);
});

test("the page wires messages in only with the switch on, and a notice opens the right chat", () => {
  const pane = text("./XboxPane.tsx");
  assert.match(pane, /const messagesOn = useEternal\("xboxMessages"\) === true && !embedded;/);
  assert.match(pane, /if \(messagesOn && friends\) return/);
  const open = text("./noticeOpen.ts");
  assert.match(open, /notice\.media\?\.brand === "xbox" && notice\.media\.kind === "message"/);
  assert.match(open, /openFriends\("xbox", \{ xboxChat: xboxChatOf\(notice\) \}\)/);
  const credits = readFileSync(new URL("../../../docs/eternal/CREDITS.md", import.meta.url), "utf8");
  assert.match(credits, /Xbox messages, Core 3\.5\.0/);
});

test("Core's half never hands an Xbox id or the words to the log", () => {
  const rust = readFileSync(new URL("../../../src-tauri/src/eternal/xbox_messages.rs", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  for (const line of rust.split("\n").filter((entry) => /note\(|log::/.test(entry))) {
    assert.doesNotMatch(line, /\{xuid\}|\{text\}|\{owner\}|\{auth\}|\{key\}/, line.trim());
  }
  assert.match(rust, /BEHIND A SWITCH THAT STARTS OFF/);
});
