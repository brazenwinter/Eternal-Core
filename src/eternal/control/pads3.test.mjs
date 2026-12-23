// Core 3.0.0 (Mark III plan, "3.0.0: every controller, everywhere"): his pictures (which one, where each light sits, turning
// to the back or top), Check a controller (rows, ticks, half and full pulls), the notes under a pad, the DualSense's back
// kit and the once-only "Which controller is this?". Pretend readings only: what his real controllers send is for his PC.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { offPicture, placesOf, setFor, spotsFor, viewFor } from "./photos/photoModel.ts";
import { currentRow, likelyReason, progressWords, rowState, rowsFor, ticksFrom, checkKey } from "./check/checkModel.ts";
import { padNotes, pro3Mode } from "./padNotes.ts";
import { backButtons, litBackButtons } from "./backButtons.ts";
import { learnedKey, needsAsking, setLearnedPads, identify, worthRemembering } from "../pads/identify.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("each of his controllers gets its own pictures; the red Wii Remote keeps the drawing", () => {
  assert.deepEqual(setFor("xbox"), { front: "xb", back: "xbb", top: "xbt" });
  assert.deepEqual(setFor("dualsense"), { front: "ds", back: "dsb" });
  assert.equal(setFor("wiimote"), null);
  assert.deepEqual(setFor("wiimote", "lego"), { front: "legof", back: "legob" });
  assert.equal(setFor("generic"), null);
});

test("choosing a back or top button turns to the picture that shows it", () => {
  assert.equal(viewFor("xbox", "a", ["front", "back", "top"]), "front");
  assert.equal(viewFor("xbox", "lb", ["front", "back", "top"]), "front", "the Xbox bumpers show on the front too");
  assert.equal(viewFor("pro3", "lb", ["front", "back", "top"]), "top");
  assert.equal(viewFor("pro3", "l5", ["front", "back", "top"]), "back");
  assert.equal(viewFor("dualsense", "pl", ["front", "back"]), "back");
  assert.equal(viewFor("pro3", "lb", ["front"]), "front", "no top picture: stays on the front");
  assert.ok(placesOf("gamecube", "rt").length, "the GameCube's R has a place");
});

test("a light sits where it was measured, in % of the picture", () => {
  const picture = { name: "xb", path: "", w: 1000, h: 500, parts: { "btn-a": [800, 250] } };
  const [spot] = spotsFor("xbox", picture, "front", ["a"]);
  assert.equal(spot.id, "a");
  assert.equal(spot.x, 80);
  assert.equal(spot.y, 50);
  assert.ok(spot.w > 0 && spot.h > 0);
  assert.deepEqual(spotsFor("xbox", picture, "front", ["b"]), [], "a part with no spot draws no light");
});

test("controls on no picture show as chips", () => {
  assert.deepEqual(offPicture("dualsense", ["a", "lb"], ["front", "back"]), ["lb"]);
});

test("Check a controller asks only for what a controller has", () => {
  const xbox = rowsFor({ kind: "xbox", names: [["a", "A"], ["lt", "LT"], ["rt", "RT"], ["ls", "LS"]], analog: true, rumble: true, sticks: ["ls", "rs"], connection: "USB", vendor: 0x045e, motion: false });
  assert.deepEqual(xbox.map((row) => row.id), ["buttons", "sticks", "triggers", "rumble", "battery", "game"]);
  assert.deepEqual(xbox[0].wants, ["a"], "analog triggers and sticks are rows of their own");
  const steam = rowsFor({ kind: "steam2026", names: [["a", "A"]], analog: true, rumble: true, sticks: ["ls", "rs"], connection: null, vendor: 0x28de, motion: false });
  assert.ok(steam.some((row) => row.id === "trackpads") && steam.some((row) => row.id === "grips") && steam.some((row) => row.id === "gyro"));
  const wii = rowsFor({ kind: "wiimote", names: [["a", "A"]], analog: false, rumble: true, sticks: [], connection: null, vendor: 0x057e, motion: false });
  assert.ok(wii.some((row) => row.id === "nunchuk"));
  assert.ok(!wii.some((row) => row.id === "game"));
});

test("a GameCube trigger ticks half and full apart", () => {
  const half = ticksFrom({ buttons: 0, axes: [0, 0, 0, 0, 16000, 0] }, {});
  assert.ok(half.has("lt:half") && !half.has("lt:full"));
  const full = ticksFrom({ buttons: 0, axes: [0, 0, 0, 0, 32767, 0] }, {});
  assert.ok(full.has("lt:full") && !full.has("lt:half"));
});

test("sticks tick each way past 85%, buttons by their bit", () => {
  const ticks = ticksFrom({ buttons: 2 ** 26 + 1, axes: [-32767, 0, 0, 32767] }, { a: 0, misc2: 26 });
  assert.ok(ticks.has("a") && ticks.has("misc2") && ticks.has("ls:left") && ticks.has("rs:down"));
  assert.ok(!ticks.has("ls:up"));
});

test("rows move on as they're done, skipped or left for later", () => {
  const rows = [{ id: "buttons", label: "Buttons", wants: ["a", "b"] }, { id: "rumble", label: "Rumble", wants: ["rumble"] }];
  const none = new Set();
  assert.equal(currentRow(rows, new Set(["a"]), none, none).id, "buttons");
  assert.equal(progressWords(rows[0], new Set(["a"])), "1 of 2");
  assert.equal(currentRow(rows, new Set(["a", "b"]), none, none).id, "rumble");
  assert.equal(rowState(rows[1], none, new Set(["rumble"]), none), "skipped");
  assert.equal(currentRow(rows, new Set(["a", "b"]), new Set(["rumble"]), none), null);
});

test("a part that never answers says why it likely didn't", () => {
  assert.match(likelyReason({ kind: "pro3", connection: "USB", vendor: 0x045e }, "l4"), /switch on its back to D/);
  assert.match(likelyReason({ kind: "xbox", connection: "Bluetooth", vendor: 0x045e }, "capture"), /Bluetooth/);
  assert.match(likelyReason({ kind: "arcade", connection: "USB", vendor: 0x045e }, "home"), /lock dial/);
  assert.equal(likelyReason({ kind: "xbox", connection: "USB", vendor: 0x045e }, "a"), "");
});

test("wired and wireless are checked apart", () => {
  assert.notEqual(checkKey("xbox", 0x045e, 0x0b12, "USB"), checkKey("xbox", 0x045e, 0x0b12, "Bluetooth"));
});

test("the notes under a pad: the Pro 3's switch, the GameCube's pull, the Arcade's lock", () => {
  assert.equal(pro3Mode(0x2dc8), "D");
  assert.equal(pro3Mode(0x045e), "X");
  assert.equal(padNotes("pro3", 0x045e, "USB")[0].tone, "warn");
  assert.match(padNotes("gamecube", 0x2dc8, null)[0].text, /full pull stays a full pull/);
  assert.equal(padNotes("arcade", 0x045e, null, { lockLikely: true })[1].tone, "warn");
  assert.match(padNotes("wiimote", 0x057e, null, { nunchuk: true })[1].text, /C turns pages like L1 and Z like R1/);
  for (const kind of ["pro3", "xbox", "gamecube", "n64", "arcade", "dualsense", "steam2026", "wiimote"])
    for (const note of padNotes(kind, 0, "Bluetooth", { nunchuk: true })) assert.ok(!note.text.includes("—"), `${kind}: no em dashes in UI text`);
});

test("the DualSense back kit: large paddles copy A and B, K3 and K4 unset, and they light with what they copy", () => {
  const kit = backButtons({});
  assert.deepEqual(kit.map((button) => [button.id, button.copies]), [["pl", "a"], ["pr", "b"], ["k3", ""], ["k4", ""]]);
  assert.deepEqual([...litBackButtons(["a"], {})], ["pl"]);
  assert.deepEqual([...litBackButtons(["x"], { "dualsense.k3": "x" })], ["k3"]);
  assert.equal(backButtons({ "dualsense.pl": "nonsense" })[0].copies, "a", "an unknown saved word falls back");
});

test("Which controller is this? asked once, then known (Rust's pads.rs uses the same key)", () => {
  setLearnedPads({});
  assert.equal(needsAsking(0x045e, 0x028e, "Controller (XBOX 360 For Windows)"), true);
  const key = learnedKey(0x045e, 0x028e, "Controller (XBOX 360 For Windows)");
  assert.equal(key, "045e:028e|controller (xbox 360 for windows)");
  setLearnedPads({ [key]: "pro3" });
  assert.equal(needsAsking(0x045e, 0x028e, "Controller (XBOX 360 For Windows)"), false);
  assert.equal(identify(0x045e, 0x028e, "Controller (XBOX 360 For Windows)").kind, "pro3");
  setLearnedPads({ [key]: "not-a-kind" });
  assert.equal(needsAsking(0x045e, 0x028e, "Controller (XBOX 360 For Windows)"), true, "an unknown answer is ignored");
  assert.equal(needsAsking(0x045e, 0x0b12, "Xbox Wireless Controller"), false, "a real Xbox pad is never asked about");
  setLearnedPads({});
  const keep = worthRemembering(0x2dc8, 0x6012, "8BitDo Pro 3");
  if (keep) assert.equal(keep[0], "2dc8:6012");
  const rust = readFileSync(new URL("../../../src-tauri/src/eternal/pads.rs", import.meta.url), "utf8");
  assert.match(rust, /fn learned_key/);
  assert.match(rust, /0x045e, 0x028e/);
});

test("Steam's dots button and the GameCube's full pull (B8) stay fixed in Rust", () => {
  const model = readFileSync(new URL("../../../src-tauri/src/eternal/control/model.rs", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(model, /fn a_full_gamecube_pull_never_presses_z/);
  assert.match(model, /fn the_steam_controllers_dots_button_is_its_own/);
  assert.match(read("./controls.ts"), /misc2: 26/);
});

test("the pictures never ship: no picture file or pack in the repo's source", () => {
  const model = read("./photos/photoModel.ts");
  assert.ok(!/\.png"/.test(model));
  assert.ok(!/data:image/.test(read("./photos/PhotoArt.tsx")));
});

test("Check a controller ticks the gyro, trackpads and grips from Core Control's motion reading (the join)", async () => {
  const { motionTicks } = await import("./check/checkModel.ts");
  const finger = (down) => ({ down, x: 0.5, y: 0.5, pressure: down ? 0.4 : 0 });
  const still = { gyro: [0, 0, 0], accel: null, pads: 2, touch: [finger(false), finger(false)], grip: null };
  assert.equal(motionTicks("steam2026", still, 0).size, 0);
  const steam = motionTicks("steam2026", { ...still, gyro: [0.2, 1.4, 0], touch: [finger(true), finger(true)] }, 2 ** 24 + 2 ** 25);
  for (const id of ["gyro", "trackpad-l", "trackpad-r", "grip-l", "grip-r"]) assert.ok(steam.has(id), id);
  const ds = motionTicks("dualsense", { ...still, pads: 1, touch: [finger(true), finger(false)] }, 0);
  assert.ok(ds.has("touchpad-touch"));
  assert.ok(!ds.has("trackpad-l"));
  // No reading at all: only the Steam Controller's grips (buttons) can tick.
  assert.deepEqual([...motionTicks("steam2026", undefined, 2 ** 24)], ["grip-l"]);
});
