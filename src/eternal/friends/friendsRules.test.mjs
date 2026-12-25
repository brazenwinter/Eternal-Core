// Core 3.3.0: the Friends page and widget's rules. Run with: node --test src/eternal/friends/friendsRules.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as rules from "./friendsRules.ts";

const text = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const key = (n) => String(n).padStart(18, "0");
const events = (messages = []) => ({ people: [], messages, games: [], rooms: [], calls: [] });

test("L2 and R2 go round the three services; the widget's pages stop at the ends and skip what isn't signed in", () => {
  assert.equal(rules.turnFriends("discord", 1), "steam");
  assert.equal(rules.turnFriends("discord", -1), "xbox");
  assert.equal(rules.turnFriends("xbox", 1), "discord");
  assert.equal(rules.stepFriends("discord", 1, ["discord", "xbox"]), "xbox");
  assert.equal(rules.stepFriends("xbox", 1, ["discord", "xbox"]), null);
  assert.equal(rules.stepFriends("discord", -1, ["discord", "xbox"]), null);
  assert.equal(rules.serviceOr("nope"), "discord");
});

test("with nothing kept, the page opens on the first service signed in", () => {
  assert.equal(rules.firstSignedIn({ discord: false, steam: true, xbox: true }), "steam");
  assert.equal(rules.firstSignedIn({ discord: false, steam: false, xbox: true }), "xbox");
  assert.equal(rules.firstSignedIn({ discord: true, steam: true, xbox: false }), "discord");
  assert.equal(rules.firstSignedIn({ discord: false, steam: false, xbox: false }), "discord", "nobody anywhere: Discord's own sign-in");
});

test("Steam's Messages draws more people as he goes down, like Friends", () => {
  const pane = text("./SteamPane.tsx");
  assert.match(pane, /conversations\.slice\(0, drawn\)/);
  assert.match(pane, /place === "messages" \? conversations/);
});

test("it keeps his place from one service to the next", () => {
  assert.equal(rules.placeOfDiscord("friends"), "friends");
  assert.equal(rules.placeOfDiscord("dms"), "messages");
  assert.equal(rules.placeOfDiscord("servers"), "friends");
  assert.equal(rules.placeOfDiscord(undefined, "messages"), "messages");
  assert.equal(rules.discordSectionFor("messages", "friends"), "dms");
  assert.equal(rules.discordSectionFor("friends", "servers"), null, "he left Discord on Servers and comes back to Servers");
  assert.equal(rules.discordSectionFor("settings", "settings"), null);
  assert.equal(rules.discordSectionFor("friends", undefined), "friends");
});

test("it opens on the service used last, or the one with something unread", () => {
  assert.equal(rules.openingService("steam", {}), "steam");
  assert.equal(rules.openingService("discord", { steam: 2 }), "steam");
  assert.equal(rules.openingService("steam", { steam: 1, discord: 3 }), "steam");
});

test("a chat seen in Core isn't unread again until something new arrives", () => {
  const now = events([{ key: key(1), count: 2, at: 100, text: "hi" }, { key: key(2), count: 1, at: 200 }]);
  assert.deepEqual(rules.unreadChats(now, {}).map((chat) => chat.key), [key(2), key(1)], "newest first");
  const seen = rules.seeChat({}, now, key(1));
  assert.deepEqual(rules.unreadChats(now, seen).map((chat) => chat.key), [key(2)]);
  assert.equal(rules.seeChat(seen, now, key(1)), seen, "nothing changed");
  assert.deepEqual(rules.unreadChats(events([{ key: key(1), count: 3, at: 100 }]), seen).length, 1, "one more message");
  assert.deepEqual(rules.unreadChats(events([{ key: key(1), count: 1, at: 300 }]), seen).length, 1, "read in Steam, then a new one");
  assert.deepEqual(rules.keepListed(seen, events()), {});
  assert.equal(rules.keepListed(seen, now), seen);
  assert.deepEqual(rules.readSeen(JSON.stringify(seen)), seen);
  for (const odd of [null, "", "[1]", "{\"x\":1}", "{\"__proto__\":{\"at\":1,\"count\":1}}", "nope"]) assert.deepEqual(rules.readSeen(odd), {});
});

test("conversations: who waits, then the chats opened lately, then who is on; nobody twice", () => {
  const friends = [{ key: "a", name: "A", status: "online" }, { key: "b", name: "B", status: "offline" }, { key: "c", name: "C", status: "idle" }, { key: "d", name: "D", status: "offline" }];
  const order = rules.conversationOrder(friends, [{ key: "c", count: 1, at: 1 }, { key: "gone", count: 1, at: 1 }], ["b", "c"]);
  assert.deepEqual(order.map((friend) => friend.key), ["c", "b", "a"]);
  assert.deepEqual(rules.conversationOrder(friends, [], [], "d").map((friend) => friend.key), ["d", "a", "c"], "the open chat stays listed");
  assert.deepEqual(rules.rememberChat(["a", "b"], "b"), ["b", "a"]);
  assert.equal(rules.rememberChat(Array.from({ length: 30 }, (_, n) => "k" + n), "x").length, 20);
});

test("Steam's text rules are the ones the backend checks", () => {
  for (const good of ["On my way", "Andiamo? \"Sì\" 😊", "è".repeat(500)]) assert.equal(rules.steamTextProblem(good), null);
  for (const bad of ["", "  ", "è".repeat(501), " /me", "[url]x", "a\nb", "x\0"]) assert.ok(rules.steamTextProblem(bad), JSON.stringify(bad));
  for (const reply of rules.STEAM_QUICK_REPLIES) assert.equal(rules.steamTextProblem(reply), null);
  const rust = text("../../../src-tauri/src/steam_chat.rs");
  assert.match(rust, /chars\(\)\.count\(\) <= 500/);
  assert.match(rust, /starts_with\('\/'\)/);
});

test("bubbles: a time at the end of a run, a day where it changes", () => {
  const day = (seconds) => String(Math.floor(seconds / 86400));
  const line = (timestamp, mine) => ({ text: "x", mine, timestamp });
  const drawn = rules.chatBubbles([line(10, false), line(20, false), line(30, true), line(1000, true), line(90000, true)], day);
  assert.deepEqual(drawn.map((entry) => entry.time), [false, true, true, true, true]);
  assert.deepEqual(drawn.map((entry) => entry.day), [true, false, false, false, true]);
  assert.equal(rules.callTime(0, 760_000), "12:40");
  assert.equal(rules.callTime(0, 3_723_000), "1:02:03");
  assert.equal(rules.callTime(5000, 0), "0:00");
});

test("what stands between Core and Steam's chat, the switch before a closed Steam", () => {
  assert.equal(rules.steamBlock(null), null);
  assert.equal(rules.steamBlock({ installed: false, running: false, remoteControl: false }), "missing");
  assert.equal(rules.steamBlock({ installed: true, running: false, remoteControl: false }), "switch");
  assert.equal(rules.steamBlock({ installed: true, running: false, remoteControl: true }), "closed");
  assert.equal(rules.steamBlock({ installed: true, running: true, remoteControl: true }), null);
});

test("Xbox: a short absence keeps the list, an ended sign-in never does, every reason has its line", () => {
  const friends = [{ key: "a", name: "A", status: "online" }];
  const good = rules.xboxNext({ state: "loading", good: 0 }, { state: "ok", friends }, 1000);
  assert.deepEqual(good, { state: "ok", friends, good: 1000 });
  assert.equal(rules.xboxNext(good, { state: "offline", friends: [] }, 2000).friends, friends);
  assert.equal(rules.xboxNext(good, { state: "offline", friends: [] }, 1000 + rules.XBOX_KEEP_MS).friends, undefined);
  for (const state of ["expired", "refused", "signedOut"]) assert.equal(rules.xboxNext(good, { state, friends: [] }, 1001).friends, undefined, state);
  for (const state of ["expired", "refused", "busy", "offline", "unreadable"]) assert.ok(rules.xboxLine(state), state);
  assert.equal(rules.xboxLine("ok"), null);
});

test("an Xbox friend's game is found in the library by its title", () => {
  const games = [{ name: "Halo Infinite", installed: false }, { name: "Halo Infinite™", installed: true }, { name: "Notes", kind: "app" }, { name: "Hidden", hidden: true }];
  assert.equal(rules.libraryByTitle(games, "Halo Infinite (PC)"), games[1]);
  for (const none of ["Notes", "Hidden", "", null, "Halo"]) assert.equal(rules.libraryByTitle(games, none), undefined);
});

test("the two chatty notices start off in Core, and his own choice always wins", () => {
  assert.deepEqual(rules.coreSteamNotify(undefined, true), { online: false });
  assert.deepEqual(rules.coreSteamNotify({ online: true, messages: false }, true), { online: true, messages: false });
  assert.equal(rules.coreSteamNotify(undefined, false), undefined);
  assert.match(text("../settings.ts"), /steamFriendStarts: false,/);
});

test("a friend starts a game: once, never on the first read, never a whole list at once", () => {
  const on = (n, appid, status = "online") => ({ key: "f" + n, name: "F" + n, status, appid });
  assert.deepEqual(rules.gameStarts(null, [on(1, 10)]), []);
  assert.deepEqual(rules.gameStarts([on(1)], [on(1, 10)]).map((friend) => friend.key), ["f1"]);
  assert.deepEqual(rules.gameStarts([on(1, 10)], [on(1, 10)]), []);
  assert.deepEqual(rules.gameStarts([on(1, 10)], [on(1, 20)]).length, 1, "another game");
  assert.deepEqual(rules.gameStarts([on(1, 10)], [on(1)]), [], "stopping is no news");
  assert.deepEqual(rules.gameStarts([], [on(1, 10)]), [], "a friend new to the list");
  const many = Array.from({ length: 8 }, (_, n) => n);
  assert.deepEqual(rules.gameStarts(many.map((n) => on(n)), many.map((n) => on(n, 10))), []);
});

test("a long list is drawn in steps, ahead of the focus", () => {
  assert.equal(rules.rowsDrawn(60, 10, 400), 60);
  assert.equal(rules.rowsDrawn(60, 46, 400), 120);
  assert.equal(rules.rowsDrawn(360, 350, 400), 400);
  assert.equal(rules.rowsDrawn(60, 59, 60), 60);
});

test("Xbox is read only: Core has no way to send there, and says nothing of an id or a sign-in in the log", () => {
  const rust = text("../../../src-tauri/src/eternal/xbox_friends.rs");
  const live = rust.slice(0, rust.indexOf("#[cfg(test)]"));
  assert.doesNotMatch(live, /xblmessaging|\/messages|\.put\(|\.delete\(|\.patch\(/);
  const posts = [...live.matchAll(/\.post\((\w+)\)/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(posts)].sort(), ["PRESENCE", "PROFILE"], "the only posts are Microsoft's two batch reads");
  for (const line of live.split("\n").filter((entry) => /note\(|log::/.test(entry))) assert.doesNotMatch(line, /\{(?:auth|owner|id|name|body)\b/, line);
  const page = text("./XboxPane.tsx");
  assert.doesNotMatch(page, /steam_chat|Write a message|TextPrompt/);
});

test("Steam's own Friends widget is gone in Core's look, its id kept so saved lists stay whole", async () => {
  const { RETIRED_CORE_WIDGETS } = await import("../controlCenter/ids.ts");
  assert.ok(RETIRED_CORE_WIDGETS.includes("steamFriends"));
  assert.match(text("../../aster.ts"), /DEFAULT_WIDGETS[^\n]*"steamFriends"/);
  assert.match(text("../../components/ControlCenterWidgets.tsx"), /case "steamFriends": return <SteamFriendsPreview/, "Aster mode keeps the card");
});
