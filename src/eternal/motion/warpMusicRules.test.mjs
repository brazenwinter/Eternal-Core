// Run with: node --experimental-strip-types --test src/eternal/motion/warpMusicRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { fadeLevel, WARP_FADE_MS, warpMusicChip, warpMusicHint, warpMusicMode, warpMusicShows } from "./warpMusicRules.ts";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the setting fades; each press of Y turns it round for this launch", () => {
  assert.equal(warpMusicMode(true, 0), "fade");
  assert.equal(warpMusicMode(true, 1), "keep");
  assert.equal(warpMusicMode(true, 2), "fade");
  assert.equal(warpMusicMode(false, 0), "keep");
  assert.equal(warpMusicMode(false, 1), "fade");
});

test("the card shows only for music that plays, with Warp on and no video in the middle", () => {
  assert.ok(warpMusicShows({ playing: true, pipActive: false, warpOn: true }));
  assert.ok(!warpMusicShows({ playing: false, pipActive: false, warpOn: true }));
  assert.ok(!warpMusicShows({ playing: true, pipActive: true, warpOn: true }));
  assert.ok(!warpMusicShows({ playing: true, pipActive: false, warpOn: false }));
});

test("the fade runs from the level it starts at down to silence", () => {
  assert.equal(fadeLevel(0), 1);
  assert.equal(fadeLevel(WARP_FADE_MS), 0);
  assert.equal(fadeLevel(WARP_FADE_MS * 2), 0);
  // 3.3.0 (P5): even in loudness: -20 dB halfway (10%), -40 dB at the end, every second the same number of decibels.
  assert.ok(Math.abs(fadeLevel(WARP_FADE_MS / 2) - 0.1) < 1e-9);
  const db = (level) => 20 * Math.log10(level);
  const steps = [1000, 2000, 3000, 4000, 5000].map((ms) => db(fadeLevel(ms)) - db(fadeLevel(ms - 1000)));
  for (const step of steps) assert.ok(Math.abs(step - steps[0]) < 1e-6, "the same drop each second");
  assert.ok(fadeLevel(1000, 0.4) <= 0.4);
  for (let ms = 0; ms < WARP_FADE_MS; ms += 100) assert.ok(fadeLevel(ms + 100) <= fadeLevel(ms));
});

test("the card's words match the board", () => {
  assert.equal(warpMusicChip("fade", "fading"), "Fading out as the game starts");
  assert.equal(warpMusicChip("keep", "playing"), "Keeps playing into the game");
  assert.equal(warpMusicHint("fade"), "Keep the music");
  assert.equal(warpMusicHint("keep"), "Fade the music");
});

test("the setting is on by default, beside Warp", () => {
  assert.match(source("../settings.ts"), /warpFadeMusic: true,/);
  assert.match(source("./settingsRows.ts"), /Fade music while a game launches/);
});

// Core 3.2.0 (tour P2): the fade runs from the game's first frame, not from Warp's start.
import { launchEnded, launchHandedOff, launchMusicAction, WARP_FADE_SAFETY_MS } from "./warpMusicRules.ts";

test("the music plays on through Warp and fades only once the game has drawn", () => {
  assert.equal(launchMusicAction({ mode: "fade", handedOff: false, ended: false, elapsed: 0 }), "wait");
  assert.equal(launchMusicAction({ mode: "fade", handedOff: false, ended: false, elapsed: 9_000 }), "wait");
  assert.equal(launchMusicAction({ mode: "fade", handedOff: true, ended: false, elapsed: 10_208 }), "fade");
  assert.equal(launchMusicAction({ mode: "keep", handedOff: true, ended: false, elapsed: 10_208 }), "back");
  assert.equal(WARP_FADE_MS, 6000); // 3.3.0 (P5): about 6 s
});

test("thirty seconds without a first frame fades it anyway; a launch that ends without the game gives it back", () => {
  assert.equal(WARP_FADE_SAFETY_MS, 30_000);
  assert.equal(launchMusicAction({ mode: "fade", handedOff: false, ended: false, elapsed: WARP_FADE_SAFETY_MS }), "fade");
  assert.equal(launchMusicAction({ mode: "fade", handedOff: false, ended: true, elapsed: 4_000 }), "back");
  assert.equal(launchMusicAction({ mode: "keep", handedOff: false, ended: false, elapsed: WARP_FADE_SAFETY_MS + 1 }), "back");
});

test("the hand-off is the curtain's reveal or the game's window, for this launch only", () => {
  assert.ok(!launchHandedOff({ id: "g", phase: "starting" }, "g"));
  assert.ok(launchHandedOff({ id: "g", phase: "starting", revealed: true }, "g"));
  assert.ok(launchHandedOff({ id: "g", phase: "started" }, "g"));
  assert.ok(!launchHandedOff({ id: "other", phase: "started" }, "g"));
  assert.ok(launchEnded(null, "g"));
  assert.ok(launchEnded({ id: "g", phase: "error" }, "g"));
  assert.ok(launchEnded({ id: "g", phase: "timeout" }, "g"));
  assert.ok(launchEnded({ id: "h", phase: "starting" }, "g"));
  assert.ok(!launchEnded({ id: "g", phase: "starting" }, "g"));
});

test("the fade lives outside the launch screen and follows the store's revealed state", () => {
  const card = source("./warpMusic.tsx");
  const engine = source("./launchMusic.ts");
  assert.doesNotMatch(card, /class Fader|music_preview_gain|\.start\(\)/, "the card no longer fades anything itself");
  assert.match(card, /beginLaunchMusic\(/);
  assert.match(engine, /useStore\.subscribe\(/);
  assert.match(engine, /launchHandedOff\(/);
  assert.match(engine, /WARP_FADE_SAFETY_MS/);
  assert.doesNotMatch(source("../../components/LaunchScene.tsx"), /launchMusic/, "LaunchScene going away can't touch it");
});
