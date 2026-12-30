// Core 2.4.0: YouTube Music's own player in Core's page (src-tauri/src/eternal/ytm_player.js): the page's events as
// Core's player state, Core's queue changes as the app's own queue actions, and the driver in a stand-in page.
// Run with: node --test src/eternal/music/ytmPagePlayer.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { applyQueueChange } from "./queueOps.ts";

const plain = (value) => JSON.parse(JSON.stringify(value));
const source = readFileSync(new URL("../../../src-tauri/src/eternal/ytm_player.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

/** The pure helpers, loaded in a realm with no page (the driver stays out). */
function pure() {
  const context = {};
  assert.equal(vm.runInNewContext(source, context), null);
  return context.__coreYtmMap;
}

/** A queue item as YouTube Music's store keeps it. */
const renderer = (id, { selected = false, upload = false, wrapped = false } = {}) => {
  const body = {
    videoId: id, selected, title: { runs: [{ text: `Song ${id.slice(0, 1)}` }] },
    longBylineText: { runs: [{ text: "Artist", navigationEndpoint: { browseEndpoint: { browseId: "UCartist" } } }, { text: " • " },
      { text: "Album", navigationEndpoint: { browseEndpoint: { browseId: "MPREb_album" } } }] },
    lengthText: { runs: [{ text: "3:05" }] }, thumbnail: { thumbnails: [{ url: "https://i.ytimg.com/vi/x/hq.jpg", width: 120, height: 120 }] },
    navigationEndpoint: { watchEndpoint: { videoId: id, watchEndpointMusicSupportedConfigs: { watchEndpointMusicConfig: { musicVideoType: upload ? "MUSIC_VIDEO_TYPE_PRIVATELY_OWNED_TRACK" : "MUSIC_VIDEO_TYPE_ATV" } } } },
  };
  return wrapped ? { playlistPanelVideoWrapperRenderer: { primaryRenderer: { playlistPanelVideoRenderer: body } } } : { playlistPanelVideoRenderer: body };
};
const A = "aaaaaaaaaaa", B = "bbbbbbbbbbb", C = "ccccccccccc", D = "ddddddddddd", R = "rrrrrrrrrrr";

test("the page's player state becomes Core's: playing, paused, loading, ended, elsewhere, an ad", () => {
  const map = pure();
  const entry = map.entryOf(map.rendererOf(renderer(A)), 0);
  const base = { code: 1, data: { video_id: A, title: "Raw title", author: "Raw artist" }, time: 42, duration: 185, volume: 70, entry, repeat: "all" };
  const playing = plain(map.nowOf(base));
  assert.equal(playing.videoId, A);
  assert.equal(playing.title, "Song a");
  assert.equal(playing.artist, "Artist");
  assert.equal(playing.album, "Album");
  assert.equal(playing.cover, "https://i.ytimg.com/vi/x/hq.jpg");
  assert.equal(playing.elapsed, 42);
  assert.equal(playing.duration, 185);
  assert.equal(playing.volume, 0.7);
  assert.deepEqual([playing.playing, playing.loading, playing.repeat, playing.engine], [true, false, "all", "page"]);
  assert.deepEqual([map.nowOf({ ...base, code: 2 }).playing, map.nowOf({ ...base, code: 2 }).loading], [false, false]);
  assert.deepEqual([map.nowOf({ ...base, code: 3 }).playing, map.nowOf({ ...base, code: 3 }).loading], [true, true]);
  assert.equal(map.nowOf({ ...base, code: 0 }).playing, false);
  // Asked for a song the page doesn't have yet: that song shows, loading, from Core's own list.
  const asked = plain(map.nowOf({ ...base, want: B, wantItem: { id: B, title: "Next one", artist: "Someone", art: "https://x/y.jpg", seconds: 200 } }));
  assert.deepEqual([asked.videoId, asked.title, asked.artist, asked.loading, asked.elapsed, asked.duration], [B, "Next one", "Someone", true, 0, 200]);
  const away = plain(map.nowOf({ ...base, elsewhere: true }));
  assert.deepEqual([away.playing, away.elsewhere, away.notice], [false, true, map.ELSEWHERE_LINE]);
  assert.equal(map.nowOf({ ...base, ad: true }).notice, map.AD_LINE);
  assert.equal(map.nowOf({ code: -1, data: {} }), null);
});

test("YouTube Music's queue becomes Core's: the song selected, Up next, copies of one song kept apart", () => {
  const map = pure();
  const items = [renderer(R), renderer(A, { selected: true }), renderer(B, { upload: true, wrapped: true }), renderer(C), renderer(B)];
  const queue = plain(map.queueOf(items, A));
  assert.equal(queue.current.id, `${A}#0`);
  assert.deepEqual(queue.next.map((entry) => entry.id), [`${B}#0`, `${C}#0`, `${B}#1`]);
  assert.equal(queue.next[0].upload, true);
  assert.equal(queue.next[0].seconds, 185);
  assert.equal(queue.next[0].uri, `/watch?v=${B}`);
  assert.equal(queue.total, 3);
  assert.equal(map.locate(items, `${B}#1`), 4);
  assert.equal(map.locate(items, `${D}#0`), -1);
  // Nothing marked selected: the song the player has.
  assert.equal(map.selectedIndex([renderer(A), renderer(B)], B), 1);
  assert.deepEqual(["REPEAT_MODE_ONE", "ALL", "Repeat off", ""].map(map.repeatOf), ["one", "all", "off", "off"]);
});

test("Core's Up next changes become the app's own queue actions", () => {
  const map = pure();
  const items = [renderer(R), renderer(A, { selected: true }), renderer(B), renderer(C), renderer(D)];
  assert.deepEqual(plain(map.queueSteps({ action: "remove", id: `${C}#0` }, items, A).steps), [{ type: "REMOVE_ITEM", payload: 3 }]);
  // Core's `to` counts Up next from the song after the one playing.
  assert.deepEqual(plain(map.queueSteps({ action: "move", id: `${B}#0`, to: 2 }, items, A).steps), [{ type: "MOVE_ITEM", payload: { fromIndex: 2, toIndex: 4 } }]);
  assert.deepEqual(plain(map.queueSteps({ action: "move", id: `${D}#0`, to: 0 }, items, A).steps), [{ type: "MOVE_ITEM", payload: { fromIndex: 4, toIndex: 2 } }]);
  const jump = plain(map.queueSteps({ action: "jump", id: `${C}#0` }, items, A));
  assert.deepEqual(jump.steps, [{ type: "SET_INDEX", payload: 3 }]);
  assert.equal(jump.target, C);
  assert.deepEqual(plain(map.queueSteps({ action: "next" }, items, A)), { fetch: true, insertAt: 2, steps: [] });
  assert.deepEqual(plain(map.queueSteps({ action: "add" }, items, A)), { fetch: true, insertAt: 5, steps: [] });
  assert.equal(map.queueSteps({ action: "remove", id: `${A}#5` }, items, A).missing, true);
  assert.deepEqual(plain(map.queueSteps({ action: "remove", id: `${A}#0` }, items, A).steps), []); // never the song playing
  assert.deepEqual(plain(map.addAction([{ x: 1 }], 2, 9)), { type: "ADD_ITEMS", payload: { nextQueueItemId: 9, index: 2, items: [{ x: 1 }], shuffleEnabled: false, shouldAssignIds: true } });
});

test("the app's queue ends up as the screens show it at once (queueOps.ts)", () => {
  const map = pure();
  const reduce = (items, step) => {
    const next = [...items];
    if (step.type === "REMOVE_ITEM") next.splice(step.payload, 1);
    if (step.type === "MOVE_ITEM") { const [moved] = next.splice(step.payload.fromIndex, 1); next.splice(step.payload.toIndex, 0, moved); }
    return next;
  };
  const items = [renderer(A, { selected: true }), renderer(B), renderer(C), renderer(D)];
  const shown = map.queueOf(items, A);
  for (const change of [{ action: "remove", id: `${C}#0` }, { action: "move", id: `${B}#0`, to: 2 }, { action: "move", id: `${D}#0`, to: 0 }, { action: "move", id: `${C}#0`, to: 1 }]) {
    const withUri = { ...change, uri: shown.next.find((entry) => entry.id === change.id).uri };
    const onScreen = applyQueueChange(plain(shown), withUri).next.map((entry) => entry.id);
    const inApp = map.queueOf(map.queueSteps(change, items, A).steps.reduce(reduce, items), A).next.map((entry) => entry.id);
    assert.deepEqual(plain(inApp), onScreen, JSON.stringify(change));
  }
});

test("the gap between songs is only measured when one runs into the next by itself", () => {
  const map = pure();
  const last = { id: A, t: 183.8, d: 185, at: 10_000 };
  // The old song would have ended at 11.2 s; the new one sounds at 11.5 s.
  assert.equal(map.gapOf(last, 11_500, B, 0, null), 300);
  assert.equal(map.gapOf(last, 11_500, B, 0, { id: A, at: 11_000 }), 500);
  assert.equal(map.gapOf(last, 11_500, B, 10_000, null), null); // a press
  assert.equal(map.gapOf({ ...last, t: 60 }, 11_500, B, 0, null), null); // didn't reach its end
  assert.equal(map.gapOf(last, 11_500, A, 0, null), null); // the same song
});

/** A stand-in music.youtube.com with YouTube Music's player, queue store and player bar. */
function page({ playing = null, silent = false, radio = [] } = {}) {
  const posted = [], navigations = [], fetched = [], assigned = [], timers = [], clicks = [];
  const queue = [];
  const reducer = {
    REMOVE_ITEM: (index) => { queue.splice(index, 1); },
    ADD_ITEMS: ({ index, items }) => { queue.splice(index, 0, ...items); },
    MOVE_ITEM: ({ fromIndex, toIndex }) => { const [moved] = queue.splice(fromIndex, 1); queue.splice(toIndex, 0, moved); },
    SET_INDEX: (index) => {
      queue.forEach((item, at) => { (item.playlistPanelVideoRenderer ?? item.playlistPanelVideoWrapperRenderer.primaryRenderer.playlistPanelVideoRenderer).selected = at === index; });
      player.video = queue[index].playlistPanelVideoRenderer.videoId;
    },
  };
  const store = { getState: () => ({ queue: { items: queue, nextQueueItemId: 7 } }), dispatch: (action) => reducer[action.type]?.(action.payload), subscribe: () => () => {} };
  const queueElement = { queue: { store: { store } }, dispatch: (action) => store.dispatch(action), querySelectorAll: () => [] };
  const listeners = {};
  const player = {
    video: playing, state: playing ? 1 : -1, volume: 50, muted: false, seeked: null,
    getVideoData: () => ({ video_id: player.video, title: "T", author: "Who" }), getPlayerState: () => player.state,
    getCurrentTime: () => 12, getDuration: () => 185, getVolume: () => player.volume, setVolume: (value) => { player.volume = value; },
    isMuted: () => player.muted, mute: () => { player.muted = true; }, unMute: () => { player.muted = false; },
    playVideo: () => { player.state = 1; }, pauseVideo: () => { player.state = 2; }, seekTo: (at) => { player.seeked = at; },
    nextVideo: () => clicks.push("api next"), previousVideo: () => clicks.push("api previous"),
    loadVideoById: () => { throw new Error("loaded behind YouTube Music's back"); },
    addEventListener: (name, run) => (listeners[name] ??= []).push(run), querySelector: () => null, classList: { contains: () => false },
  };
  const fire = (name, value) => (listeners[name] ?? []).forEach((run) => run(value));
  const button = (name) => ({ click: () => clicks.push(name), querySelector: () => null, getAttribute: () => null });
  const bar = { querySelector: (selector) => ({ ".next-button": button("next"), ".previous-button": button("previous"), ".shuffle": button("shuffle"), ".repeat": button("repeat") })[selector] ?? null };
  const app = {
    networkManager: { fetch: async (path, body) => {
      fetched.push({ path, body });
      // 3.1.0 (U4): a radio answer (YouTube Music's /next with RDAMVM<id>), its songs as queue panel rows.
      if (path === "/next") return { contents: { panel: { contents: radio.map((id) => renderer(id)) } } };
      return { queueDatas: body.videoIds.map((id) => ({ content: renderer(id) })) };
    } },
    dispatchEvent: (event) => { navigations.push(event.detail); return true; },
  };
  const elements = { "ytmusic-app": app, "#movie_player": player, "ytmusic-player-queue#queue": queueElement, "ytmusic-player-bar": bar };
  let cookieRead = false;
  const kept = new Map();
  const context = {
    location: { origin: "https://music.youtube.com", assign: (url) => assigned.push(url) },
    document: {
      querySelector: (selector) => elements[selector] ?? null, querySelectorAll: () => [], hidden: false, visibilityState: "visible",
      addEventListener() {}, get cookie() { cookieRead = true; return ""; },
    },
    sessionStorage: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) },
    getComputedStyle: () => ({ visibility: "visible" }),
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    // Short waits run (the queue settling, the 40 ms publish); the 4 s and 2.5 s fallbacks are held for the test.
    setTimeout: (run, ms) => { if (ms <= 200) return setTimeout(run, 0); timers.push({ run, ms }); return timers.length; },
    setInterval: () => 1,
    // `silent`: the 2.4.0 tour's page, whose messages never reach Core.
    // 3.3.0 (N6): the page sends text (an object never got past the window's first listener).
    chrome: silent ? undefined : { webview: { postMessage: (message) => { assert.equal(typeof message, "string"); posted.push(JSON.parse(message)); } } },
    ytcfg: { get: (key) => key === "LOGGED_IN" ? true : undefined },
    Promise, JSON, Number, String, Array, Object, Math, Set, Map, Error, RegExp, Date,
  };
  context.window = context;
  assert.equal(vm.runInNewContext(source, context), true);
  const ids = () => queue.map((item) => (item.playlistPanelVideoRenderer ?? item.playlistPanelVideoWrapperRenderer.primaryRenderer.playlistPanelVideoRenderer).videoId);
  return { driver: context.__coreYtmPlayer, player, queue, ids, fire, posted, navigations, fetched, assigned, timers, clicks, cookieRead: () => cookieRead };
}

test("a list starts through YouTube Music's own navigation, then Core's list replaces the app's radio as Up next", async () => {
  const p = page({ playing: R });
  assert.equal(p.posted[0].kind, "hello");
  assert.equal(p.posted[0].coreYtm, 1);
  p.driver.run("playList", { list: [{ id: A, title: "Song a" }, { id: B }, { id: C }], index: 0, token: 5 });
  assert.equal(p.navigations[0].endpoint.watchEndpoint.videoId, A);
  // At once, Core is told the asked-for song is on its way.
  const first = p.posted.filter((message) => message.kind === "state").at(-1);
  assert.deepEqual([first.now.videoId, first.now.title, first.now.loading], [A, "Song a", true]);
  // YouTube Music starts it, with its own radio after it.
  p.player.video = A;
  p.queue.push(renderer(A, { selected: true }), renderer(R), renderer(D));
  p.fire("onStateChange", 1);
  const started = p.posted.find((message) => message.kind === "started");
  assert.deepEqual([started.token, started.id, started.way], [5, A, "queue"]);
  for (let round = 0; round < 6; round++) await settle();
  assert.deepEqual(p.ids(), [A, B, C]);
  assert.deepEqual(p.fetched.map((entry) => [entry.path, entry.body.videoIds]), [["/music/get_queue", [B, C]]]);
  const last = p.posted.filter((message) => message.kind === "state" && message.queue).at(-1);
  assert.deepEqual(last.queue.next.map((entry) => entry.id), [`${B}#0`, `${C}#0`]);
  assert.equal(p.assigned.length, 0);
  assert.equal(p.cookieRead(), false);
});

test("a song the app's queue doesn't take in 4 s opens through its own page", () => {
  const p = page({ playing: R });
  p.driver.run("playList", { list: [{ id: A, upload: true }], index: 0, token: 2 });
  assert.equal(p.navigations[0].endpoint.watchEndpoint.watchEndpointMusicSupportedConfigs.watchEndpointMusicConfig.musicVideoType, "MUSIC_VIDEO_TYPE_PRIVATELY_OWNED_TRACK");
  p.timers.find((timer) => timer.ms === 4000).run();
  assert.deepEqual(p.assigned, [`https://music.youtube.com/watch?v=${A}`]);
});

test("buttons are YouTube Music's own: Next picks in the app's queue, the player's volume, the queue's own choice", async () => {
  const p = page({ playing: A });
  p.queue.push(renderer(A, { selected: true }), renderer(B), renderer(C));
  p.driver.run("control", { action: "next" });
  // 3.2.0 (M1): Next is the queue's own pick (as choosing a song in Up next), not the bar's button.
  assert.deepEqual(p.clicks, []);
  assert.equal(p.player.video, B);
  p.timers.find((timer) => timer.ms === 1500).run();
  assert.equal(p.driver.peek({}).step.result, "moved");
  assert.equal(p.navigations.length, 0);
  p.timers.length = 0;
  p.player.video = A;
  p.queue.forEach((item, at) => { item.playlistPanelVideoRenderer.selected = at === 0; });
  p.driver.run("control", { action: "volume", value: 35 });
  assert.equal(p.player.volume, 35);
  p.driver.run("control", { action: "pause" });
  assert.equal(p.player.state, 2);
  p.driver.run("control", { action: "toggle" });
  assert.equal(p.player.state, 1);
  p.driver.run("queue", { action: "jump", id: `${C}#0` });
  await settle();
  assert.equal(p.player.video, C);
  // Choosing it played it: the fallback leaves it be.
  p.timers.find((timer) => timer.ms === 2500).run();
  assert.equal(p.navigations.length, 0);
  p.driver.run("queue", { action: "add", video: D });
  for (let round = 0; round < 3; round++) await settle();
  assert.deepEqual(p.ids(), [A, B, C, D]);
  p.driver.run("control", { action: "silent", value: true });
  assert.equal(p.player.muted, true);
  p.driver.run("control", { action: "silent", value: false });
  assert.deepEqual([p.player.muted, p.player.volume], [false, 35]);
});

test("stopped by Core, the page shows nothing and keeps quiet", async () => {
  const p = page({ playing: A });
  p.driver.run("control", { action: "stop" });
  await settle();
  const last = p.posted.filter((message) => message.kind === "state").at(-1);
  assert.equal(last.now, null);
  p.player.state = 1;
  p.fire("onStateChange", 1);
  assert.equal(p.player.state, 2);
});

test("2.5.0: a start counts under the song's other version, and the page reloads only when nothing new is loaded", () => {
  const map = pure();
  const pair = { playlistPanelVideoWrapperRenderer: { primaryRenderer: renderer(A), counterpart: [{ counterpartRenderer: renderer(B) }] } };
  assert.deepEqual(plain(map.idsOf(pair)), [A, B]);
  assert.equal(map.twins([renderer(C), pair], A, B), true);
  assert.equal(map.twins([renderer(A), renderer(B)], A, B), false);
  const base = { code: 1, want: A, from: R, held: false, twin: false, changed: false };
  assert.equal(map.startOf({ ...base, id: A }), "asked");
  assert.equal(map.startOf({ ...base, id: B, twin: true }), "twin");
  assert.equal(map.startOf({ ...base, id: B, changed: true }), "changed");
  assert.equal(map.startOf({ ...base, id: R, changed: true }), null); // still the song from before the press
  assert.equal(map.startOf({ ...base, id: A, code: 3 }), null); // buffering isn't playing
  assert.equal(map.startOf({ ...base, id: A, code: 2, held: true }), "asked");
  // The 4 s reload: never on the song, its other version or a new song; only when nothing new is there.
  assert.equal(map.reloadDue({ code: 1, id: A, want: A, from: R }), false);
  assert.equal(map.reloadDue({ code: 1, id: B, want: A, from: R, twin: true }), false);
  assert.equal(map.reloadDue({ code: 1, id: D, want: A, from: R }), false);
  assert.equal(map.reloadDue({ code: -1, id: null, want: A, from: R }), true);
  assert.equal(map.reloadDue({ code: 5, id: D, want: A, from: R }), true);
  assert.equal(map.reloadDue({ code: 1, id: R, want: A, from: R }), true);
});

test("2.5.0: the page plays the other version: Core hears a start, and no reload follows", () => {
  const p = page({ playing: R });
  p.driver.run("playList", { list: [{ id: A }], index: 0, token: 9 });
  p.player.video = B;
  p.queue.push({ playlistPanelVideoWrapperRenderer: { primaryRenderer: renderer(B, { selected: true }), counterpart: [{ counterpartRenderer: renderer(A) }] } });
  p.fire("onVideoDataChange");
  p.fire("onStateChange", 1);
  const started = p.posted.find((message) => message.kind === "started");
  assert.deepEqual([started.token, started.id, started.asked, started.how], [9, B, A, "twin"]);
  p.timers.find((timer) => timer.ms === 4000).run();
  assert.equal(p.assigned.length, 0);
});

test("2.5.0: a retry leaves a playing song alone", () => {
  const p = page({ playing: A });
  p.driver.run("playList", { list: [{ id: A }], index: 0, token: 3, retry: true });
  assert.equal(p.player.seeked, null);
  assert.equal(p.posted.find((message) => message.kind === "started")?.token, 3);
  // A fresh press on the song playing starts it over, as before.
  p.driver.run("playList", { list: [{ id: A }], index: 0, token: 4 });
  assert.equal(p.player.seeked, 0);
});

test("2.5.0: a silent page still answers Core's reads, and counts what it couldn't send", () => {
  const p = page({ playing: R, silent: true });
  p.driver.run("playList", { list: [{ id: A, title: "Song a" }, { id: B }], index: 0, token: 12 });
  let read = plain(p.driver.peek({ ring: true }));
  assert.deepEqual([read.installed, read.player, read.code, read.id, read.want, read.token], [true, true, 1, R, A, 12]);
  assert.equal(read.now.videoId, A);
  assert.equal(read.now.loading, true);
  assert.ok(read.failedPosts > 0);
  assert.equal(read.sent, 0);
  assert.equal(read.postError, "no chrome.webview");
  assert.ok(read.queue);
  // The song starts but no event reaches the driver: the read itself finds it.
  p.player.video = A;
  p.queue.push(renderer(A, { selected: true }));
  read = plain(p.driver.peek({ qsig: read.qsig }));
  assert.deepEqual([read.started.token, read.started.id, read.started.how], [12, A, "asked"]);
  assert.equal(read.now.loading, false);
  assert.equal(read.queue === undefined, false); // Up next changed since the last read
  const again = plain(p.driver.peek({ qsig: read.qsig }));
  assert.equal(again.queue, undefined);
  // A ping goes nowhere on a silent page.
  assert.equal(p.driver.run("ping", { n: 1 }), false);
  assert.equal(page({ playing: R }).driver.run("ping", { n: 1 }), true);
});

test("2.5.0: the reload is written down where a read can find it", () => {
  const p = page({ playing: R, silent: true });
  p.driver.run("playList", { list: [{ id: A }], index: 0, token: 2 });
  p.player.state = -1;
  p.timers.find((timer) => timer.ms === 4000).run();
  const read = plain(p.driver.peek({ ring: true }));
  assert.equal(read.reloads, 1);
  assert.ok(read.ring.some((line) => line.includes(`reloading on the song's own address (asked ${A}, playing ${R})`)));
});

test("3.1.0 (U1): the song's picture comes from the queue, its other version, the page's media art, then the video thumbnail", () => {
  const map = pure();
  assert.deepEqual(plain(map.coverOf({ entryArt: "https://a/x.jpg", videoId: A })), { cover: "https://a/x.jpg", from: "page" });
  assert.deepEqual(plain(map.coverOf({ twinArt: "https://a/t.jpg", videoId: A })), { cover: "https://a/t.jpg", from: "page" });
  assert.deepEqual(plain(map.coverOf({ mediaArt: "https://a/m.jpg", videoId: A })), { cover: "https://a/m.jpg", from: "mediaSession" });
  assert.deepEqual(plain(map.coverOf({ videoId: A })), { cover: `https://i.ytimg.com/vi/${A}/hqdefault.jpg`, from: "thumbnail" });
  assert.deepEqual(plain(map.coverOf({ videoId: A, upload: true })), { cover: null, from: "none" });
  assert.deepEqual(plain(map.coverOf({ entryArt: "http://not-secure/x.jpg", videoId: "bad" })), { cover: null, from: "none" });
  assert.equal(map.mediaArtOf({ artwork: [{ src: "https://s/96.jpg", sizes: "96x96" }, { src: "https://s/512.jpg", sizes: "512x512" }] }), "https://s/512.jpg");
  assert.equal(map.mediaArtOf(null), null);
  // The read playing A's other version (B) while the queue holds the pair: the pair's picture, album and artist ids.
  const pair = { playlistPanelVideoWrapperRenderer: { primaryRenderer: renderer(A), counterpart: [{ counterpartRenderer: renderer(B) }] } };
  const twin = map.twinEntryOf([pair], B);
  const now = plain(map.nowOf({ code: 1, data: { video_id: B, title: "Raw" }, entry: null, twin }));
  assert.deepEqual([now.cover, now.artFrom, now.albumId, now.artistId], ["https://i.ytimg.com/vi/x/hq.jpg", "page", "MPREb_album", "UCartist"]);
  // Nothing in the queue: the page's own media art.
  const media = plain(map.nowOf({ code: 1, data: { video_id: C, title: "Raw" }, entry: null, mediaArt: "https://s/512.jpg" }));
  assert.deepEqual([media.cover, media.artFrom], ["https://s/512.jpg", "mediaSession"]);
});

test("3.1.0 (U2): queue entries carry the album's and the artist's ids", () => {
  const map = pure();
  const entry = plain(map.entryOf(map.rendererOf(renderer(A)), 0));
  assert.deepEqual([entry.albumId, entry.artistId], ["MPREb_album", "UCartist"]);
});

test("3.1.0 (U4): the radio joins only when Core's list has run out, once per song, never with repeat on", () => {
  const map = pure();
  const due = { tail: 0, left: 1, repeat: "off", stopped: false, silent: false, seed: A, seeded: null };
  assert.equal(map.radioDue(due), true);
  assert.equal(map.radioDue({ ...due, left: 0 }), true);
  assert.equal(map.radioDue({ ...due, left: 2 }), false);
  assert.equal(map.radioDue({ ...due, tail: 3 }), false);
  assert.equal(map.radioDue({ ...due, repeat: "all" }), false);
  assert.equal(map.radioDue({ ...due, seeded: A }), false);
  assert.equal(map.radioDue({ ...due, silent: true }), false);
  assert.equal(map.radioDue({ ...due, stopped: true }), false);
  const pair = { playlistPanelVideoWrapperRenderer: { primaryRenderer: renderer(D), counterpart: [{ counterpartRenderer: renderer(R) }] } };
  const answer = { contents: { other: renderer(R), tabs: [{ playlistPanelRenderer: { contents: [renderer(A), renderer(B), renderer(B), renderer(C), pair] } }] } };
  assert.deepEqual(plain(map.radioIds(answer, [A])), [B, C, D]);
});

test("3.1.0 (U4): one song played alone gets its radio as Up next, marked as radio", async () => {
  const p = page({ playing: R, radio: [A, B, C, D] });
  p.driver.run("playList", { list: [{ id: A, title: "Song a" }], index: 0, token: 9 });
  p.player.video = A;
  p.queue.push(renderer(A, { selected: true }));
  p.fire("onStateChange", 1);
  for (let round = 0; round < 8; round++) await settle();
  assert.deepEqual(p.ids(), [A, B, C, D]);
  const radio = p.fetched.find((entry) => entry.path === "/next");
  assert.deepEqual([radio.body.videoId, radio.body.playlistId], [A, `RDAMVM${A}`]);
  const last = p.posted.filter((message) => message.kind === "state" && message.queue).at(-1);
  assert.deepEqual(last.queue.next.map((entry) => [entry.id, entry.radio]), [[`${B}#0`, true], [`${C}#0`, true], [`${D}#0`, true]]);
  assert.ok(p.posted.some((message) => message.kind === "radio" && message.seed === A && message.count === 3));
  assert.equal(p.driver.peek({}).radio.seed, A);
});

test("3.2.0 (M1): where Next and Previous go", () => {
  const map = pure();
  const items = [renderer(A), renderer(B, { selected: true }), renderer(C)];
  assert.deepEqual(plain(map.stepPlan({ items, playingId: B, direction: 1, repeat: "off", time: 10, before: 0 })), { kind: "queue", at: 2, target: C });
  assert.deepEqual(plain(map.stepPlan({ items, playingId: B, direction: -1, repeat: "off", time: 1, before: 0 })), { kind: "queue", at: 0, target: A });
  // More than 3 s in, Previous starts the song again.
  assert.equal(map.stepPlan({ items, playingId: B, direction: -1, repeat: "off", time: 12, before: 0 }).kind, "restart");
  const last = [renderer(A), renderer(B), renderer(C, { selected: true })];
  // 3.4.0 (tour 8): at the end of YouTube Music's queue Next follows Core's Up next, then the radio; never the
  // player's own next button (which started the same song again).
  assert.equal(map.stepPlan({ items: last, playingId: C, direction: 1, repeat: "off", time: 1, before: 0, tail: 3 }).kind, "tail");
  assert.equal(map.stepPlan({ items: last, playingId: C, direction: 1, repeat: "off", time: 1, before: 0, tail: 0 }).kind, "radio");
  // A song YouTube Music's queue doesn't hold goes the same way.
  assert.equal(map.stepPlan({ items: last, playingId: D, direction: 1, repeat: "off", time: 1, before: 0, tail: 2 }).kind, "tail");
  assert.equal(map.stepPlan({ items: [], playingId: null, direction: 1, repeat: "off", time: 1, before: 0, tail: 0 }).kind, "api");
  assert.deepEqual(plain(map.stepPlan({ items: last, playingId: C, direction: 1, repeat: "all", time: 1, before: 0 })), { kind: "queue", at: 0, target: A });
  const first = [renderer(A, { selected: true }), renderer(B)];
  assert.equal(map.stepPlan({ items: first, playingId: A, direction: -1, repeat: "off", time: 1, before: 2 }).kind, "list");
  assert.equal(map.stepPlan({ items: first, playingId: A, direction: -1, repeat: "off", time: 1, before: 0 }).kind, "restart");
});

test("3.2.0 (M1): a Next the queue doesn't start goes through navigation, and Up next comes back when nothing new plays", async () => {
  const p = page({ playing: A, silent: true });
  p.queue.push(renderer(A, { selected: true }), renderer(B), renderer(C));
  // The owner's page: the queue's pick moves the selection but the old song plays on.
  const original = p.player.getVideoData;
  p.player.getVideoData = () => ({ video_id: A, title: "T", author: "Who" });
  p.driver.run("control", { action: "next" });
  assert.equal(p.player.video, B);
  p.player.video = A;
  p.timers.find((timer) => timer.ms === 1500).run();
  // The queue is put back on the song playing, and B starts through YouTube Music's own navigation.
  assert.deepEqual(p.queue.map((item) => item.playlistPanelVideoRenderer.selected), [true, false, false]);
  assert.equal(p.navigations.at(-1).endpoint.watchEndpoint.videoId, B);
  assert.equal(p.driver.peek({}).step.way, "navigation");
  p.timers.find((timer) => timer.ms === 6000).run();
  const read = p.driver.peek({ ring: true });
  assert.equal(read.step.result, "stuck");
  assert.ok(read.ring.some((line) => /next: didn't move/.test(line)));
  assert.ok(read.ring.some((line) => /picking bbbbbbbbbbb in Up next didn't start it/.test(line)));
  // Core's next read carries the real Up next again.
  assert.deepEqual(read.queue.next.map((entry) => entry.id), [`${B}#0`, `${C}#0`]);
  p.player.getVideoData = original;
});

test("3.2.0 (M1): Previous more than 3 s in starts the song again; nothing presses the bar", () => {
  const p = page({ playing: B });
  p.queue.push(renderer(A), renderer(B, { selected: true }));
  p.driver.run("control", { action: "previous" });
  assert.equal(p.player.seeked, 0);
  assert.deepEqual(p.clicks, []);
  assert.equal(p.driver.peek({}).step.result, "restarted");
});

test("3.3.0 (N5): where the app's queue doesn't follow the song playing, Next is the page's own, then navigation", () => {
  const map = pure();
  // The app's queue has another song selected than the one playing (Core's list isn't YouTube Music's queue).
  const items = [renderer(R, { selected: true }), renderer(B), renderer(C)];
  assert.equal(map.queueFollows(items, A), false);
  assert.deepEqual(plain(map.stepPlan({ items, playingId: A, direction: 1, repeat: "off", time: 10, before: 0 })), { kind: "own", at: 1, target: B });
  assert.equal(map.queueFollows([renderer(A, { selected: true }), renderer(B)], A), true);
  // Nothing selected and the song isn't there: the queue can't say, so the plan is as before.
  assert.equal(map.queueFollows([renderer(B), renderer(C)], A), true);

  const p = page({ playing: A, silent: true });
  p.queue.push(renderer(R, { selected: true }), renderer(B), renderer(C));
  p.driver.run("control", { action: "next" });
  assert.deepEqual(p.clicks, ["api next"]);
  assert.equal(p.player.video, A, "no pick in a queue that doesn't follow the song");
  p.timers.find((timer) => timer.ms === 1200).run();
  assert.equal(p.driver.peek({}).step.way, "navigation");
  assert.equal(p.navigations.at(-1).endpoint.watchEndpoint.videoId, B);
});

test("3.3.0 (N5): presses while one is on its way merge into it; a late press is dropped", () => {
  const map = pure();
  assert.equal(map.stepMerge({ step: { at: 1000, result: null }, at: 3000 }), "pending");
  assert.equal(map.stepMerge({ step: { at: 1000, result: "moved" }, at: 3000 }), null);
  assert.equal(map.stepMerge({ step: { at: 1000, result: null }, at: 8000 }), null);
  assert.equal(map.stepMerge({ step: null, at: 10_000, sentAt: 6000 }), "late");
  assert.equal(map.stepMerge({ step: null, at: 10_000, sentAt: 9500 }), null);

  const p = page({ playing: A, silent: true });
  p.queue.push(renderer(A, { selected: true }), renderer(B), renderer(C), renderer(D));
  p.player.getVideoData = () => ({ video_id: A, title: "T", author: "Who" }); // the pick doesn't start it at once
  p.driver.run("control", { action: "next" });
  p.driver.run("control", { action: "next" });
  p.driver.run("control", { action: "next" });
  assert.equal(p.timers.filter((timer) => timer.ms === 1500).length, 1, "one step for three presses");
  const ring = p.driver.peek({ ring: true }).ring;
  assert.equal(ring.filter((line) => /merged into it/.test(line)).length, 2);
  p.driver.run("control", { action: "next", sentAt: Date.now() - 5000 });
  assert.ok(p.driver.peek({ ring: true }).ring.some((line) => /dropped/.test(line)));
});

test("3.3.0 review: Next pressed again once the new song plays goes ahead, before the page's own check has run", () => {
  const map = pure();
  const step = { at: 1000, from: A, result: null };
  assert.equal(map.stepMerge({ step, at: 1800, playing: B, state: 1 }), null);
  assert.equal(map.stepMerge({ step, at: 1800, playing: B, state: 3 }), "pending", "still loading");
  assert.equal(map.stepMerge({ step, at: 1800, playing: A, state: 1 }), "pending");
  const p = page({ playing: A, silent: true });
  p.queue.push(renderer(A, { selected: true }), renderer(B), renderer(C), renderer(D));
  p.driver.run("control", { action: "next" });
  assert.equal(p.player.video, B);
  p.driver.run("control", { action: "next" });
  assert.equal(p.player.video, C);
});

test("3.3.0 review: a fade gives the video back the level the player had put on it, loudness levelling included", () => {
  const p = page({ playing: A, silent: true });
  const video = { volume: 0.26, addEventListener() {} }; // slider at 50, YouTube Music levels this loud song to 52%
  p.player.querySelector = () => video;
  p.driver.run("control", { action: "gain", value: 0.5 });
  assert.equal(video.volume, 0.13);
  p.driver.run("control", { action: "gain", value: 0.01 });
  p.driver.run("control", { action: "gain", value: 0 });
  assert.equal(video.volume, 0);
  p.driver.run("control", { action: "gain", value: 1 });
  assert.equal(video.volume, 0.26);
  // A volume change in the middle: the player sets the video again, and the fade goes on from there.
  p.player.setVolume = (value) => { p.player.volume = value; video.volume = value / 100 * 0.52; };
  p.driver.run("control", { action: "gain", value: 0.5 });
  p.driver.run("control", { action: "volume", value: 100 });
  p.driver.run("control", { action: "gain", value: 0.5 });
  assert.equal(video.volume, 0.26);
  p.driver.run("control", { action: "gain", value: 1 });
  assert.deepEqual([p.player.volume, video.volume], [100, 0.52]);
});

// ---- Core 4.0.0 (his 3.5.0 tour 12 and 13): Core's list is the only one ----

test("goto's plan: the queue's own pick only where the queue follows the song playing and holds it", () => {
  const map = pure();
  const items = [renderer(A, { selected: true }), renderer(B), renderer(C)];
  assert.deepEqual(plain(map.gotoPlan({ items, playingId: A, target: C })), { kind: "queue", at: 2 });
  assert.deepEqual(plain(map.gotoPlan({ items, playingId: A, target: A })), { kind: "here" });
  // His log's case: the song playing isn't in YouTube Music's queue (a leftover list): by its id, never a pick.
  assert.deepEqual(plain(map.gotoPlan({ items, playingId: D, target: B })), { kind: "list" });
  // Not in the queue at all: by its id.
  assert.deepEqual(plain(map.gotoPlan({ items, playingId: A, target: D })), { kind: "list" });
  assert.deepEqual(plain(map.gotoPlan({ items, playingId: A, target: "bad" })), { kind: "none" });
  // The queue reports whether it follows the song playing.
  assert.equal(map.queueOf(items, A).follows, true);
  assert.equal(map.queueOf(items, D).follows, false);
});

test("Next plays the song Core names even when YouTube Music's queue doesn't hold the song playing: no radio", async () => {
  // A leftover list in YouTube Music's queue; the song playing (D) isn't in it.
  const p = page({ playing: D, radio: [R] });
  p.queue.push(renderer(R, { selected: true }), renderer(A));
  p.driver.run("goto", { id: B, list: [{ id: D }, { id: B, title: "Song b" }, { id: C }], index: 1, what: "next" });
  // YouTube Music's own navigation to B, by its id; never the radio, never the player's own next.
  assert.equal(p.navigations.at(-1).endpoint.watchEndpoint.videoId, B);
  assert.equal(p.fetched.filter((entry) => entry.path === "/next").length, 0);
  assert.deepEqual(p.clicks, []);
  assert.equal(p.driver.peek({}).step.way, "goto-list");
  // It starts; the app's own radio after it gives way to the rest of Core's list.
  p.player.video = B;
  p.queue.length = 0;
  p.queue.push(renderer(B, { selected: true }), renderer(R));
  p.fire("onStateChange", 1);
  for (let round = 0; round < 6; round++) await settle();
  // Core's list first; a radio joins only after its last song (the radio that follows a list).
  assert.deepEqual(p.ids().slice(0, 2), [B, C]);
  p.timers.find((timer) => timer.ms === 6000).run();
  assert.equal(p.driver.peek({}).step.result, "moved");
});

test("Next inside YouTube Music's own queue is the queue's own pick of the song Core named", () => {
  const p = page({ playing: A });
  p.queue.push(renderer(A, { selected: true }), renderer(B), renderer(C));
  p.driver.run("goto", { id: C, list: [{ id: A }, { id: B }, { id: C }], index: 2, what: "next" });
  assert.equal(p.player.video, C);
  assert.equal(p.navigations.length, 0);
  p.timers.find((timer) => timer.ms === 1500).run();
  assert.equal(p.driver.peek({}).step.result, "moved");
  assert.match(p.driver.peek({ ring: true }).ring.join("\n"), new RegExp(`asked ${C}, playing ${C}`));
});

test("a song that ends outside YouTube Music's queue starts the next song in Core's list", async () => {
  const map = pure();
  // The plan: the queue's next item where the queue follows; else Core's songs still to come; else nothing.
  const items = [renderer(A, { selected: true }), renderer(B)];
  assert.deepEqual(plain(map.endedPlan({ items, playingId: A, repeat: "off", tail: [C] })), { kind: "queue", at: 1, target: B });
  assert.deepEqual(plain(map.endedPlan({ items, playingId: D, repeat: "off", tail: [C] })), { kind: "list", target: C });
  assert.deepEqual(plain(map.endedPlan({ items, playingId: D, repeat: "off", tail: [] })), { kind: "none" });
  assert.deepEqual(plain(map.endedPlan({ items, playingId: A, repeat: "one", tail: [C] })), { kind: "none" });
  assert.deepEqual(plain(map.endedPlan({ items, playingId: A, held: true, tail: [C] })), { kind: "none" });
  // The driver: D plays outside the queue with Core's C still to come; D ends and nothing starts.
  const p = page({ playing: R });
  p.driver.run("playList", { list: [{ id: D }, { id: C }], index: 0, token: 3 });
  p.player.video = D;
  p.queue.push(renderer(R, { selected: true }));
  p.fire("onStateChange", 1);
  for (let round = 0; round < 6; round++) await settle(); // the queue never takes D: Core's C stays to come
  p.player.state = 0;
  p.fire("onStateChange", 0);
  p.timers.filter((timer) => timer.ms === 1500).at(-1).run();
  assert.equal(p.navigations.at(-1).endpoint.watchEndpoint.videoId, C);
  const ended = p.posted.find((message) => message.kind === "ended");
  assert.deepEqual([ended.from, ended.to, ended.way], [D, C, "list"]);
});

// ---- Core 4.0.0 (his 3.5.0 tour 14): the skip fade ----

test("the skip fade's steps land on the level asked for at exactly its time, a third of a second here", () => {
  const map = pure();
  const down = map.fadeSteps(1, 0, 333);
  assert.equal(down.at(-1).at, 333);
  assert.equal(down.at(-1).gain, 0);
  assert.ok(down.every((step, at) => at === 0 || step.gain <= down[at - 1].gain));
  assert.ok(down.every((step, at) => at === 0 || step.at > down[at - 1].at));
  const up = map.fadeSteps(0.4, 1, 333);
  assert.equal(up.at(-1).gain, 1);
  assert.equal(JSON.stringify(map.fadeSteps(1, 0, 0)), JSON.stringify([{ at: 0, gain: 0 }]));
});

test("a skip lowers the song, and the song asked for comes up over a third of a second once it plays", async () => {
  const p = page({ playing: A, silent: true });
  const video = { volume: 0.5, addEventListener() {} };
  p.player.querySelector = () => video;
  p.queue.push(renderer(A, { selected: true }), renderer(B), renderer(C));
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  assert.equal(p.driver.run("control", { action: "skipFade", value: 0, ms: 333 }), true);
  await wait(420);
  assert.equal(video.volume, 0);
  const began = Date.now();
  p.driver.run("goto", { id: B, list: [{ id: A }, { id: B }, { id: C }], index: 1, what: "next", fadeIn: 333 });
  assert.equal(p.player.video, B);
  await wait(120);
  assert.ok(video.volume > 0 && video.volume < 0.5, `part way up at ${Date.now() - began} ms: ${video.volume}`);
  await wait(320);
  assert.equal(video.volume, 0.5);
});

test("a pause during a skip fade puts the level back in full; the launch fade is never taken over", async () => {
  const p = page({ playing: A, silent: true });
  const video = { volume: 0.5, addEventListener() {} };
  p.player.querySelector = () => video;
  p.driver.run("control", { action: "skipFade", value: 0, ms: 0 });
  await settle();
  assert.equal(video.volume, 0);
  p.driver.run("control", { action: "pause" });
  assert.equal(video.volume, 0.5);
  // The launch music's fade holds the level: a skip plays at once with no fade of its own.
  p.driver.run("control", { action: "gain", value: 0.5 });
  assert.equal(p.driver.run("control", { action: "skipFade", value: 0, ms: 333 }), false);
  assert.equal(video.volume, 0.25);
});
