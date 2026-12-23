// Core 2.2.0: Steam's Desktop layout counts as the Steam Controller, a real keyboard stays the keyboard.
// Core 2.4.0: Core reads the controller itself; Steam's typed doubles of a press are dropped, the 2.2.0 rule is the fallback.
// Core 2.4.x (his 2.4.0 tour: "Core's menus" still acted twice per press): Steam's copy is dropped whichever arrives first,
// with its repeats, and a real keyboard no longer switches the check off. The Rust filter in front of it has its own tests
// (src-tauri/src/eternal/steam_echo.rs).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  clickFromSteamController, droppedLine, ECHO_WAIT_MS, keyFromSteamController, onlyKeyboardSends, PAD_ECHO_MS, padSignature,
  pointerFromSteamController, REAL_KEYBOARD_MS, sourcesLine, steamCopyPossible, SteamEcho,
} from "./eternal/devices/steamKeysRules.ts";

const on = { controller: true, steam: true, realKeyboardAt: -Infinity };
const read = (padAt = -Infinity, extra = {}) => ({ ...on, sdl: true, padAt, ...extra });
const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("fallback: Steam's layout keys count as the controller while Core's reader doesn't have it", () => {
  for (const key of ["Enter", "Escape", "ArrowUp", "ArrowLeft", " ", "Tab"]) assert.equal(keyFromSteamController(on, key, 1000), true, key);
  assert.equal(pointerFromSteamController(on, 1000), true);
  assert.equal(keyFromSteamController({ ...on, controller: false }, "Enter", 1000), false);
  assert.equal(keyFromSteamController({ ...on, steam: false }, "Enter", 1000), false);
  assert.equal(pointerFromSteamController({ ...on, steam: false }, 1000), false);
  assert.equal(keyFromSteamController({ ...on, sdl: true }, "Enter", 1000), false, "with Core reading it, the 2.2.0 rule is off");
});

test("key after the pad sample: dropped at once", () => {
  const echo = new SteamEcho();
  assert.equal(echo.key(read(1000), "Enter", 1040).verdict, "drop");
  assert.match(echo.key(read(1000), "ArrowDown", 1000 + PAD_ECHO_MS).why, /Core read the pad 160 ms before it/);
});

test("key before the pad sample (the 2.4.0 bug): held back, then dropped when the pad change arrives", () => {
  const echo = new SteamEcho();
  // 2.4.0 let this one act: no pad change had been seen yet.
  assert.equal(echo.key(read(-Infinity), "Enter", 5000).verdict, "wait");
  assert.deepEqual(echo.expire(5000 + ECHO_WAIT_MS - 1), [], "still waiting");
  assert.deepEqual(echo.padChanged(5012), [{ key: "Enter", waited: 12 }]);
  assert.deepEqual(echo.expire(9000), [], "dropped, never acts later");
  // The same with the pad change late but inside the wait.
  assert.equal(echo.key(read(5012), "Escape", 6000).verdict, "wait");
  assert.deepEqual(echo.padChanged(6000 + ECHO_WAIT_MS), [{ key: "Escape", waited: ECHO_WAIT_MS }]);
});

test("a key with no pad change near it acts after the short wait (a real keyboard, a remote app)", () => {
  const echo = new SteamEcho();
  assert.equal(echo.key(read(1000), "Enter", 9000).verdict, "wait");
  assert.deepEqual(echo.expire(9000 + ECHO_WAIT_MS), ["Enter"]);
  assert.deepEqual(echo.padChanged(9000 + ECHO_WAIT_MS + 5), [], "a pad change after it has acted takes nothing back");
});

test("held key and its repeats follow what happened to its press", () => {
  const echo = new SteamEcho();
  assert.equal(echo.key(read(1000), "ArrowDown", 1010).verdict, "drop");
  assert.equal(echo.key(read(1000), "ArrowDown", 1400, { repeat: true }).verdict, "drop", "2.4.0 let repeats act");
  assert.equal(echo.key(read(1000), "ArrowDown", 1500, { repeat: true }).verdict, "drop");
  echo.keyUp("ArrowDown");
  // A press still being checked: its repeats wait with it.
  assert.equal(echo.key(read(1000), "ArrowUp", 8000).verdict, "wait");
  assert.equal(echo.key(read(1000), "ArrowUp", 8030, { repeat: true }).verdict, "drop");
  echo.expire(8000 + ECHO_WAIT_MS);
  // A press that acted (a real key held): its repeats act.
  assert.equal(echo.key(read(1000), "ArrowUp", 8400, { repeat: true }).verdict, "act");
  echo.keyUp("ArrowUp");
  assert.equal(echo.key(read(1000), "ArrowUp", 9500).verdict, "wait", "after letting go, a new press is judged afresh");
});

test("a real keyboard letter typed during the tour no longer switches the check off", () => {
  const echo = new SteamEcho();
  const typed = read(-Infinity, { realKeyboardAt: echo.seenLetter(read(-Infinity), 1000) });
  assert.equal(typed.realKeyboardAt, 1000);
  // 2.4.0 stopped dropping for 90 s here.
  assert.equal(echo.key({ ...typed, padAt: 2000 }, "Enter", 2010).verdict, "drop");
  assert.equal(echo.key({ ...typed, padAt: 2000 }, "s", 2010).verdict, "drop", "a letter Steam's layout sends with a press is its copy too");
  // A letter Steam typed with a press isn't a keyboard (the 2.2.0 fallback's prompts).
  assert.equal(echo.seenLetter(read(3000, { realKeyboardAt: -Infinity }), 3010), -Infinity, "right after the press");
  const early = echo.seenLetter(read(-Infinity, { realKeyboardAt: -Infinity }), 4000);
  assert.equal(early, 4000);
  assert.equal(echo.realKeyboardAt(early, 4010), -Infinity, "right before the press: taken back");
  assert.equal(echo.realKeyboardAt(5000, 9000), 5000);
});

test("typing in a text field, Core's own replayed keys, Steam closed, or Core's reader without the controller: keys act", () => {
  const echo = new SteamEcho();
  assert.equal(echo.key(read(1000), "Enter", 1010, { typing: true }).verdict, "act");
  assert.equal(echo.key(read(1000), "Escape", 1010, { trusted: false }).verdict, "act", "the mouse Back button's replayed Escape");
  assert.equal(echo.key(read(1000, { steam: false }), "Enter", 1010).verdict, "act");
  assert.equal(echo.key(read(1000, { sdl: false }), "Enter", 1010).verdict, "act");
  assert.equal(steamCopyPossible(read(1000)), true);
});

test("a mouse click from a trigger or a trackpad that comes with a press is Steam's", () => {
  assert.equal(clickFromSteamController(read(1000), 1030), true);
  assert.equal(clickFromSteamController(read(1000), 1000 + PAD_ECHO_MS + 1), false, "a real click later");
  assert.equal(clickFromSteamController(read(1000, { steam: false }), 1030), false);
  assert.equal(clickFromSteamController(read(1000, { sdl: false }), 1030), false);
  const steamKeys = source("./eternal/devices/steamKeys.ts");
  assert.match(steamKeys, /event\.type === "pointerdown" && clickFromSteamController\(state\(\), now\)/);
  assert.match(steamKeys, /event\.stopImmediatePropagation\(\)/);
});

test("pad changes are presses and stick or trigger steps, not a resting stick's noise", () => {
  assert.equal(padSignature(0, [120, -90, 40, 0, 0, 0]), padSignature(0, [600, -400, 0, 300, 100, 0]));
  assert.equal(padSignature(0, [-90, 60, -30, 0, 0, 0]), padSignature(0, [90, -60, 30, 0, 0, 0]), "noise either side of centre");
  assert.notEqual(padSignature(1, [0, 0, 0, 0, 0, 0]), padSignature(0, [0, 0, 0, 0, 0, 0]));
  assert.notEqual(padSignature(0, [0, 20000, 0, 0, 0, 0]), padSignature(0, [0, 0, 0, 0, 0, 0]));
  assert.notEqual(padSignature(0, [-20000, 0, 0, 0, 0, 0]), padSignature(0, [20000, 0, 0, 0, 0, 0]));
  assert.notEqual(padSignature(0, [0, 0, 0, 0, 0, 30000]), padSignature(0, [0, 0, 0, 0, 0, 0]), "a trigger pulled");
});

test("start and reconnect: no gap before the check knows the controller", () => {
  const steamKeys = source("./eternal/devices/steamKeys.ts");
  assert.match(steamKeys, /listen<NativePadState>\("aster-pad-state"/, "Steam Controllers known from Core's pad list at once");
  assert.match(steamKeys, /steam: steamControllerChecked \? steamRunning : true/, "before the first Steam check, keys wait rather than act twice");
  const watch = source("./eternal/steamController.ts");
  assert.match(watch, /window\.setTimeout\(runCheck, 0\)/, "2.4.0 waited 4 s");
});

test("one pad path per frame: SDL's pads, or the web's when SDL has none, never both", () => {
  const input = source("./input.ts");
  assert.match(input, /const gamepads: readonly \(NavigationGamepad \| null\)\[\] = nativeNavigation\.length \? nativeNavigation : browserPads;/);
  assert.match(input, /const fallback = browserTilt && Math\.hypot\(rightStick\.x, rightStick\.y\) <= \.2 \? browserTilt : undefined;/);
  assert.match(input, /rightTarget\(!!fallback\)/, "the web's right stick only adjusts a level, never pages a menu");
});

test("input.ts asks for every key, repeats too, and acts on a held-back key only when told", () => {
  const input = source("./input.ts");
  assert.match(input, /const steamCopy = coreSteamKeys\?\.drop\?\.\(e, typing, action, \(\) => actOnKey\(e, action, typing\)\);/);
  assert.match(input, /if \(steamCopy === true \|\| steamCopy === "drop" \|\| steamCopy === "wait"\) \{ e\.preventDefault\(\); return; \}/);
  assert.doesNotMatch(input, /!e\.repeat && coreSteamKeys\?\.drop/, "2.4.0 skipped the check for repeats");
  assert.match(input, /coreSteamKeys\?\.keyUp\?\.\(event\)/);
});

test("log lines say what was dropped and why, never the letter typed", () => {
  assert.equal(droppedLine("a", "Enter", "Core read the pad 6 ms before it"),
    "[core:pads] dropped Steam's copy of a (Enter; the page's check: Core read the pad 6 ms before it)");
  assert.doesNotMatch(droppedLine("y", "s", "x"), /\bs;/);
  assert.match(droppedLine("y", "s", "x"), /a letter or digit key/);
  assert.match(sourcesLine([3], []), /read from SDL pad 3; web gamepads none/);
  assert.match(sourcesLine([3], ["Xbox 360 Controller (XInput STANDARD GAMEPAD)"]), /but unused while SDL reads pads/);
});

test("letters and digits are a real keyboard, and keep the keyboard prompts for a while (2.2.0 fallback)", () => {
  assert.equal(onlyKeyboardSends("s"), true);
  assert.equal(onlyKeyboardSends("1"), true);
  assert.equal(onlyKeyboardSends(" "), false);
  assert.equal(onlyKeyboardSends("Enter"), false);
  assert.equal(keyFromSteamController(on, "s", 1000), false);
  const typed = { ...on, realKeyboardAt: 1000 };
  assert.equal(keyFromSteamController(typed, "Enter", 2000), false);
  assert.equal(pointerFromSteamController(typed, 2000), false);
  assert.equal(keyFromSteamController(typed, "Enter", 1000 + REAL_KEYBOARD_MS), true);
  assert.equal(keyFromSteamController(on, "Enter", 1000, true), false, "typing in a text field is the keyboard");
});

test("input.ts claims the Steam Controller's prompts for those keys", () => {
  const input = source("./input.ts");
  assert.match(input, /model: "core-steam-controller"/);
  assert.match(input, /coreSteamKeys\?\.key\(e, typing\)\) coreSteamPadPress\(\)/);
  assert.match(input, /if \(!steamPad\) showDevice\("keys"\)/);
});

test("a View tap opens Orbit only in Aster mode, and the picture in picture chord is latched across pads", () => {
  const app = source("./App.tsx");
  assert.match(app, /if \(!repeat && !coreMarksOn\(\)\) openNavigation\(\);/);
  const input = source("./input.ts");
  assert.match(input, /chord: !!chordLatch/);
  assert.match(input, /if \(!pair\.chord && !pair\.held && !pair\.sent && !chordLatch\)/);
});

test("Rust: the filter is wired into the controller loop and Core's own sent input is marked", () => {
  const guide = source("../src-tauri/src/guide.rs");
  assert.match(guide, /crate::eternal::steam_echo::sample\(&mut steam_echo, &steam_pads\);/);
  assert.match(guide, /crate::eternal::pads::second_paths_to_skip\(/);
  for (const file of ["wiimote.rs", "control/inject.rs", "shortcuts.rs"]) {
    assert.match(source(`../src-tauri/src/eternal/${file}`), /dwExtraInfo: crate::eternal::steam_echo::CORE_INPUT_MARK/, file);
  }
});
