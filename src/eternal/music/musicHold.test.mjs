// Core 4.0.0 (his 3.5.0 tour 13): music that stopped for a film or a game carries on after it when the switch is on,
// and every stop names who asked for it.
// Run with: node --test src/eternal/music/musicHold.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { addHold, dropHold, resumeVerdict, stopLine } from "./musicHoldRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const film = { why: "film", id: null, source: "youtubeMusic", song: "aaaaaaaaaaa", at: 1 };
const game = { why: "game", id: "steam:1245620", source: "youtubeMusic", song: "aaaaaaaaaaa", at: 2 };

test("music resumes after a film and after a game when the switch is on, not when it's off", () => {
  for (const hold of [film, game]) {
    const holds = addHold([], hold);
    const left = dropHold(holds, hold.why, hold.id);
    assert.deepEqual(resumeVerdict(holds[0], left, { switchOn: true, sameSongPaused: true }), { resume: true });
    const off = resumeVerdict(holds[0], left, { switchOn: false, sameSongPaused: true });
    assert.equal(off.resume, false);
    assert.match(off.why, /off/);
  }
});

test("a film inside a game keeps the music until both have ended; something else playing meanwhile stays", () => {
  let holds = addHold([], game);
  holds = addHold(holds, film);
  assert.equal(holds[1].source, null, "the second stop paused nothing new");
  const first = holds[0];
  holds = dropHold(holds, "film");
  assert.equal(resumeVerdict(first, holds, { switchOn: true, sameSongPaused: true }).resume, false);
  holds = dropHold(holds, "game", game.id);
  assert.equal(resumeVerdict(first, holds, { switchOn: true, sameSongPaused: true }).resume, true);
  assert.equal(resumeVerdict(first, holds, { switchOn: true, sameSongPaused: false }).resume, false);
  assert.equal(resumeVerdict({ ...first, source: null }, [], { switchOn: true, sameSongPaused: true }).resume, false);
});

test("every stop has a reason", () => {
  assert.equal(stopLine(film, true), "[core:music] stop: a film started, so YouTube Music paused; it carries on after");
  assert.match(stopLine(game, false), /a game started \(steam:1245620\).*\(Carry on after a film or a game is off\)/);
  assert.match(stopLine({ ...film, source: null }, true), /nothing was playing/);
  // The places that stop the music name themselves.
  assert.match(read("./podcastPlayer.ts"), /\[core:music\] stop: a podcast episode started/);
  assert.match(read("./playerEngine.ts"), /\[core:music\] stop: paused by a press/);
  assert.match(read("./sleepTimer.ts"), /\[core:music\] stop: the sleep timer asked/);
  assert.match(read("../../../src-tauri/src/eternal/ytm_player.rs"), /\[core:music\] stop: another of Core's players started/);
  // A film and a game hold the music through musicHold.ts, and give it back.
  const cinema = read("../../cinemaState.ts");
  assert.match(cinema, /holdMusic\("film"\)/);
  assert.match(cinema, /releaseMusic\("film"\)/);
  assert.match(read("../motion/launchMusic.ts"), /noteMusicHeld\("game", /);
  assert.match(read("./musicHold.ts"), /eternalSettings\(\)\.musicResume !== false/);
});

test("files paused by the launch's fade carry on after the game too (3.5.0 review)", () => {
  const launch = read("../motion/launchMusic.ts").replace(/\r\n/g, "\n");
  // The file branch (music.ts's own fade) notes the hold with its resume, not only the YouTube Music and podcast pause.
  assert.match(launch, /log\("paused for the game \(files\)"\);\n[^\n]*\n\s*if \(resume\) noteMusicHeld\("game", [^,]+, "local", resume\)/);
  const hold = read("./musicHold.ts");
  assert.match(hold, /if \(source === "local" && resume && !holds\.length\) resumeLocal = resume;/);
  // A song still loading (asked to play) pauses for a film, as it did before 4.0.0.
  assert.match(hold, /if \(ytm\?\.playing && !ytm\.elsewhere\) return \{ source: "youtubeMusic"/);
});
