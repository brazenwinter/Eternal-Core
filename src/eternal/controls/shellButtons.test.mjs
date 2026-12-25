// Core 2.5.0: L3 (Orbit) and R3 (Activities) from every screen. His rule, 22 Dec: "Orbit and activities should be openable
// from ALL pages" (tour24/review-signed.md, "The rule: Orbit and Activities from every page"). Runs the real dispatch() from
// input.ts in a VM, as chords.test.mjs runs its polling loop: a screen that swallows every button sits at each level, and
// L3 and R3 must still reach the shell hook (./shellButtons.ts) first. A source scan fails if a screen outside his
// exceptions starts handling L3 or R3 itself.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join, relative, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { SHELL_BUTTON_KEEPERS, shellButtonKeeper } from "./map.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
const input = read("src/input.ts");
const between = (from, to) => {
  const start = input.indexOf(from);
  const end = input.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `input.ts: "${from}" … "${to}"`);
  return input.slice(start, end);
};
const source = between("export function topPriority(", "function focusedEditableField(")
  + between("export function dispatch(", "/** The screen that owns the pad now"); // dispatch() and orderedEntries
const script = stripTypeScriptTypes(source.replace(/^export /gm, ""));
const Layer = Function(`return (${/export const Layer = (\{[^}]*\})/.exec(input)[1]})`)();

function shell() {
  let time = 0;
  const window = { document: { activeElement: null } };
  const entries = [], heard = [], screens = [];
  let seq = 0;
  const context = {
    entries, performance: { now: () => time }, textEntryActive: () => false, focusedEditableField: () => false,
    markActivity() {}, wake: () => false, textEntryBlocksHome: () => false, prepareControlFeedback: () => undefined,
    window, inputWindow: window, soundRevision: () => 0, sound: new Proxy({}, { get: () => () => {} }),
    sendHaptic() {}, coreNavigated() {}, SOUND_FOR: {}, HAPTIC_CUES: {}, coreNintendoSwap: false, padOwnership: {},
    lastPadHome: null, SAME_HOME_PRESS: 650, coreHomePress: undefined, onHome() {}, dispatching: undefined, routed: null,
  };
  const api = runInNewContext(script + "\n({ dispatch, topPriority, setCoreShellButtons, coreLiftNext, coreLiftCancel, liftOnRegister, liftOnUnregister, orderedEntries })", context);
  const add = (name, priority, handler = () => "silent", passThrough = false) => {
    const entry = { seq: ++seq, priority, passThrough, ref: { current: (action) => { screens.push([name, action]); return handler(action); } },
      repeatPad: { current: undefined }, verticalStick: { current: undefined } };
    api.liftOnRegister(entry);
    entries.push(entry);
    return () => { entries.splice(entries.indexOf(entry), 1); api.liftOnUnregister(entry); };
  };
  return { api, add, heard, screens, at: (t) => { time = t; },
    install(keep = () => false) { api.setCoreShellButtons((action, repeat) => { if (keep()) return false; heard.push([action, repeat]); return true; }); } };
}

/** The screens causes-shell.md found taking L3 and R3 in 2.4.0, at the ranks they take input at. */
const SCREENS = [
  { name: "the Control Center (Core's window)", file: "src/components/ControlCenterWidgets.tsx", priority: Layer.update + 10 },
  { name: "a Control Center widget's sheet", file: "src/eternal/controlCenter/bluetooth.tsx", priority: Layer.update + 12 },
  { name: "the Control Center over a game (its popup reads the pad through the same input.ts)", file: "src/controlCenterWindow.ts", priority: Layer.update + 14 },
  { name: "Music's full-screen visualiser", file: "src/components/NowPlayingStage.tsx", priority: Layer.update + 20 },
  { name: "the visualiser's options sheet", file: "src/eternal/music/StageOptions.tsx", priority: Layer.update + 25 },
  { name: "picture in picture's 85% view", file: "src/eternal/media/PipBigInput.tsx", priority: Layer.update + 40 },
  { name: "the Artwork account sign-in panel", file: "src/components/ArtworkAccountPanel.tsx", priority: Layer.update + 1 },
  { name: "the Amazon sign-in panel", file: "src/components/AmazonLoginPanel.tsx", priority: Layer.update + 1 },
  { name: "the Restore sheet", file: "src/eternal/system/RestoreSheet.tsx", priority: Layer.update + 3 },
  { name: "the power confirm", file: "src/eternal/resume/powerGuard.tsx", priority: Layer.update + 2 },
  { name: "the gaming splash", file: "src/components/GamingSplash.tsx", priority: Layer.update + 4 },
  { name: "the gaming splash's switch", file: "src/components/GamingSplash.tsx", priority: Layer.update + 6 },
  { name: "the first-visit guide", file: "src/components/FirstVisitGuide.tsx", priority: Layer.update - .5 },
  { name: "the keyboard's first-visit guide", file: "src/components/Keyboard.tsx", priority: Layer.update + 1000 },
  { name: "a Discord call", file: "src/components/DiscordIncomingCall.tsx", priority: Layer.update + 14 },
  { name: "the Activities drop", file: "src/eternal/shell/CoreActivities.tsx", priority: Layer.modal + 3 },
  { name: "Orbit", file: "src/components/SectionNavigation.tsx", priority: Layer.update - 3 },
];

test("the screens that swallowed L3 and R3 in 2.4.0 are still where the list says", () => {
  for (const screen of SCREENS) assert.ok(existsSync(join(root, screen.file)), `${screen.name}: ${screen.file} moved; update this list`);
});

test("L3 and R3 reach the shell before every screen, at every level", () => {
  const levels = [...new Set([...Object.values(Layer), ...SCREENS.map((screen) => screen.priority),
    ...Array.from({ length: 211 }, (_, n) => n * 5)])];
  for (const priority of levels) {
    const s = shell();
    s.install();
    s.add("a screen", priority);
    for (const action of ["l3", "r3"]) s.api.dispatch(action, false, "nativePad", "press");
    assert.deepEqual(s.heard, [["l3", false], ["r3", false]], `layer ${priority}`);
    assert.deepEqual(s.screens, [], `layer ${priority} heard L3 or R3`);
  }
  // All of them at once, as when a dialog sits over the Control Center over the music stage.
  const s = shell();
  s.install();
  for (const screen of SCREENS) s.add(screen.name, screen.priority);
  s.api.dispatch("l3", false, "nativePad", "press");
  s.api.dispatch("r3", false, "interface"); // a key (A on the keyboard is R3) or a stand-in
  s.api.dispatch("l3", true, "nativePad"); // a held stick's repeat
  assert.deepEqual(s.heard, [["l3", false], ["r3", false], ["l3", true]]);
  assert.deepEqual(s.screens, []);
  // Other buttons still go to the screen in front.
  s.api.dispatch("a", false, "nativePad", "press");
  assert.equal(s.screens.length, 1);
});

test("his exceptions keep L3 and R3: the screen in front gets them", () => {
  for (const scope of SHELL_BUTTON_KEEPERS.map((keeper) => keeper.scope)) {
    const s = shell();
    s.install(() => !!shellButtonKeeper({ [scope]: true }));
    s.add(scope, Layer.update + 1000, () => undefined);
    s.api.dispatch("l3", false, "nativePad", "press");
    s.api.dispatch("r3", false, "nativePad", "press");
    assert.deepEqual(s.heard, [], scope);
    assert.deepEqual(s.screens.map(([, action]) => action), ["l3", "r3"], scope);
  }
  // With no hook installed (before CoreControls mounts, Aster's own screens), input.ts routes them as Aster always did.
  const s = shell();
  s.add("a screen", Layer.page, () => undefined);
  s.api.dispatch("l3", false, "nativePad", "press");
  assert.deepEqual(s.screens, [["a screen", "l3"]]);
});

test("Orbit opened over a dialog is lifted above it, with what it opens, until it closes", () => {
  const s = shell();
  s.install();
  s.add("the Restore sheet", Layer.update + 3);
  s.add("Core's controls (pass-through)", Layer.update - 3, () => false, true);
  assert.equal(s.api.topPriority(), Layer.update + 3);
  const delta = s.api.coreLiftNext(Layer.update - 3);
  assert.equal(delta, 7);
  const closeOrbit = s.add("Orbit", Layer.update - 3, () => undefined);
  const closeSheet = s.add("a sheet Orbit opened", Layer.update - 2, () => undefined);
  const unrelated = s.add("a page under it that came back", Layer.page, () => undefined); // below Orbit: never lifted
  s.api.dispatch("a", false, "nativePad", "press");
  assert.equal(s.screens.at(-1)[0], "a sheet Orbit opened");
  closeSheet();
  s.api.dispatch("b", false, "nativePad", "press");
  assert.equal(s.screens.at(-1)[0], "Orbit");
  closeOrbit();
  unrelated();
  s.api.dispatch("b", false, "nativePad", "press");
  assert.equal(s.screens.at(-1)[0], "the Restore sheet");
  // A new Orbit registering later isn't lifted: the lift ended with the one it was for.
  s.add("Orbit again", Layer.update - 3, () => undefined);
  s.api.dispatch("a", false, "nativePad", "press");
  assert.equal(s.screens.at(-1)[0], "the Restore sheet");
});

test("no lift when nothing ranks above, and a lift nobody took expires or is taken back", () => {
  const s = shell();
  s.add("Home", Layer.view);
  assert.equal(s.api.coreLiftNext(Layer.update - 3), 0);
  s.add("the Restore sheet", Layer.update + 3);
  assert.ok(s.api.coreLiftNext(Layer.modal + 3) > 0);
  s.api.coreLiftCancel();
  s.add("the drop", Layer.modal + 3, () => undefined);
  s.api.dispatch("a", false, "nativePad", "press");
  assert.equal(s.screens.at(-1)[0], "the Restore sheet");
  const t = shell();
  t.add("the Restore sheet", Layer.update + 3);
  t.at(0);
  assert.ok(t.api.coreLiftNext(Layer.modal + 3, 1500) > 0);
  t.at(2000);
  t.add("the drop", Layer.modal + 3, () => undefined);
  t.api.dispatch("a", false, "nativePad", "press");
  assert.equal(t.screens.at(-1)[0], "the Restore sheet");
});

test("dispatch asks the shell before any screen, after Home and the screen's wake", () => {
  const body = between("export function dispatch(", "const orderedEntries =");
  const hook = body.indexOf("coreShellButtons?.(");
  assert.ok(hook > 0, "dispatch() no longer asks the shell hook");
  assert.ok(hook < body.indexOf("for (const e of orderedEntries())"), "the shell hook must come before the screens");
  assert.ok(hook > body.indexOf("if (woken) return;"), "a press that wakes the screen does nothing else");
});

test("Orbit and the drop still take input where shellButtons.ts lifts them", () => {
  const shellButtons = read("src/eternal/controls/shellButtons.ts");
  assert.match(shellButtons, /ORBIT_PRIORITY = Layer\.update - 3;/);
  assert.match(shellButtons, /ACTIVITIES_PRIORITY = Layer\.modal \+ 3;/);
  assert.match(read("src/components/SectionNavigation.tsx"), /const priority = Layer\.update - 3;/);
  assert.match(read("src/eternal/shell/CoreActivities.tsx"), /const priority = Layer\.modal \+ 3;/);
  // The hook answers his exceptions before it takes a press, and logs both ways.
  assert.ok(shellButtons.indexOf("shellKeeperNow()") < shellButtons.indexOf("pressOrHold(action"));
  assert.match(shellButtons, /kept by \$\{KEEPER_WORDS\[keeper\]\}/);
  assert.match(shellButtons, /→ \$\{action === "l3" \? \(held \? "Home" : "Orbit"\)/);
});

// ---- The scan ------------------------------------------------------------------------------------------------------------

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}
/** Files whose input handlers may still name L3 or R3, each with why. Everything else that binds buttons must not. */
const ALLOWED = {
  "src/input.ts": "the pad reader itself",
  "src/eternal/controls/shellButtons.ts": "the shell's hook",
  "src/eternal/controls/map.ts": "the one map",
  "src/components/Keyboard.tsx": "his exception: typing (L3 is Caps Lock)",
  "src/eternal/control/check/CheckPage.tsx": "his exception: Check a controller (3.0.0, was the tester)",
  "src/components/Activities.tsx": "Aster mode's own Activities panel (Core's hook leaves R3 to it there)",
  // Pass-throughs from before 2.5.0 ("return false" for L3/R3): dead now that the hook comes first, harmless.
  "src/components/SectionNavigation.tsx": "old pass-through",
  "src/eternal/ui/OptionsSheet.tsx": "old pass-through (SHELL_PASS)",
  "src/eternal/controls/OptionsSheet.tsx": "old pass-through",
  "src/eternal/shell/CoreActivities.tsx": "old pass-through, and R3 closing the drop (the hook toggles it first)",
  "src/eternal/activities/ActivitiesPage.tsx": "old pass-through",
  "src/eternal/controlCenter/bluetoothPanel.tsx": "old pass-through",
  "src/eternal/control/BindingPicker.tsx": "pass-through (return false), Core Control's picker leaves L3/R3 to the hook",
  "src/eternal/control/RemapList.tsx": "pass-through (return false), Core Control's list leaves L3/R3 to the hook",
  "src/eternal/devices/wiimote.ts": "sends L3 (View on a Wii Remote), which the hook then takes",
  "src/components/Glyph.tsx": "draws the stick glyphs; binds nothing",
  "src/components/Hints.tsx": "the scroll hint's drawing; binds nothing (Aster 1.2)",
  "src/components/SetupExtras.tsx": "his exception: setup (R3 pauses the headphone song, Aster 1.2)",
  "src/components/SteamLicense.tsx": "counts as launching (App.tsx coreBooting): Steam's licence to read scrolls with R3 (Aster 1.2)",
};
const NAMES = /(?:===|!==)\s*"(?:l3|r3)"|case\s+"(?:l3|r3)"\s*:|\.has\(\s*"(?:l3|r3)"\s*\)/;

test("no screen outside his exceptions handles L3 or R3 itself", () => {
  const found = [];
  for (const path of walk(join(root, "src"))) {
    const file = relative(root, path).split(sep).join("/");
    if (ALLOWED[file]) continue;
    const text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
    if (NAMES.test(text)) found.push(file);
  }
  assert.deepEqual(found, [], "a screen binds L3 or R3 itself: Orbit and Activities come first on every screen (shellButtons.ts); " +
    "only his exceptions (map.ts SHELL_BUTTON_KEEPERS) may keep them");
});

test("an R3 that closes the Activities drop is logged as a close (3.0.0 tour)", () => {
  const shellButtons = read("src/eternal/controls/shellButtons.ts");
  assert.match(shellButtons, /dropOpen/);
  assert.match(shellButtons, /R3 → Activities closed/);
  const drop = read("src/eternal/shell/CoreActivities.tsx");
  assert.match(drop, /useCoreShell\.setState\(\{ dropOpen: opened \}\)/, "the drop reports whether it's open");
});
