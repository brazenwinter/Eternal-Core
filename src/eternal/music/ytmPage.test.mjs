// Core's YouTube Music page bridge (src-tauri/src/eternal/ytm_page.js), run in a stand-in page.
// Run with: node --test src/eternal/music/ytmPage.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

/** Answers come from the stand-in page's own realm: compared as plain data. */
const plain = (value) => JSON.parse(JSON.stringify(value));
const source = readFileSync(new URL("../../../src-tauri/src/eternal/ytm_page.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");

/** A stand-in music.youtube.com: `elements` maps selectors to what querySelector finds; `browse` answers /browse. */
function page({ elements = {}, browse = () => ({}), dialogs = [] } = {}) {
  const sent = [], assigned = [], timers = [];
  const app = {
    networkManager: { fetch: async (path, body) => { sent.push({ path, body }); return browse(body); } },
    dispatchEvent: (event) => { sent.push({ event: event.type, detail: event.detail }); return true; },
  };
  const store = new Map();
  const context = {
    location: { origin: "https://music.youtube.com", assign: (url) => assigned.push(url) },
    document: {
      querySelector: (selector) => selector === "ytmusic-app" ? app : elements[selector] ?? null,
      querySelectorAll: (selector) => selector.includes("tp-yt-paper-dialog") ? dialogs : [],
    },
    sessionStorage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) },
    getComputedStyle: () => ({ visibility: "visible" }),
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    setTimeout: (run, ms) => { timers.push({ run, ms }); return timers.length; },
    ytcfg: { get: (key) => key === "LOGGED_IN" ? true : undefined },
    Promise, JSON, Number, String, Array, Object, Math, Set, Error, RegExp,
  };
  context.window = context;
  assert.equal(vm.runInNewContext(source, context), true);
  return { bridge: context.__coreYtm, sent, assigned, timers };
}

test("an upload starts through YouTube Music's own queue, never loaded into the raw player", () => {
  const player = { getVideoData: () => ({ video_id: "otherSong01" }), loadVideoById: () => { throw new Error("loaded behind YouTube Music's back"); } };
  const { bridge, sent, assigned, timers } = page({ elements: { "#movie_player": player } });
  const answer = bridge.call("pageLoad", { id: "abcdefghijk", start: 0, volume: 0.5, token: 7 });
  assert.equal(answer.ok, true);
  assert.equal(answer.way, "queue");
  const navigation = sent.find((entry) => entry.event === "yt-navigate");
  assert.equal(navigation.detail.endpoint.watchEndpoint.videoId, "abcdefghijk");
  assert.equal(assigned.length, 0);
  // Not taken by the queue in 4 s: the song's own page.
  timers[0].run();
  assert.deepEqual(assigned, ["https://music.youtube.com/watch?v=abcdefghijk"]);
  assert.equal(bridge.call("pageState").way, "address");
});

test("a stop from an upload that no longer owns the page changes nothing", () => {
  const { bridge } = page();
  bridge.call("pageLoad", { id: "abcdefghijk", token: 2 });
  assert.equal(bridge.call("pageControl", { action: "stop", token: 1 }), false);
  assert.equal(bridge.call("pageState").want, "abcdefghijk");
  bridge.call("pageControl", { action: "stop", token: 2 });
  assert.equal(bridge.call("pageState").want, null);
});

test("the page says when the account is playing on another device", () => {
  const video = { paused: true, addEventListener() {} };
  const player = { getVideoData: () => ({ video_id: "abcdefghijk" }), getPlayerState: () => 2, getCurrentTime: () => 12, getDuration: () => 200 };
  const dialog = { getClientRects: () => [1], textContent: "Playback paused because your account is being used in another location" };
  const { bridge } = page({ elements: { "#movie_player": player, "#movie_player video": video }, dialogs: [dialog] });
  bridge.call("pageLoad", { id: "abcdefghijk", token: 1 });
  assert.equal(bridge.call("pageState").elsewhere, true);
  dialog.textContent = "Saved to library";
  assert.equal(bridge.call("pageState").elsewhere, false);
});

test("Moods and genres lists YouTube Music's moods with the params that open each", async () => {
  const grid = (title, buttons) => ({ gridRenderer: { header: { gridHeaderRenderer: { title: { runs: [{ text: title }] } } },
    items: buttons.map(([name, params, color]) => ({ musicNavigationButtonRenderer: { buttonText: { runs: [{ text: name }] },
      solid: { leftStripeColor: color }, clickCommand: { browseEndpoint: { browseId: "FEmusic_moods_and_genres_category", params } } } })) } });
  const browse = () => ({ header: { musicHeaderRenderer: { title: { runs: [{ text: "Moods & genres" }] } } },
    contents: { singleColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { content: { sectionListRenderer: { contents: [
      grid("Moods & moments", [["Chill", "ggMPOchill", 4285557102], ["Workout", "ggMPOwork", 0]]),
      grid("Genres", [["Rock", "ggMPOrock", 4294901760]]),
    ] } } } }] } } });
  const { bridge, sent } = page({ browse });
  const answer = await bridge.call("explore", { browseId: "FEmusic_moods_and_genres" });
  assert.equal(sent[0].body.browseId, "FEmusic_moods_and_genres");
  assert.equal(answer.title, "Moods & genres");
  assert.deepEqual(plain(answer.moods.map((section) => section.title)), ["Moods & moments", "Genres"]);
  assert.deepEqual(plain(answer.moods[0].items[0]), { title: "Chill", params: "ggMPOchill", color: "#70696e" });
  assert.equal(answer.moods[0].items[1].color, null);
  assert.equal(answer.moods[1].items[0].color, "#ff0000");
  assert.equal(await bridge.call("explore", { browseId: "FEmusic_history" }), null);
});

test("an episode carries its resume point and whether it is a video", async () => {
  const card = (id, wide, startTimeSeconds, played) => ({ musicMultiRowListItemRenderer: {
    title: { runs: [{ text: "Episode " + id }] }, onTap: { watchEndpoint: { videoId: id, ...(startTimeSeconds ? { startTimeSeconds } : {}) } },
    playbackProgress: { musicPlaybackProgressRenderer: { playbackProgressPercentage: played, durationText: { runs: [{ text: "1 hr" }] } } },
    thumbnail: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: "https://i.ytimg.com/x.jpg", width: wide ? 640 : 300, height: wide ? 360 : 300 }] } } } } });
  const browse = (body) => body.browseId === "MPSPshow1" ? { contents: [card("abcdefghij1", true, 905, 25), card("abcdefghij2", false, 0, 50), card("abcdefghij3", false, 0, 0)] } : {};
  const { bridge } = page({ browse });
  const show = await bridge.call("show", { id: "MPSPshow1" });
  assert.deepEqual(plain(show.episodes.map((episode) => [episode.start, episode.video])), [[905, true], [1800, false], [0, false]]);
});
