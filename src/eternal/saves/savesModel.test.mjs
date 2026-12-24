// Core 3.1.0, the save screens (boards M31Saves, M31Travel, M31TwoSaves, M31Handhelds, M31Pair): their words, which screen a
// question gets, and the hooks that put the pages where the boards put them.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  clock, countdown, dayWords, deviceTitle, duration, entrySub, handheldSaves, lastHere, newestBy, overviewSub, questionScreen, sizeWords,
  stateWord, streamsFromHere, travelDetail, travelLine, whenFull, whenShort,
} from "./savesModel.ts";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
// Wednesday 23 December 2026, 9:41 PM local time.
const now = Math.floor(new Date(2026, 11, 23, 21, 41).getTime() / 1000);
const at = (day, hour, minute) => Math.floor(new Date(2026, 11, day, hour, minute).getTime() / 1000);

test("times read like the boards", () => {
  assert.equal(clock(at(23, 21, 12)), "9:12 PM");
  assert.equal(clock(at(23, 0, 5)), "12:05 AM");
  assert.equal(whenFull(at(23, 21, 12), now), "Today, 9:12 PM");
  assert.equal(whenFull(at(22, 23, 20), now), "Yesterday, 11:20 PM");
  assert.equal(whenFull(at(21, 20, 5), now), "Monday, 8:05 PM");
  assert.equal(whenFull(at(18, 19, 48), now), "Friday, 7:48 PM");
  assert.equal(whenFull(at(15, 22, 2), now), "Dec 15, 10:02 PM");
  assert.equal(whenShort(at(23, 13, 15), now), "Today, 1:15 PM");
  assert.equal(whenShort(at(20, 13, 15), now), "Sunday");
  assert.equal(dayWords(at(12, 9, 0), now), "Dec 12");
  assert.equal(lastHere(at(23, 18, 40), now), "Last here today, 6:40 PM");
  assert.equal(lastHere(at(18, 19, 48), now), "Last here Friday, 7:48 PM");
  assert.equal(lastHere(null, now), "Not seen by your server yet");
});

test("durations and sizes", () => {
  assert.equal(duration(40 * 60), "40 min");
  assert.equal(duration(105 * 60), "1 h 45 min");
  assert.equal(duration((33 * 60 + 5) * 60), "33 h 05 min");
  assert.equal(entrySub({ from: "This TV", played: 105 * 60, place: "server" }), "This TV · after 1 h 45 min");
  assert.equal(entrySub({ from: "Thor", played: null, place: "server" }), "Thor");
  assert.equal(entrySub({ from: "This TV", played: null, place: "kept" }), "This TV · a copy kept on this TV");
  assert.equal(sizeWords(131072), "128 KB");
  assert.equal(sizeWords(0), "");
  assert.equal(sizeWords(3 * 1024 * 1024), "3.0 MB");
});

test("two saves: the newest says by how much, and the right screen is chosen", () => {
  assert.equal(newestBy(at(23, 18, 40), at(22, 20, 40)), "Newest, by 22 hours");
  assert.equal(newestBy(at(23, 18, 40), at(23, 18, 0)), "Newest, by 40 minutes");
  assert.equal(newestBy(at(23, 18, 40), at(18, 18, 40)), "Newest, by 5 days");
  assert.equal(questionScreen("both-changed", 1, 2), "two");
  assert.equal(questionScreen("first-sync", 200, 100), "two");
  // The first time for a game, RomM's copy older than this TV's: check the handheld sent its save first.
  assert.equal(questionScreen("first-sync", 100, 200), "first");
  assert.equal(questionScreen("server-older", 100, 200), "first");
  assert.equal(questionScreen("newer-than-suspended", 2, 1), "suspended");
  assert.equal(questionScreen("first-send", null, 2), "sheet");
  assert.equal(deviceTitle("Thor"), "The Thor");
  assert.equal(deviceTitle("This TV"), "This TV");
});

test("the Saves list and the handhelds say only what Core knows", () => {
  assert.deepEqual(stateWord("choose"), { label: "You choose", tone: "ask" });
  assert.equal(stateWord("everywhere").label, "Everywhere");
  assert.equal(stateWord("sending").label, "Sending");
  assert.equal(stateWord("anything").label, "On this TV");
  assert.equal(overviewSub({ from: "Thor", at: at(20, 1, 0) }, now), "Thor · Sunday");
  assert.equal(overviewSub({ from: null, at: at(23, 9, 12) }, now), "Your server · Today, 9:12 AM");
  assert.deepEqual(handheldSaves({ toPickUp: 0, syncsGames: true }), { label: "Up to date", tone: "good" });
  assert.equal(handheldSaves({ toPickUp: 2, syncsGames: true }).label, "2 to pick up");
  assert.equal(handheldSaves({ toPickUp: 0, syncsGames: false }).label, "Nothing synced yet");
  // Streaming: never "Not set up" without Vibepollo's list to go by.
  assert.equal(streamsFromHere({ short: "Thor", name: "AYN Thor" }, null), null);
  assert.equal(streamsFromHere({ short: "Thor", name: "AYN Thor" }, [{ name: "Thor (Moonlight)" }]), true);
  assert.equal(streamsFromHere({ short: "Portal", name: "Retroid Portal" }, [{ name: "Thor" }]), false);
});

test("the launch screen names where the save comes from", () => {
  assert.equal(travelLine("Thor"), "Getting your save from the Thor");
  assert.equal(travelLine(null), "Getting your save from your server");
  assert.equal(travelLine("Steam Deck"), "Getting your save from Steam Deck");
  assert.equal(travelDetail(at(23, 18, 40), null, now), "Today, 6:40 PM");
  assert.equal(travelDetail(at(23, 18, 40), at(22, 20, 0), now), "Today, 6:40 PM · newer than this TV's");
  assert.equal(countdown(now + 582, now), "9:42");
  assert.equal(countdown(now - 5, now), "0:00");
});

test("no em dashes in what the save screens say", () => {
  for (const file of ["./savesModel.ts", "./screens.ts", "./SavesPage.tsx", "./HandheldsPage.tsx", "./PairPage.tsx", "./SaveQuestion.tsx", "./SaveTravel.tsx", "./handheldArt.tsx"]) {
    assert.doesNotMatch(source(file), /\u2014/, file);
  }
});

test("the pages are where the boards put them, and his rules hold", () => {
  assert.match(source("../CoreViews.tsx"), /<SaveScreens \/>/);
  assert.match(source("../game/options.tsx"), /openSavesFor\(game\)/);
  const rows = source("./rows.tsx");
  assert.match(rows, /openAllSaves\(\)/);
  assert.match(rows, /openHandhelds\(\)/);
  assert.match(rows, /openPair\(\)/);
  // Going back asks for a 1 s hold (the controls map's hold to confirm), never a tap.
  assert.match(source("./SavesPage.tsx"), /usePressHold\(\{\s*action: "a", ms: CONFIRM_MS/);
  // The launch waits 20 seconds at most, then starts with this TV's save; a late download can't write over it.
  const rust = source("../../../src-tauri/src/eternal/saves/mod.rs");
  assert.match(rust, /WAIT_BEFORE_PLAY: std::time::Duration = std::time::Duration::from_secs\(20\)/);
  assert.match(rust, /GAVE_UP/);
  // Nothing deletes on the server: no DELETE request anywhere in the save code or the pairing.
  for (const file of ["mod.rs", "history.rs", "handhelds.rs", "server.rs"]) {
    assert.doesNotMatch(source(`../../../src-tauri/src/eternal/saves/${file}`), /\.delete\(|"DELETE"/, file);
  }
  const pair = source("../../../src-tauri/src/eternal/romm_pair.rs");
  assert.doesNotMatch(pair, /\.delete\(|"DELETE"/);
  // His Thor and Portal pictures come from his pack only; the drawings ship.
  assert.match(source("../control/photos/photoModel.ts"), /thor: \{ front: "thor", top: "thorlid" \}/);
  assert.match(source("../control/photos/photoModel.ts"), /portal: \{ front: "portal", back: "portalback" \}/);
});
