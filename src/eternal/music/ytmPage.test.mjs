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

// 2.4.0: playing moved to YouTube Music's own player (ytm_player.js, tested in ytmPagePlayer.test.mjs); the bridge's
// 2.3.0 upload driver (pageLoad, pageState, pageControl) and its tests are gone.
test("the bridge no longer plays: it has no player answer and no upload driver", () => {
  const { bridge } = page();
  for (const name of ["player", "pageLoad", "pageState", "pageControl"]) assert.throws(() => bridge.call(name, {}), /unknown/);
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

// Core 4.0.0 (his 3.5.0 tour 14): Up next, X, then A saves it as a playlist.
test("Up next saves as a private playlist by YouTube Music's own create, uploads in it where YouTube Music takes them", async () => {
  const A = "aaaaaaaaaaa", B = "bbbbbbbbbbb", U = "uuuuuuuuuuu";
  const taken = page({ browse: (body) => ({ playlistId: "PLmade1" }) });
  const answer = await taken.bridge.call("savePlaylist", { title: "Saturday, January 9", videoIds: [A, U, B, "bad"], uploads: [U] });
  assert.deepEqual(plain(answer), { saved: true, count: 3, leftOut: 0, playlistId: "PLmade1" });
  assert.equal(taken.sent[0].path, "/playlist/create");
  assert.deepEqual(plain(taken.sent[0].body), { title: "Saturday, January 9", description: "", privacyStatus: "PRIVATE", videoIds: [A, U, B] });
  // YouTube Music turns the list down with an upload in it: made again without, and the answer says one was left out.
  const refused = page({ browse: (body) => { if (body.videoIds.includes(U)) throw new Error("400"); return { playlistId: "PLmade2" }; } });
  const second = await refused.bridge.call("savePlaylist", { title: "Saturday, January 9", videoIds: [A, U, B], uploads: [U] });
  assert.deepEqual(plain(second), { saved: true, count: 2, leftOut: 1, playlistId: "PLmade2" });
  assert.deepEqual(plain(refused.sent.at(-1).body.videoIds), [A, B]);
  // Nothing to save, nothing sent.
  const empty = page();
  assert.equal((await empty.bridge.call("savePlaylist", { title: "x", videoIds: [] })).saved, false);
  assert.equal(empty.sent.length, 0);
});
