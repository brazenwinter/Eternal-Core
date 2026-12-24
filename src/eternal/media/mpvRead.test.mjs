// Core 3.1.0 (F3, "PIP: broken"): mpv's lists read one property at a time, the only way Aster's plugin allows (it refuses
// every "node" read). Run with: node --test src/eternal/media/mpvRead.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CROPDETECT_KEYS, mpvChapterList, mpvFilterMetadata, mpvTrackList } from "./mpvRead.ts";

/** A stand-in for the plugin: answers string, flag, int64 and double reads of single properties, refuses "node". */
function plugin(values) {
  const asked = [];
  const get = async (name, format) => {
    asked.push([name, format]);
    if (format === "node") throw new Error("Synchronous reads require string, flag, int64, or double format");
    if (!(name in values)) throw new Error("property unavailable");
    return values[name];
  };
  return { get, asked };
}

test("track-list: count first, then each track's own properties", async () => {
  const { get, asked } = plugin({
    "track-list/count": 3,
    "track-list/0/type": "video", "track-list/0/id": 1, "track-list/0/selected": true,
    "track-list/1/type": "audio", "track-list/1/id": 1, "track-list/1/lang": "jpn", "track-list/1/selected": true, "track-list/1/title": "Stereo",
    "track-list/2/type": "sub", "track-list/2/id": 2, "track-list/2/lang": "eng", "track-list/2/selected": false, "track-list/2/external": true,
    "track-list/2/external-filename": "http://127.0.0.1:11470/sub.vtt",
  });
  const tracks = await mpvTrackList(get);
  assert.deepEqual(tracks.map((track) => [track.type, track.id]), [["video", 1], ["audio", 1], ["sub", 2]]);
  assert.deepEqual([tracks[1].lang, tracks[1].title, tracks[1].selected], ["jpn", "Stereo", true]);
  assert.deepEqual([tracks[2].external, tracks[2]["external-filename"], tracks[2].selected], [true, "http://127.0.0.1:11470/sub.vtt", false]);
  assert.ok(asked.every(([, format]) => format !== "node"), "never a node read");
  assert.deepEqual(asked[0], ["track-list/count", "int64"]);
});

test("a list that can't be counted is empty; a track without a type or id is left out; flags may come as yes/no", async () => {
  assert.deepEqual(await mpvTrackList(plugin({}).get), []);
  const { get } = plugin({ "track-list/count": 2, "track-list/0/type": "sub", "track-list/1/type": "sub", "track-list/1/id": "4", "track-list/1/selected": "yes" });
  const tracks = await mpvTrackList(get);
  assert.deepEqual(tracks, [{ id: 4, type: "sub", selected: true }]);
});

test("chapters and the crop filter's results, one property each", async () => {
  const { get } = plugin({ "chapter-list/count": 2, "chapter-list/0/time": 0, "chapter-list/0/title": "Intro", "chapter-list/1/time": 1300.5,
    "chapter-list/1/title": "Credits", "vf-metadata/coredetect/by-key/lavfi.cropdetect.w": "1920", "vf-metadata/coredetect/by-key/lavfi.cropdetect.h": "800" });
  assert.deepEqual(await mpvChapterList(get), [{ time: 0, title: "Intro" }, { time: 1300.5, title: "Credits" }]);
  assert.deepEqual(await mpvFilterMetadata(get, "coredetect", CROPDETECT_KEYS), { "lavfi.cropdetect.w": "1920", "lavfi.cropdetect.h": "800" });
  assert.equal(await mpvFilterMetadata(plugin({}).get, "coredetect", CROPDETECT_KEYS), null);
});

test("picture in picture no longer reads mpv's lists as one node", () => {
  for (const file of ["./pipPlayer.ts", "./PipWindow.tsx"]) {
    const text = readFileSync(new URL(file, import.meta.url), "utf8").replace(/\r\n/g, "\n");
    assert.doesNotMatch(text, /getProperty[^;]*\(\s*"(track-list|chapter-list|vf-metadata[^"]*)",\s*"node"\)/, file);
    assert.match(text, /mpvTrackList\(/, file);
  }
});
