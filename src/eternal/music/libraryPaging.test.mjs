// Core 2.4.0: the Library reads every page of a list (2.3.0 tour, "only 25 of 1,000+ uploads show").
// Saved sample pages (fixtures/ytm-uploads-page*.json: made-up songs, no account data) in YouTube Music's two
// continuation shapes; ytm_page.js `libraryPage` is asked page after page, as music_library.rs does.
// Run with: node --test src/eternal/music/libraryPaging.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const read = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const source = readFileSync(new URL("../../../src-tauri/src/eternal/ytm_page.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const plain = (value) => JSON.parse(JSON.stringify(value));

/** A stand-in music.youtube.com whose client answers /browse from `answer(path, body)`. */
function page(answer) {
  const sent = [];
  const app = { networkManager: { fetch: async (path, body) => { sent.push({ path, body }); return answer(path, body); } } };
  const context = {
    location: { origin: "https://music.youtube.com" },
    document: { querySelector: (selector) => selector === "ytmusic-app" ? app : null, querySelectorAll: () => [] },
    sessionStorage: { getItem: () => null, setItem: () => undefined },
    setTimeout: () => 0, ytcfg: { get: (key) => key === "LOGGED_IN" ? true : undefined },
    Promise, JSON, Number, String, Array, Object, Math, Set, Map, Error, RegExp, encodeURIComponent,
  };
  context.window = context;
  assert.equal(vm.runInNewContext(source, context), true);
  return { bridge: context.__coreYtm, sent };
}

/** Every page of a list, the way music_library.rs asks for them. */
async function readAll(bridge, list) {
  const items = [];
  let continuation = null, pages = 0;
  do {
    const answer = plain(await bridge.call("libraryPage", { list, continuation }));
    pages++;
    items.push(...answer.items);
    continuation = answer.next;
  } while (continuation && pages < 50);
  return { items, pages };
}

const PAGES = { first: read("ytm-uploads-page1.json"), SAMPLE_TOKEN_2: read("ytm-uploads-page2.json"), SAMPLE_TOKEN_3: read("ytm-uploads-page3.json"),
  SAMPLE_TOKEN_4: read("ytm-uploads-page4.json") };

test("every page of the uploads list is read: 3 x 25 and the tail, in both token shapes", async () => {
  const { bridge, sent } = page((path, body) => body.browseId === "FEmusic_library_privately_owned_tracks" ? PAGES.first : PAGES[body.continuation] ?? {});
  const { items, pages } = await readAll(bridge, "uploads");
  assert.equal(pages, 4);
  assert.equal(items.length, 85);
  assert.equal(new Set(items.map((item) => item.id)).size, 85);
  assert.equal(sent[0].body.browseId, "FEmusic_library_privately_owned_tracks");
  assert.deepEqual(sent.slice(1).map((entry) => entry.body.continuation), ["SAMPLE_TOKEN_2", "SAMPLE_TOKEN_3", "SAMPLE_TOKEN_4"]);
});

test("an upload row reads as a song with its artist, album, length and the upload mark", async () => {
  const { bridge } = page((path, body) => body.browseId ? PAGES.first : PAGES[body.continuation] ?? {});
  const first = plain(await bridge.call("libraryPage", { list: "uploads" }));
  const song = first.items[0];
  assert.equal(song.kind, "song");
  assert.equal(song.id, "u0000000001");
  assert.equal(song.title, "Sample Song 001");
  assert.equal(song.artist, "Sample Artist 1");
  assert.equal(song.album, "Sample Album 1");
  assert.match(song.albumId, /^FEmusic_library_privately_owned_release_detail/);
  assert.equal(song.seconds, 3 * 60 + 1);
  assert.equal(song.upload, true);
  assert.equal(first.next, "SAMPLE_TOKEN_2");
});

test("a page the newer request shape doesn't answer is asked the older way (token in the address)", async () => {
  const { bridge, sent } = page((path, body) => {
    if (body.browseId) return PAGES.first;
    if (body.continuation) return {}; // the newer shape answers nothing for this list
    const token = /ctoken=([^&]+)/.exec(path)?.[1];
    return PAGES[decodeURIComponent(token ?? "")] ?? {};
  });
  const { items, pages } = await readAll(bridge, "uploads");
  assert.equal(items.length, 85);
  assert.equal(pages, 4);
  assert.ok(sent.some((entry) => entry.path.startsWith("/browse?ctoken=SAMPLE_TOKEN_2&continuation=SAMPLE_TOKEN_2&type=next")));
});

test("a token that comes back again ends the list instead of reading the same page forever", async () => {
  const loop = structuredClone(PAGES.SAMPLE_TOKEN_2);
  loop.continuationContents.musicShelfContinuation.continuations[0].nextContinuationData.continuation = "SAMPLE_TOKEN_2";
  const { bridge } = page((path, body) => body.browseId ? PAGES.first : body.continuation === "SAMPLE_TOKEN_2" ? loop : {});
  const answer = plain(await bridge.call("libraryPage", { list: "uploads", continuation: "SAMPLE_TOKEN_2" }));
  assert.equal(answer.next, "SAMPLE_TOKEN_2"); // music_library.rs stops on a token it has seen (Rust test covers that side)
});

test("only Core's own Library lists can be asked for", async () => {
  const { bridge } = page(() => PAGES.first);
  assert.equal(await bridge.call("libraryPage", { list: "FEmusic_history" }), null);
});
