// Core 3.0.0: the controls slice's checks that run without a screen. M5's run-through: its plan and judging (the run itself is
// Settings › System › Controller run-through on his PC, logged as [core:runthrough]), and a scan of every screen for the
// pieces the run would trip on. Also the Home slice's wiring that only reads source: Home + X's game, Q1's two events, Orbit
// reversing while it closes, the press cue on holds, B3's search claim and B5's volume pill above the Control Center.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { changed, judgeBack, judgePress, RUN_PRESSES, runThroughPlan } from "./runThroughPlan.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) && !name.endsWith(".d.ts")) out.push(relative(root, path).split(sep).join("/"));
  }
  return out;
}
const files = walk(join(root, "src"));

const probe = (over = {}) => ({ view: "library", overlay: null, opened: 0, focus: "ok", key: "button:a", errors: 0, ...over });

test("the run-through presses the review's buttons on every page, never A, and skips the pages that load other sites", () => {
  const presses = RUN_PRESSES.map((step) => step.press);
  for (const button of ["left", "right", "up", "down", "x", "y", "lb", "rb", "menu"]) assert.ok(presses.includes(button), button);
  assert.ok(!presses.includes("a"), "A can start a game, an app or a purchase");
  assert.ok(!presses.includes("b"), "B is only sent to close what a press opened");
  assert.deepEqual(runThroughPlan(["home", "library", "settings", "steam", "xboxstore", "music", "custom:rpg"]), ["home", "library", "music", "custom:rpg"]);
});

test("the run-through fails a press that loses focus, lands on nothing, throws, or does nothing", () => {
  const move = { press: "down" };
  assert.equal(judgePress(move, true, probe(), probe({ key: "button:b" })), undefined);
  assert.equal(judgePress(move, true, probe(), probe({ focus: "lost" })), "focus was lost");
  assert.equal(judgePress(move, true, probe(), probe({ focus: "nothing" })), "focus landed on nothing");
  assert.equal(judgePress(move, false, probe(), probe()), "the button does nothing here");
  assert.equal(judgePress(move, true, probe(), probe({ errors: 1 })), "the page threw an error");
  // An edge (taken, nothing moved) is fine; L1/R1 must stay on the page.
  assert.equal(judgePress(move, true, probe(), probe()), undefined);
  assert.equal(judgePress({ press: "rb", pair: true }, true, probe(), probe({ view: "music" })), "L1/R1 left the page");
  assert.ok(changed(probe(), probe({ opened: 1 })));
  assert.ok(!changed(probe(), probe()));
});

test("after a sheet, B must close it and stay on the page with focus", () => {
  assert.equal(judgeBack(probe(), probe()), undefined);
  assert.equal(judgeBack(probe(), probe({ view: "home" })), "B left the page instead of closing what opened");
  assert.equal(judgeBack(probe(), probe({ opened: 1 })), "B didn't close what opened");
  assert.equal(judgeBack(probe(), probe({ overlay: "search" })), "B didn't close what opened");
  assert.equal(judgeBack(probe(), probe({ focus: "lost" })), "focus after B: lost");
});

test("every Options sheet closes (B and X answer it): none is drawn without onClose", () => {
  for (const path of files.filter((file) => file.endsWith(".tsx"))) {
    const text = read(path);
    let at = 0;
    while ((at = text.indexOf("<OptionsSheet", at)) >= 0) {
      const end = text.indexOf("/>", at);
      assert.ok(/onClose=/.test(text.slice(at, end)), `${path}: an OptionsSheet without onClose`);
      at = end;
    }
  }
});

test("the run-through is a Settings › System row and logs [core:runthrough]", () => {
  assert.match(read("src/eternal/settingsRows.ts"), /if \(category === "system"\) \{[\s\S]*runThroughRows\(\)/);
  assert.match(read("src/eternal/controls/runThrough.ts"), /\[core:runthrough\]/);
  assert.doesNotMatch(read("src/eternal/controls/runThrough.ts"), /press\("a"\)|dispatch\("a"/);
});

test("Home + X resumes the newest suspended game that isn't the one really playing (gamesRunning, not Aster's running list)", () => {
  const text = read("src/eternal/controls/shortcuts.ts");
  const body = text.slice(text.indexOf("async function switchToLastGame"), text.indexOf("// ---- Select's chords"));
  assert.match(body, /gamesRunning\(useStore\.getState\(\)\)/);
  assert.match(body, /suspendedAt/);
  assert.doesNotMatch(body, /\.running\[|state\.running\b(?!\))/);
});

test("Q1: full-screen video keeps no shell button, and Core fires the two events the Player widget listens for", () => {
  const over = read("src/eternal/controls/overVideo.ts");
  assert.match(over, /"core:open-over-video"/);
  assert.match(over, /"core:close-over-video"/);
  assert.match(read("src/eternal/controls/home.ts"), /openOverVideo\(/);
  assert.match(read("src/eternal/controls/shellButtons.ts"), /openOverVideo\(/);
  assert.doesNotMatch(read("src/eternal/controls/shellButtons.ts"), /fullScreenVideo:\s*\(\)\s*=>\s*true|keeper.*fullScreenVideo/);
});

test("input timing: Orbit reverses on L3 while it closes; holds show movement on press", () => {
  const app = read("src/App.tsx");
  const open = app.slice(app.indexOf("const openNavigation"), app.indexOf("const openNavigation") + 900);
  assert.match(open, /navigationClosing/);
  assert.match(open, /setNavigationClosing\(false\)/);
  assert.match(read("src/eternal/controls/hold.ts"), /pressCue\(action/);
  const css = read("src/eternal/controls/press-cue.css");
  assert.match(css, /data-core-press/);
  assert.match(css, /prefers-reduced-motion/);
  assert.doesNotMatch(css, /\b(width|height|top|left|margin)\s*:/, "the cue moves with transform and opacity only");
});

test("B3: a page with its own search gets Y first; B5: the volume pill draws above the Control Center", () => {
  assert.match(read("src/eternal/controls/state.ts"), /export function claimSearch/);
  assert.match(read("src/eternal/controls/CoreControls.tsx"), /claimedSearch\(\)/);
  // The join: Forge claims Y on every tab while it has the controller.
  assert.match(read("src/eternal/forge/ForgePage.tsx"), /claimSearch\(/);
  assert.match(read("src/eternal/controls/press-cue.css"), /\.cc-fullscreen \.core-volume-window[^{]*\{[^}]*z-index:\s*90/);
});

test("Home + right stick knows the emulators Core didn't start (the front window's exe)", () => {
  const source = read("src/eternal/controls/shortcuts.ts");
  const list = source.match(/\/\^\(([a-z0-9|]+)\)\/i\.test\(frontExe/)?.[1].split("|") ?? [];
  for (const name of ["retroarch", "dolphin", "mame", "bsnes", "redream", "citra", "lime3ds", "mednafen"]) assert.ok(list.includes(name), name);
});

test("Q1 (join): going Home or to another page over a video counts as a Core screen up, so the video doesn't grow back", async () => {
  const over = read("src/eternal/controls/overVideo.ts");
  assert.match(over, /export function coreScreensUp\([^)]*away\?: boolean; page\?: boolean/);
  assert.match(over, /movedAway\(leftAt, here\)/);
  assert.match(read("src/eternal/controls/shellButtons.ts"), /openOverVideo\(line, \{ page: held \}\)/);
});
