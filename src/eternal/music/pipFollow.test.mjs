// Core 3.3.0 (his 3.2.0 tour M3): an episode in picture in picture takes the bar, and the bar's buttons drive it.
// Run with: node --test src/eternal/music/pipFollow.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PIP_SAVE_MS, pipCommandFor, pipEpisodeDone, pipFollowed, pipSaveDue } from "./pipFollow.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const episode = { id: "ep1", title: "Episode one", show: "The Show", art: null };

test("only an episode Core opened takes the bar; Stremio's videos carry none", () => {
  assert.equal(pipFollowed({ active: false, episode }), null);
  assert.equal(pipFollowed({ active: true }), null);
  const followed = pipFollowed({ active: true, episode, position: 70, duration: 60, playing: false });
  assert.deepEqual(followed, { id: "ep1", title: "Episode one", show: "The Show", art: null, position: 60, duration: 60, playing: false });
});

test("its place is saved every 10 s once it is past the first 5 s, and the last 20 s count as played", () => {
  assert.equal(PIP_SAVE_MS, 10_000);
  const followed = pipFollowed({ active: true, episode, position: 40, duration: 3600 });
  assert.equal(pipSaveDue(followed, 0, 10_000), true);
  assert.equal(pipSaveDue(followed, 5_000, 10_000), false);
  assert.equal(pipSaveDue(pipFollowed({ active: true, episode, position: 3 }), 0, 60_000), false);
  assert.equal(pipEpisodeDone({ ...followed, position: 3590 }), true);
  assert.equal(pipEpisodeDone({ ...followed, position: 3500 }), false);
});

test("the bar's buttons: −10 and +30 as they read, never past either end, play and pause only when they change something", () => {
  const followed = pipFollowed({ active: true, episode, position: 5, duration: 100, playing: true });
  assert.deepEqual(pipCommandFor("previous", followed), { cmd: "seek-to", level: 0 });
  assert.deepEqual(pipCommandFor("next", followed), { cmd: "seek-to", level: 35 });
  assert.deepEqual(pipCommandFor("next", { ...followed, position: 90 }), { cmd: "seek-to", level: 99 });
  assert.deepEqual(pipCommandFor("toggle", followed), { cmd: "play-pause" });
  assert.equal(pipCommandFor("play", followed), null);
  assert.deepEqual(pipCommandFor("pause", followed), { cmd: "play-pause" });
});

test("the engine, picture in picture and the episode watcher are wired together", () => {
  const engine = read("./playerEngine.ts");
  assert.match(engine, /const followedPip = pipView\(usePipState\(\)\);/);
  assert.match(engine, /if \(followedPip\) return followedPip; \/\/ 3\.3\.0 \(M3\)/);
  const pip = read("../media/pipPlayer.ts");
  assert.match(pip, /case "seek-to": \{/);
  assert.match(pip, /paused YouTube Music's player for the video/);
  const episodes = read("./ytmEpisode.ts");
  assert.match(episodes, /watchPipEpisode/);
  assert.match(episodes, /closed: episodeClosed\(episode\.id\)/);
});
