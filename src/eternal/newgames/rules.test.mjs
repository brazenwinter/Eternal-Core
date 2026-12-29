// Core 3.4.0 (drawings 1 to 9): the rules behind Coming up, Launch night, the first launch, Series you love, PC ports,
// achievements in ports, Workshop items and the Steam Frame, and the hooks in shared files that keep them reachable.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  comingList, countdownParts, countdownTarget, daysUntil, firstLaunchDue, frameStage, lastHour, launchDayGame, laterText,
  playChoice, playedFor, portAchievementState, portOfGame, portsForRom, PORTS, releaseOf, seasonOf, seriesFromPlay,
  seriesNewsDue, sizeText, vrChoice, workshopClashes,
} from "./rules.ts";

const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const at = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();

test("a release is only as precise as Steam says", () => {
  assert.equal(releaseOf("2027-01-15").precision, "day");
  assert.equal(releaseOf("2027-03").precision, "month");
  assert.equal(releaseOf("Q2 2027").precision, "quarter");
  assert.equal(releaseOf("2027").precision, "year");
  assert.equal(releaseOf(null).precision, "none");
  assert.equal(releaseOf("Coming soon").precision, "none");
  // A countdown only with a real day; the unlock time wins over midnight when Steam gives one.
  assert.equal(countdownTarget(releaseOf("2027-03")), null);
  const exact = Math.floor(at(2027, 1, 15, 13) / 1000);
  assert.equal(countdownTarget(releaseOf("2027-01-15", exact)), exact * 1000);
  assert.equal(countdownTarget(releaseOf("2027-01-15")), at(2027, 1, 15));
  assert.equal(seasonOf(releaseOf("Q2 2027").at), "Spring");
});

test("the countdown's three numbers and whole days", () => {
  assert.deepEqual(countdownParts(at(2027, 1, 15, 13), at(2027, 1, 9, 9, 41)), { days: 6, hours: 3, minutes: 19 });
  assert.deepEqual(countdownParts(1000, 5000), { days: 0, hours: 0, minutes: 0 });
  assert.equal(daysUntil(at(2027, 1, 15, 13), at(2027, 1, 9, 23, 59)), 6);
});

test("Coming up: wishlist first, Not for me never, dated on the line, the rest waiting", () => {
  const now = at(2027, 1, 9, 9);
  const list = comingList([
    { id: "a", name: "Night Parcel", why: "big", release: releaseOf("2027-01-20") },
    { id: "b", name: "Tide Runner II", why: "wishlist", release: releaseOf("2027-01-15") },
    { id: "b", name: "Tide Runner II", why: "series", release: releaseOf("2027-01-15") },
    { id: "c", name: "Hollow Choir", why: "big", release: releaseOf("2027-03") },
    { id: "d", name: "Sky Ledger", why: "series", release: releaseOf("2027") },
    { id: "e", name: "Gone", why: "wishlist", release: releaseOf("2027-01-02") },
    { id: "f", name: "Nope", why: "wishlist", release: releaseOf("2027-01-12") },
  ], new Set(["f"]), now);
  assert.deepEqual(list.dated.map((game) => game.id), ["b", "a"]);
  assert.equal(list.dated[0].why, "wishlist");
  assert.deepEqual(list.later.map((game) => game.id), ["c", "d"]);
  const month = (time) => new Date(time).toLocaleString("en-US", { month: "long" });
  assert.equal(laterText("Hollow Choir", releaseOf("2027-03"), month), "Hollow Choir, March");
  assert.equal(laterText("Paper Kingdom II", releaseOf("Q2 2027"), month), "Paper Kingdom II, spring");
  assert.equal(laterText("Sky Ledger", releaseOf("2027"), month), "Sky Ledger, 2027");
});

test("Launch night: owned or followed, one day, X turns it off, Christmas wins, the owned one wins", () => {
  const now = at(2027, 1, 15, 13, 4);
  const games = [
    { id: "w", name: "Followed", owned: false, followed: true, target: at(2027, 1, 15, 10) },
    { id: "o", name: "Owned", owned: true, followed: false, target: at(2027, 1, 15, 13) },
    { id: "x", name: "Neither", owned: false, followed: false, target: at(2027, 1, 15, 9) },
  ];
  assert.equal(launchDayGame(games, now, { christmas: false, notToday: new Set() })?.id, "o");
  assert.equal(launchDayGame(games, now, { christmas: false, notToday: new Set(["o"]) })?.id, "w");
  assert.equal(launchDayGame(games, now, { christmas: true, notToday: new Set() }), null);
  assert.equal(launchDayGame(games, at(2027, 1, 16, 1), { christmas: false, notToday: new Set() }), null, "it ends that night");
  const hour = lastHour([{ id: "o", name: "Owned", owned: true, followed: false, target: at(2027, 1, 15, 13) }], at(2027, 1, 15, 12, 2));
  assert.equal(hour?.minutes, 58);
  assert.ok(hour && hour.filled > 0 && hour.filled < .05);
  assert.equal(lastHour([{ id: "o", name: "Owned", owned: true, followed: false, target: at(2027, 1, 15, 13) }], at(2027, 1, 15, 11)), null);
});

test("the first launch: once, for a game new to Core", () => {
  assert.equal(firstLaunchDue({ id: "a", playtimeMinutes: 0 }, new Set()), true);
  assert.equal(firstLaunchDue({ id: "a", playtimeMinutes: 0 }, new Set(["a"])), false);
  assert.equal(firstLaunchDue({ id: "b", playtimeMinutes: 90 }, new Set()), false);
  assert.equal(firstLaunchDue({ id: "c", playtimeMinutes: 0, lastPlayed: 1700000000 }, new Set()), false);
});

test("Series you love: hours make a series, switched-off ones stay out, three pieces of news", () => {
  const series = seriesFromPlay([
    { id: "1", name: "Tide Runner", minutes: 38 * 60, franchises: ["Tide Runner"] },
    { id: "2", name: "Low Water", minutes: 6 * 60, franchises: ["Tide Runner"] },
    { id: "3", name: "Brief", minutes: 30, franchises: ["Short Series"] },
    { id: "4", name: "Ember Reach", minutes: 41 * 60, franchises: ["Ember Reach"] },
  ], new Set(["ember reach"]));
  assert.deepEqual(series, [{ name: "Tide Runner", minutes: 44 * 60, games: 2 }]);
  const now = at(2027, 1, 9);
  assert.equal(seriesNewsDue(releaseOf("2027"), now, []), "page");
  assert.equal(seriesNewsDue(releaseOf("2027"), now, ["page"]), null);
  assert.equal(seriesNewsDue(releaseOf("2027-01-15"), now, ["page"]), "date");
  assert.equal(seriesNewsDue(releaseOf("2027-01-15"), at(2027, 1, 15, 12), ["page", "date"]), "out");
  assert.equal(seriesNewsDue(releaseOf("2027-01-15"), at(2027, 1, 15, 12), ["page", "date", "out"]), null);
});

test("PC ports: linked to the ROM, Play remembers, the emulator one press away", () => {
  const ports = portsForRom({ name: "Legend of Zelda, The - Majora's Mask (USA)", console: "n64" });
  assert.deepEqual(ports.map((port) => port.id), ["zelda64recomp", "2ship2harkinian"]);
  assert.equal(portsForRom({ name: "Majora's Mask", console: "ps1" }).length, 0);
  assert.equal(portOfGame({ name: "Zelda 64: Recompiled" })?.id, "zelda64recomp");
  assert.equal(portOfGame({ name: "Something", exe: "C:\\Games\\2ship\\2ship.exe" })?.id, "2ship2harkinian");
  assert.equal(portOfGame({ name: "Starship Troopers: Extermination" }), null, "a name that only starts like a port's isn't one");
  assert.equal(playChoice(undefined, ["zelda64recomp"]), "zelda64recomp");
  assert.equal(playChoice("emulator", ["zelda64recomp"]), "emulator");
  assert.equal(playChoice("2ship2harkinian", ["zelda64recomp"]), "zelda64recomp", "a port that's gone falls back");
  assert.equal(playChoice(undefined, []), "emulator");
  const bof = PORTS.find((port) => port.id === "bof3");
  assert.equal(portAchievementState(bof, true), "works");
  assert.equal(portAchievementState(PORTS[0], true), "emulator");
  assert.equal(portAchievementState(PORTS[0], false), "none");
});

test("Workshop items: sizes, and clashes with Forge's mods by file", () => {
  assert.equal(sizeText(41 * 1024 * 1024), "41 MB");
  assert.equal(sizeText(1.2 * 1024 * 1024 * 1024), "1.2 GB");
  assert.deepEqual(workshopClashes([{ title: "Old Tractor Pack", files: ["Data\\Orchards.xml"] }], [{ name: "Better Orchards", files: ["data/orchards.xml", "x.dds"] }]),
    [{ mod: "Better Orchards", item: "Old Tractor Pack", files: 1 }]);
});

test("the Steam Frame: rings until the headset answers, then the game", () => {
  assert.equal(frameStage({ steamvr: false, headset: false }, false, true), "starting");
  assert.equal(frameStage({ steamvr: true, headset: false }, false, true), "waiting");
  assert.equal(frameStage({ steamvr: true, headset: true }, false, true), "found");
  assert.equal(frameStage({ steamvr: true, headset: true }, true, true), "playing");
  assert.equal(vrChoice(true, "tv"), "vr");
  assert.equal(vrChoice(false, "tv"), "tv");
  assert.equal(playedFor(24 * 60_000), "24 min");
  assert.equal(playedFor(65 * 60_000), "1 h 5 min");
});

test("the hooks in shared files stay in place", () => {
  assert.match(read("src/eternal/storefront/storeRules.ts"), /"coming"/);
  assert.match(read("src/store.ts"), /newgames\/launch/);
  assert.match(read("src/eternal/motion/warp.tsx"), /FirstLaunchMoment/);
  assert.match(read("src/eternal/forge/ForgePage.tsx"), /WorkshopRow/);
  assert.match(read("src/eternal/game/options.tsx"), /useNewGameOptionItems/);
  assert.match(read("src/eternal/Starfield.tsx"), /LaunchDress/);
  assert.match(read("src/components/AchievementList.tsx"), /PortAchievementsLine/);
  assert.match(read("src/eternal/settingsRows.ts"), /seriesRows\(setFlow\)/);
  assert.match(read("src/eternal/CoreSettings.tsx"), /SERIES_FLOW/);
  assert.match(read("src-tauri/src/achievement_events.rs"), /new_games::port_console/);
  assert.match(read("src/eternal/motion/index.tsx"), /NewGamesLayer/);
  assert.match(read("src-tauri/src/eternal/mod.rs"), /new_games::core_coming_details/);
  assert.match(read("src-tauri/src/eternal/build_support.rs"), /"core_coming_details"/);
  // Steam stays silent: nothing in the new code opens Steam's own pages except the Workshop's "Open in Steam" button.
  const rust = read("src-tauri/src/eternal/new_games.rs");
  assert.doesNotMatch(rust, /steam:\/\/open\/|steam:\/\/nav\//);
});
