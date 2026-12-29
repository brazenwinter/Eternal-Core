// Core 3.5.0 (his 3.4.0 tour 20; drawing 62, T34Seek). Run with: node --test src/eternal/media/seekLine.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createSeeker, seekClock, seekStepSeconds, seekTarget, SEEK_COMMIT_MS, SEEK_LANDING_MS, SEEK_STEP_GAP_MS } from "./seekLine.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

function rig(position = 100, duration = 1865) {
  let clock = 0;
  const timers = [];
  const shown = [];
  const seeks = [];
  const seeker = createSeeker({
    position: () => position, duration: () => duration, seek: (to) => seeks.push(to), show: (at) => shown.push(at),
    now: () => clock,
    later: (run, ms) => { const timer = { run, at: clock + ms, live: true }; timers.push(timer); return timer; },
    cancel: (timer) => { timer.live = false; },
  });
  const advance = (ms) => { clock += ms; for (const timer of timers) if (timer.live && timer.at <= clock) { timer.live = false; timer.run(); } };
  return { seeker, shown, seeks, advance, at: (ms) => { clock = ms; } };
}

test("a tap is 10 seconds; held, 30 a step for four steps, then 60", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map(seekStepSeconds), [10, 30, 30, 30, 30, 60, 60]);
  assert.equal(seekTarget(5, -10, 600), 0);
  assert.equal(seekTarget(590, 30, 600), 599, "never onto the last frame");
  assert.equal(seekClock(718), "11:58");
  assert.equal(seekClock(3725), "1:02:05");
});

test("the dot moves while it plays and the video jumps once, when he lets go", () => {
  const { seeker, shown, seeks, at } = rig(100);
  at(0); seeker.press(1, false);
  at(400); seeker.press(1, true);
  at(500); seeker.press(1, true); // closer than the step gap: ignored
  at(400 + SEEK_STEP_GAP_MS); seeker.press(1, true);
  assert.deepEqual(shown, [110, 140, 170]);
  assert.equal(seeks.length, 0, "nothing jumps while it moves");
  seeker.release();
  assert.deepEqual(seeks, [170]);
});

test("with no letting go heard (keyboard, over a game) it jumps after a pause; taps add up", () => {
  const { seeker, seeks, advance } = rig(100);
  seeker.press(1, false);
  advance(200);
  seeker.press(1, false);
  advance(SEEK_COMMIT_MS - 1);
  assert.equal(seeks.length, 0);
  advance(1);
  assert.deepEqual(seeks, [120]);
});

test("after the jump the dot waits where it landed until the video gets there", () => {
  const { seeker, shown, advance } = rig(100);
  seeker.press(-1, false);
  seeker.release();
  assert.equal(shown.at(-1), 90);
  seeker.heard(100);
  assert.equal(shown.at(-1), 90, "an old report doesn't pull the dot back");
  seeker.heard(91);
  assert.equal(shown.at(-1), null);
  seeker.press(1, false); seeker.release();
  advance(SEEK_LANDING_MS);
  assert.equal(shown.at(-1), null, "and never waits for ever");
});

test("the full player's line is a stop; picture in picture hears LB/RB held; YouTube's page gets the jump and tells the time", () => {
  const player = read("../music/FullPlayer.tsx");
  assert.match(player, /<SeekStop id="fp:line"/);
  assert.match(player, /Layer\.view \+ 3, active && onLine && !carry && !lyricsView && duration > 0, line\.repeats\)/);
  assert.match(player, /\["dpadx", "10 seconds"\], \["a", playing \? "Pause" : "Play"\], \["dpaddown", "Buttons"\]/);
  const big = read("./PipBigInput.tsx");
  assert.match(big, /pipBigSeek\(action === "lb" \|\| action === "lt" \? -1 : 1, repeat, phase === "release"\)/);
  assert.match(big, /\(action\) => SEEKS\.has\(action\)\);/);
  const pip = read("./pipPlayer.ts");
  assert.match(pip, /if \(by\) youtubeDo\("seek", \{ by \}\);/);
  assert.match(pip, /core<\[number, number, boolean\] \| null>\("pip_youtube_time"\)/);
  assert.match(read("./PipWindow.tsx"), /payload\.cmd === "seek-preview"/);
  const css = read("../music/seek.css").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(css, /:has\(/);
  assert.doesNotMatch(css, /transition:[^;]*\b(left|width|height)\b/, "transform and opacity only");
});
