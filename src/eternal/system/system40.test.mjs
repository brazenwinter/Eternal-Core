// Run with: node --test src/eternal/system/system40.test.mjs
// Core 4.0.0 (his 3.5.0 tour, items 5, 18, 22, 27): Health rows have a fix behind every press, the sheet never promises a press
// it can't do, Lossless Scaling's notices give the real reason, the AMD row follows AMD Software, and the page-hang watch.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { goneTargets } from "./healthFixRules.ts";
import { pageStall, HANG_MS, TICK_MS } from "./hangRules.ts";
import { pcNeeds, pcPromise } from "../jarvis/todayRules.ts";
import { watchWords, newerToTell } from "../devices/amdRules.ts";
import { losslessWhy, wayNotice } from "../lossless/reasons.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("his xemu that's gone gets Set up with Core's xbased, and a console Core can't set up gets none", () => {
  const gone = [
    { id: "p-xemu", preset: "xemu", consoles: ["xbox"] },
    { id: "p-odd", preset: "something", consoles: ["odd"] },
  ];
  const dead = [{ id: "p-xemu", preset: "xemu", console: "xbox", usual: "xbased" }];
  const checked = (console, preset) => console === "xbox" && preset === "xbased";
  assert.deepEqual(goneTargets(gone, dead, new Set(), checked), [{ id: "p-xemu", console: "xbox", preset: "xbased" }]);
  // Once Core's xbased is here, there's nothing left to set up for that console.
  assert.deepEqual(goneTargets(gone, dead, new Set(["xbased"]), checked), []);
  // A removed Dolphin comes back as Core's own Dolphin, one target per console.
  const dolphins = [{ id: "a", preset: "dolphin", consoles: ["wii", "gamecube"] }, { id: "b", preset: "dolphin", consoles: ["wii"] }];
  assert.deepEqual(goneTargets(dolphins, [], new Set(), () => true), [{ id: "a", console: "wii", preset: "dolphin" }]);
});

test("the rows he met in the tour each have a fix behind their button", () => {
  const health = read("./health.ts");
  const row = (id, from) => health.slice(health.indexOf(from), health.indexOf(from) + 900);
  // Emulator found but not set up: Set up (Core's own set-up path) and Forget it.
  const emulators = row("emulators", "Set up but not found");
  assert.match(emulators, /label: t\("Set up"\), run: \(\) => setUpGone\(targets\)/);
  assert.match(emulators, /alt: \{ label: t\("Forget it"\)/);
  assert.match(health, /setUpConsole\(/, "Set up goes through Core's set-up path");
  // Lossless Scaling as administrator: opens it, so he can turn that off.
  assert.match(row("lossless", "health.losslessAdminMismatch ?"), /fixWith\("lossless-open"/);
  // RomM: opens Core's own sign-in sheet; he signs in, Core never does.
  assert.match(row("romm", "Core isn't signed in to your RomM"), /label: t\("Sign in"\), run: openRommSignIn/);
  assert.match(read("../../../src-tauri/src/eternal/health.rs"), /"lossless-open" =>/);
});

test("the sheet's line never promises a press it can't do", () => {
  const rows = [
    { id: "emulators", title: "Emulators", detail: "Set up but not found: xemu", state: "warn", fixLabel: "Set up", altLabel: "Forget it" },
    { id: "bios", title: "BIOS", detail: "Missing", state: "bad", fixLabel: null },
    { id: "clock", title: "Clock", detail: "Right", state: "ok" },
  ];
  const { needs } = pcNeeds(rows, [], []);
  assert.equal(needs.length, 2);
  assert.equal(needs.find((need) => need.id === "emulators").altLabel, "Forget it");
  assert.equal(pcPromise(needs), "1 of 2 fix with one press");
  assert.equal(pcPromise(needs.filter((need) => need.fixLabel)), "Fix it with one press");
  assert.equal(pcPromise(needs.filter((need) => !need.fixLabel)), "This one is yours to look at");
  const fixable = needs.find((need) => need.fixLabel), yours = needs.find((need) => !need.fixLabel);
  assert.equal(pcPromise([fixable, fixable]), "Fix each with one press");
  assert.equal(pcPromise([yours, yours]), "These are yours to look at");
  assert.equal(pcPromise([]), "Nothing needs you");
  assert.doesNotMatch(read("../jarvis/todayCards.tsx"), /"Fix each with one press"/, "the old promise is gone from the card");
});

test("the AMD row follows AMD Software: installing, restart, updated, never a percentage", () => {
  const base = { from: "25.12.1", target: "26.12.1", version: null, started: 1000 };
  assert.equal(watchWords({ ...base, phase: "waiting" }, 1010).value, "Waiting for AMD Software");
  assert.equal(watchWords({ ...base, phase: "installing" }, 1010).value, "Installing…");
  assert.equal(watchWords({ ...base, phase: "restart" }, 1010).value, "Restart to finish");
  assert.equal(watchWords({ ...base, phase: "updated", version: "26.12.1" }, 1010).value, "Updated to 26.12.1");
  assert.equal(watchWords({ ...base, phase: "updated", version: "26.12.1" }, 1000 + 2 * 86400), null, "a day later the usual row is back");
  assert.equal(watchWords({ ...base, phase: "idle" }, 1010), null);
  assert.equal(watchWords(null, 1010), null);
  for (const phase of ["waiting", "installing", "restart", "updated"]) {
    const words = watchWords({ ...base, phase, version: "26.12.1" }, 1010);
    assert.doesNotMatch(`${words.value} ${words.detail}`, /%/);
  }
});

test("a newer driver is told once, quietly, and never one that's installed", () => {
  const newest = { source: "amd", version: "26.12.1", upToDate: false, note: null };
  assert.equal(newerToTell(newest, []), "26.12.1");
  assert.equal(newerToTell(newest, ["26.12.1"]), null);
  assert.equal(newerToTell({ ...newest, upToDate: true }, []), null);
  assert.equal(newerToTell({ ...newest, source: "windows-update" }, []), null);
  assert.equal(newerToTell(null, []), null);
  assert.match(read("../devices/amd.ts"), /silent: true, detail: t\("AMD Software installs it/);
});

test("Lossless Scaling's notices give the real reason", () => {
  assert.equal(losslessWhy(new Error("Lossless Scaling could not take over the game. Choose borderless window in the game's video settings.")),
    "It couldn't take over the game. Choose borderless window in the game's video settings");
  assert.equal(losslessWhy("Lossless Scaling itself is open."), "Lossless Scaling's own window was open");
  assert.equal(losslessWhy("something new"), undefined);
  assert.equal(losslessWhy(undefined), undefined);
  assert.equal(wayNotice({ game: "1174180", way: "direct", reason: null }), null, "Core closed it itself: nothing to say");
  const kept = wayNotice({ game: "1174180", way: "shortcut", reason: "Lossless Scaling runs as administrator, so Core can't close it. Core uses its shortcut instead" });
  assert.equal(kept.text, "Lossless Scaling uses its shortcut for {game}");
  assert.match(kept.detail, /administrator/);
  assert.match(read("../controlCenter/perfTiles.tsx"), /why: losslessWhy\(error\)/);
  assert.doesNotMatch(read("../../../src-tauri/src/lossless_scaling.rs"), /const PROGRAM_OPEN/);
});

test("the page counts as hung only past two seconds, and never while hidden", () => {
  assert.equal(HANG_MS, 2000);
  assert.ok(TICK_MS < HANG_MS);
  assert.equal(pageStall(TICK_MS + 30, false), 0);
  assert.equal(pageStall(2000 + TICK_MS, false), 0, "exactly two seconds late is not a hang");
  assert.equal(pageStall(5300 + TICK_MS, false), 5300);
  assert.equal(pageStall(6000, true), 0);
});
