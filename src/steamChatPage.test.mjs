import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

// The chat script runs in the Steam client or in Steam's web chat page; here over stand-in stores.
const read = name => readFileSync(new URL("../src-tauri/src/" + name, import.meta.url), "utf8");
const chatScript = read("steam_chat.js"), pageScript = read("steam_chat_web.js");
const me = 7, peer = 42;

function run({ web, unannounced, connected = true, signedIn = me }, request) {
  const sent = [];
  const friend = { accountid: peer, is_friend: true, is_blocked: false };
  const chat = {
    accountid_partner: peer, chat_partner: friend, BIsVoiceAllowed: () => true,
    SendChatMessageInternal: async text => { sent.push(text); return 0; },
    GetMessagesFromTimeRange: async () => ({ messages: [
      { unAccountID: peer, rtTimestamp: 10, strMessage: "Ciao" },
      { unAccountID: me, rtTimestamp: 11, strMessage: "[b]Arrivo[/b]" },
    ] }),
  };
  const app = {
    ready_to_render: true, IsLoadedInClientSharedJSContext: () => !web, GetServerRTime32: () => 100,
    CMInterface: { steamid: { GetAccountID: () => signedIn }, BIsConnected: () => connected },
    FriendStore: { self: { accountid: signedIn }, GetPlayer: () => friend },
    ParentalStore: { BIsFriendsBlocked: () => false }, SettingsStore: { IsSteamInTournamentMode: () => false },
    ChatStore: { GetFriendChat: () => chat },
    VoiceStore: {
      GetActiveOneOnOneVoiceChatAccountID: () => 0, IsVoiceActiveForFriend: () => false, IsAnyVoiceActive: () => false,
      IsMicTestActive: () => false, BPartnerHasRequestedAndIsInOneOnOneChat: () => false,
      InitiateFriendChat() {}, OnUserEndVoiceChat() {},
    },
  };
  const context = vm.createContext({
    window: { g_FriendsUIApp: app, __asterUnannounced: unannounced },
    location: web ? { origin: "https://steamcommunity.com", pathname: "/chat/" }
      : { origin: "https://steamloopback.host", pathname: "/index.html" },
    document: { title: web ? "Steam Chat" : "SharedJSContext" },
    navigator: { userAgent: "Chrome/143", permissions: { query: async () => ({ state: "granted" }) } },
    setTimeout,
  });
  const reply = vm.runInContext("(" + chatScript + ")", context)({ self: me, peer, text: null, ...request });
  return reply.then(value => ({ reply: JSON.parse(JSON.stringify(value)), sent }));
}

test("the same chat is read in the client and in the web page, calls only in the client", async () => {
  const lines = [{ mine: false, timestamp: 10, text: "Ciao" }, { mine: true, timestamp: 11, text: "Arrivo" }];
  const client = (await run({ web: false }, { action: "history" })).reply;
  assert.deepEqual(client.messages, lines);
  assert.equal(client.canVoice, true);
  const page = (await run({ web: true, unannounced: true }, { action: "history" })).reply;
  assert.deepEqual(page.messages, lines);
  assert.deepEqual([page.canSend, page.canVoice, page.voiceActive], [true, false, false]);
});

test("a message goes out once from the web page", async () => {
  const { reply, sent } = await run({ web: true, unannounced: true }, { action: "send", text: "Andiamo?" });
  assert.equal(reply, true);
  assert.deepEqual(sent, ["Andiamo?"]);
});

test("nothing is read or sent when the page would show the player online, or for another account", async () => {
  for (const page of [{ web: true, unannounced: false }, { web: true }, { web: true, unannounced: true, signedIn: 9 }]) {
    const { reply, sent } = await run(page, { action: "send", text: "Andiamo?" });
    assert.match(reply.error, /^session:/);
    assert.deepEqual(sent, []);
  }
});

test("a client that is offline says so before sending, so the web page can take over", async () => {
  const { reply, sent } = await run({ web: false, connected: false }, { action: "send", text: "Andiamo?" });
  assert.equal(reply.error, "steam:steam-offline");
  assert.deepEqual(sent, []);
});

test("the web page never announces a presence", async () => {
  let announced = 0;
  const window = {};
  window.top = window;
  const context = vm.createContext({ window, location: { origin: "https://steamcommunity.com" }, queueMicrotask });
  vm.runInContext(pageScript, context);
  class Friends { SendPersonaStateToServer() { announced++; return true; } }
  class App { constructor() { window.g_FriendsUIApp = this; this.FriendStore = new Friends(); } }
  const app = new App();
  await Promise.resolve();
  assert.equal(window.g_FriendsUIApp, app);
  assert.equal(window.__asterUnannounced, true);
  assert.equal(app.FriendStore.SendPersonaStateToServer(true, "LogonCallback"), true);
  assert.equal(announced, 0);
});
