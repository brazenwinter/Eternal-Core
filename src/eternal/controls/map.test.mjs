// Core 2.3.0: the controls map (map.ts) keeps his rules (22 Dec): one meaning per button and gesture where a screen can be,
// two hold lengths only, no B for Home, the flick only on a notice. Core 3.0.0 (his map, 22 Dec 9:29 PM ET): shortcuts are
// Home and one Core button (or a back button alone), unique; Select is Jarvis's (hold to talk); the clash check runs here.
import assert from "node:assert/strict";
import test from "node:test";
import * as map from "./map.ts";

const { MAP, MEANINGS, SCOPES, ALTERNATIVES, scopesOf, buttonsOf } = map;

test("no button, gesture and scope means two things (bar the L2/R2 alternatives)", () => {
  const alternative = (a, b) => ALTERNATIVES.some(([x, y]) => x === a && y === b || x === b && y === a);
  const seen = new Map();
  for (const meaning of MEANINGS) {
    const binding = MAP[meaning];
    for (const button of buttonsOf(binding)) for (const scope of scopesOf(binding)) {
      const key = `${binding.combo ?? button}|${binding.gesture}|${scope}`;
      const other = seen.get(key);
      assert.ok(!other || alternative(other, meaning), `${key} is both ${other} and ${meaning}`);
      seen.set(key, meaning);
    }
  }
});

test("every meaning has a label and real scopes", () => {
  for (const meaning of MEANINGS) {
    assert.ok(MAP[meaning].label.trim(), meaning);
    for (const scope of scopesOf(MAP[meaning])) assert.ok(SCOPES.includes(scope), `${meaning}: ${scope}`);
  }
});

test("only two hold lengths: 0.6 s and 1 s with a ring", () => {
  assert.deepEqual([...map.HOLD_LENGTHS], [600, 1000]);
  assert.equal(map.HOLD_MS, 600);
  assert.equal(map.CONFIRM_MS, 1000);
  for (const meaning of MEANINGS) {
    const ms = map.holdMsOf(MAP[meaning].gesture);
    assert.ok(ms === 0 || map.HOLD_LENGTHS.includes(ms), `${meaning} holds ${ms} ms`);
  }
});

test("Select's one hold is Jarvis (3.0.0), its tap Jarvis's page, and B never means Home", () => {
  for (const meaning of MEANINGS) {
    const binding = MAP[meaning];
    if (binding.button === "view" && binding.gesture !== "tap") assert.equal(meaning, "jarvis", `${meaning} holds Select`);
    if (buttonsOf(binding).includes("b")) assert.notEqual(meaning, "home", "B means Home");
  }
  assert.equal(MAP.jarvis.button, "view");
  assert.equal(MAP.jarvis.gesture, "hold");
  assert.equal(MAP.jarvisPage.button, "view");
  assert.equal(MAP.jarvisPage.gesture, "tap");
  assert.equal(MAP.home.button, "l3");
  assert.equal(MAP.home.gesture, "hold");
  // No pad's stand-in holds View any more (his map: "Holding it changes from the Home page to Jarvis").
  for (const [pad, stands] of Object.entries(map.STAND_INS)) {
    assert.ok(!("holdL3" in stands), `${pad} still holds − for Home`);
    for (const [button, words] of Object.entries(stands)) assert.ok(!/hold\s*(−|view)/i.test(words), `${pad}: ${button} is a View hold`);
  }
});

test("the flick clears only on a notice; X is options; Y is search at once (no hold Y)", () => {
  assert.deepEqual([...scopesOf(MAP.clear)], ["notice"]);
  assert.equal(MAP.clear.gesture, "flick");
  assert.ok(scopesOf(MAP.options).includes("notice"));
  assert.equal(MAP.options.button, "x");
  assert.equal(MAP.search.button, "y");
  assert.equal(MAP.search.gesture, "tap");
  for (const meaning of MEANINGS) if (MAP[meaning].button === "y") assert.equal(MAP[meaning].gesture, "tap", `${meaning} holds Y`);
});

test("meaningOf picks the screen's own alternative, else the list's ends", () => {
  assert.equal(map.meaningOf("lt", "tap", "screen"), "listEnds");
  assert.equal(map.meaningOf("lt", "tap", "screen", (m) => m === "subTabs"), "subTabs");
  assert.equal(map.meaningOf("x", "tap", "notice"), "options");
  assert.equal(map.meaningOf("view", "hold", "screen"), "jarvis");
  assert.equal(map.meaningOf("y", "hold", "screen"), undefined);
  assert.equal(map.meaningOf("lb", "tap", "player"), "playerStep");
  assert.equal(map.sideOf("tabs", "rb"), 1);
  assert.equal(map.sideOf("tabs", "lb"), -1);
});

test("shortcut defaults are Home and one Core button, unique, and every one works over games", () => {
  const combos = map.SHORTCUT_ACTIONS.flatMap((action) => action.defaultCombo ? [action.defaultCombo] : []);
  assert.equal(new Set(combos).size, combos.length);
  assert.equal(combos.length, 9);
  for (const combo of combos) {
    assert.equal(map.comboProblem(combo), undefined, combo);
    assert.ok(map.parseCombo(combo).buttons.includes("home"), combo);
    assert.equal(map.parseCombo(combo).buttons.length, 2, combo);
  }
  assert.equal(map.comboProblem("x"), "single");
  assert.equal(map.comboProblem("home"), "home");
  assert.equal(map.comboProblem("view+x"), "select");
  assert.equal(map.comboProblem("a+b"), "noHome");
  assert.equal(map.comboProblem("home+view"), "select");
  assert.equal(map.comboProblem("home+lt"), "volume");
  assert.equal(map.comboProblem("home+rt"), "volume");
  assert.equal(map.comboProblem("home+r3"), "mouse"); // 3.3.0: Aster 1.1's mouse and keyboard anywhere
  assert.equal(map.comboProblem("home+up"), "later"); // the house waits for his lights
  assert.equal(map.comboProblem("home+a+b"), "many");
  // Core 3.1.0 (A4, his answer 23 Dec): Home + L3 is the shortcut list, and Home + Start held is its press on pads with no
  // stick to click; neither can be a row of his table. Home + Start's tap stays picture in picture.
  assert.equal(map.comboProblem("home+l3"), "list");
  assert.equal(map.comboProblem("home+menu@hold"), "list");
  assert.equal(map.comboProblem("home+menu@confirm"), "list");
  assert.equal(map.comboProblem("home+menu"), undefined);
  assert.equal(map.comboProblem("r4"), undefined);
  for (const problem of ["single", "home", "select", "noHome", "volume", "mouse", "later", "list", "many", "invalid"]) assert.ok(map.COMBO_PROBLEM_WORDS[problem], problem);
  assert.equal(map.comboKey({ buttons: ["x", "home"], gesture: "hold" }), "home+x@hold");
  assert.deepEqual(map.parseCombo("home+b@confirm"), { buttons: ["home", "b"], gesture: "confirm" });
  for (const action of map.SHORTCUT_ACTIONS) if (action.defaultCombo) assert.ok(action.inGames, action.id);
  // Sleep, Settings and the shell's own places stay off over games.
  for (const id of ["sleep", "settings", "quickSettings", "controlCenter", "activities", "orbit", "home"]) {
    assert.equal(map.SHORTCUT_ACTIONS.find((action) => action.id === id).inGames, false, id);
  }
});

test("3.0.0 defaults: his approved map, one per place", () => {
  const defaults = map.defaultShortcuts();
  assert.deepEqual(defaults, {
    "home+menu": { action: "pip", inGames: true },
    "home+x": { action: "lastGame", inGames: true },
    "home+a": { action: "screenshot", inGames: true },
    "home+a@hold": { action: "record", inGames: true },
    "home+b@confirm": { action: "mute", inGames: true },
    "home+lb": { action: "previousTrack", inGames: true },
    "home+rb": { action: "nextTrack", inGames: true },
    "home+y": { action: "playPause", inGames: true },
    "home+b": { action: "micMute", inGames: true },
  });
  // Jarvis is Select's (hold it), not a shortcut; Sleep stays in the Control Center.
  assert.ok(!Object.values(defaults).some((entry) => entry.action === "jarvis" || entry.action === "sleep"));
  const slots = Object.keys(defaults).map(map.comboSlot);
  assert.equal(new Set(slots).size, slots.length);
});

test("the clash check: nothing in Core answers the same press twice, and Steam's chords would", () => {
  assert.deepEqual(map.shortcutClashes(map.defaultShortcuts()), []);
  const steam = map.shortcutClashes(map.defaultShortcuts(), true);
  for (const combo of ["home+y", "home+lb", "home+rb", "home+b@confirm"]) assert.ok(steam.some((line) => line.startsWith(`${combo}:`)), combo);
  // Two shortcuts on one place, a shortcut on the volume, and a single button a screen answers are each caught.
  assert.ok(map.shortcutClashes({ ...map.defaultShortcuts(), "home+a@confirm": { action: "sleep" } }).some((line) => line.includes("home+a")));
  assert.ok(map.shortcutClashes({ "home+lt": { action: "sleep" } }).some((line) => line.startsWith("home+lt")));
  assert.ok(map.shortcutClashes({ x: { action: "sleep" } }).length > 0);
  assert.deepEqual(map.shortcutClashes({ r4: { action: "sleep" } }), []);
  // Every press Core answers is listed: Home's own, the volume, Jarvis, the sticks.
  const presses = map.allPresses(map.defaultShortcuts()).map((press) => press.combo);
  for (const combo of ["home", "home@double", "home@hold", "home+lt", "home+view", "home+rightstick-up", "home+leftstick-left", "home+menu",
    "home+l3", "home+menu@hold"]) {
    assert.ok(presses.includes(combo), combo);
  }
});

test("the sticks: Home + right stick for emulators, Home + left stick for PC games, the ingame worker's ids", () => {
  assert.equal(map.STICK_SHORTCUTS.length, 8);
  assert.equal(map.stickShortcut("right", "up").id, "emu.save");
  assert.equal(map.stickShortcut("right", "down").id, "emu.load");
  assert.equal(map.stickShortcut("left", "left").id, "pc.fps");
  assert.equal(map.stickFor(true), "right");
  assert.equal(map.stickFor(false), "left");
});

test("the Shortcuts page writes a held shortcut as Hold Home + B, beside the tap's Home + B", () => {
  assert.equal(map.comboWords("home+b"), "Home + B");
  assert.equal(map.comboWords("home+b@confirm"), "Hold Home + B");
  assert.equal(map.comboWords("home+menu"), "Home + Start");
  assert.equal(map.comboWords("view+b"), "Select + B");
  assert.equal(map.comboLogWords("home+b"), "Home+B tap");
  assert.equal(map.comboLogWords("home+b@confirm"), "Home+B hold");
  assert.equal(map.comboSlot("home+b@hold"), map.comboSlot("home+b@confirm"));
  assert.notEqual(map.comboSlot("home+b"), map.comboSlot("home+b@confirm"));
});

/** His 2.5.0 table as Core saved it. */
const table250 = () => ({
  "view+menu": { action: "pip", inGames: true }, "view+y": { action: "jarvis", inGames: false }, "view+x": { action: "lastGame", inGames: false },
  "view+a": { action: "screenshot", inGames: false }, "view+a@hold": { action: "record", inGames: false }, "view+b": { action: "micMute", inGames: true },
  "view+b@confirm": { action: "mute", inGames: false }, "view+rb": { action: "playPause", inGames: false },
  "view+lt": { action: "previousTrack", inGames: false }, "view+rt": { action: "nextTrack", inGames: false },
  "view+down@confirm": { action: "sleep", inGames: false },
});

test("3.0.0 round: his View table moves to Home once; a back button alone he set stays his", () => {
  const { table, notes } = map.homeTable(table250());
  assert.deepEqual(table, map.defaultShortcuts());
  assert.ok(notes.some((note) => note.includes("view+y")), notes.join("; "));
  const withBack = map.homeTable({ ...table250(), r4: { action: "sleep", inGames: false } }).table;
  assert.deepEqual(withBack.r4, { action: "sleep", inGames: false });
  // A Home shortcut of his own (a test build) wins over the default on that place.
  const his = map.homeTable({ "home+y": { action: "settings", inGames: false } }).table;
  assert.deepEqual(his["home+y"], { action: "settings", inGames: false });
  assert.equal(Object.values(his).filter((entry) => entry.action === "playPause").length, 0);
  assert.deepEqual(map.shortcutClashes(map.homeTable(table250()).table), []);
});

test("music shortcuts are off while one of the five emulators is in front", () => {
  for (const exe of ["C:\\RetroArch\\retroarch.exe", "duckstation-qt-x64-ReleaseLTCG.exe", "pcsx2-qt.exe", "PPSSPPWindows64.exe", "D:/Dolphin/Dolphin.exe"]) {
    assert.ok(map.emulatorOf(exe), exe);
    for (const id of ["previousTrack", "nextTrack", "playPause"]) assert.equal(map.musicShortcutOff(id, exe), map.emulatorOf(exe), `${id} ${exe}`);
    assert.equal(map.musicShortcutOff("micMute", exe), undefined);
    assert.equal(map.musicShortcutOff("screenshot", exe), undefined);
  }
  assert.equal(map.emulatorOf("retroarch.exe"), "RetroArch");
  assert.equal(map.musicShortcutOff("nextTrack", "eldenring.exe"), undefined);
  assert.equal(map.musicShortcutOff("nextTrack", null), undefined);
  // Rust keeps the same five (shortcuts.rs EMULATORS).
  assert.deepEqual(map.EMULATOR_PROGRAMS.map(([start]) => start), ["retroarch", "duckstation", "pcsx2", "ppsspp", "dolphin"]);
});

test("Create alone is capture; Create with another button is a combination and takes no picture", () => {
  assert.equal(map.createJoined(true, []), undefined);
  assert.equal(map.createJoined(true, ["rb"]), "rb");
  assert.equal(map.createJoined(true, ["mic", "home"]), undefined);
  assert.equal(map.createJoined(false, ["rb"]), undefined);
});

test("holding Select talks to Jarvis on every pad, on Core's screens and over games, after 0.6 s", () => {
  assert.equal(map.SELECT_TALK_MS, map.HOLD_MS);
  for (const kind of ["dualsense", "xbox", "n64", "gamecube", "wiimote"]) {
    assert.ok(map.selectTalks(kind, "core"), kind);
    assert.ok(map.selectTalks(kind, "game"), kind);
  }
});

test("the repeat guard lets the same shortcut run once per quarter second", () => {
  const guard = map.createRepeatGuard();
  assert.equal(map.SHORTCUT_REPEAT_MS, 250);
  assert.ok(guard("nextTrack", 0));
  assert.ok(!guard("nextTrack", 120));
  assert.ok(!guard("nextTrack", 249));
  assert.ok(guard("previousTrack", 130));
  assert.ok(guard("nextTrack", 300));
});

test("L3 and R3 are kept only by three exceptions, typing first; full-screen video no longer keeps them (3.0.0 Q1)", () => {
  assert.deepEqual(map.SHELL_BUTTON_KEEPERS.map((keeper) => keeper.scope).sort(), ["boot", "tester", "textEntry"]);
  assert.equal(map.shellButtonKeeper({}), undefined);
  assert.equal(map.shellButtonKeeper({ tester: true, textEntry: true }), "textEntry");
  assert.equal(map.shellButtonKeeper({ boot: true }), "boot");
  assert.equal(map.KEEPER_WORDS.textEntry, "typing");
});

test("hints come from the map", () => {
  assert.deepEqual(map.hint("options"), ["x", "Options"]);
  assert.deepEqual(map.hint("jarvis"), ["view", "Hold: Jarvis"]);
  assert.deepEqual(map.hint("tabs"), [["lb", "rb"], "Tabs"]);
  assert.deepEqual(map.hint("back", "Close"), ["b", "Close"]);
  assert.equal(map.hint("clear")[0], "r3");
  assert.ok(map.usualHint("x", "Options"));
  assert.ok(!map.usualHint("x", "Share"));
});

test("the shortcut list's presses clash with nothing in his map (3.1.0, A4)", () => {
  // The defaults, his 2.5.0 table moved to Home, and the list's two presses: each press runs exactly one thing.
  assert.deepEqual(map.shortcutClashes(map.defaultShortcuts()), []);
  const owners = map.allPresses(map.defaultShortcuts()).filter((press) => !press.who.startsWith("screen:"));
  for (const combo of [map.SHORTCUT_LIST_TAP, map.SHORTCUT_LIST_HELD]) {
    const slot = map.comboSlot(combo);
    const here = owners.filter((press) => map.comboSlot(press.combo) === slot);
    assert.deepEqual(here.map((press) => press.who), ["fixed:shortcutList"], combo);
  }
  // A table that put something on either press is caught.
  assert.ok(map.shortcutClashes({ "home+l3": { action: "sleep" } }).some((line) => line.startsWith("home+l3")));
  assert.ok(map.shortcutClashes({ "home+menu@confirm": { action: "sleep" } }).some((line) => line.startsWith("home+menu@confirm")));
  // L3 is no Core button any more; Steam's own Home chords don't use it either.
  assert.ok(!map.CORE_KIND_BUTTONS.includes("l3"));
  assert.ok(!map.STEAM_GUIDE_CHORDS.some((chord) => map.comboSlot(chord.combo) === map.comboSlot(map.SHORTCUT_LIST_TAP)));
});
