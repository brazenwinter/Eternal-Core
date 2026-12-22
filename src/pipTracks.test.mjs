// Tests of picture in picture's subtitle and audio tracks (eternal/media/pipTracks.ts). Run with Node's own runner:
//   node --experimental-strip-types --test src/pipTracks.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { matchTrack, nextAudio, nextSubtitle, trackName, trackState } from "./eternal/media/pipTracks.ts";

const names = { en: "English", eng: "English", ja: "Japanese", jpn: "Japanese", fr: "French" };
const nameOf = (lang) => names[lang] ?? lang;
const video = { id: 1, type: "video", selected: true };

test("the buttons show what is set now, Off for no subtitle and a grey button when there are none", () => {
  const tracks = [video, { id: 1, type: "audio", lang: "jpn", selected: true }, { id: 2, type: "audio", lang: "eng" },
    { id: 1, type: "sub", lang: "eng" }, { id: 2, type: "sub", lang: "fr", selected: true }];
  assert.deepEqual(trackState(tracks, nameOf), { subtitles: "French", audio: "Japanese" });
  assert.deepEqual(trackState(tracks.map((track) => track.type === "sub" ? { ...track, selected: false } : track), nameOf),
    { subtitles: null, audio: "Japanese" });
  assert.deepEqual(trackState([video], nameOf), { subtitles: undefined, audio: undefined });
});

test("subtitles go Off, then each track, then Off again; audio goes round", () => {
  const subs = [{ id: 3, type: "sub", lang: "eng" }, { id: 4, type: "sub", lang: "fr" }];
  assert.equal(nextSubtitle(subs), 3);
  assert.equal(nextSubtitle([{ ...subs[0], selected: true }, subs[1]]), 4);
  assert.equal(nextSubtitle([subs[0], { ...subs[1], selected: true }]), "no");
  assert.equal(nextSubtitle([video]), undefined);
  const audio = [{ id: 1, type: "audio", selected: true }, { id: 2, type: "audio" }];
  assert.equal(nextAudio(audio), 2);
  assert.equal(nextAudio([{ ...audio[0], selected: false }, { ...audio[1], selected: true }]), 1);
  assert.equal(nextAudio([audio[0]]), undefined);
});

test("two tracks in one language are told apart by their titles; a track with nothing says which it is", () => {
  const tracks = [{ id: 1, type: "audio", lang: "eng", title: "Main" }, { id: 2, type: "audio", lang: "eng", title: "Commentary" },
    { id: 3, type: "audio" }, { id: 4, type: "sub", lang: "eng", forced: true }];
  assert.equal(trackName(tracks[1], tracks, nameOf), "English · Commentary");
  assert.equal(trackName(tracks[2], tracks, nameOf), "Audio 3");
  assert.equal(trackName(tracks[3], tracks, nameOf), "English · Forced");
});

test("Streaming's choice is found again by language and title", () => {
  const tracks = [{ id: 1, type: "sub", lang: "en", title: "SDH" }, { id: 2, type: "sub", lang: "en", title: "Full" }, { id: 3, type: "sub", lang: "ja" }];
  assert.equal(matchTrack(tracks, "sub", { lang: "en", title: "Full" })?.id, 2);
  assert.equal(matchTrack(tracks, "sub", { lang: "ja" })?.id, 3);
  assert.equal(matchTrack(tracks, "sub", { lang: "de" }), undefined);
  assert.equal(matchTrack(tracks, "sub", undefined), undefined);
});
