// Core 3.3.0 (R3): the Screens card's words. Run with: node --test src/eternal/screens/secondRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { inputLabel, lowerChoices, monitorLine, twoScreenRowsShow, pictureModes, pictureName, screensCardShows, tvFailure, tvLine, tvPill, tvPower } from "./secondRules.ts";

const inputs = [{ id: "HDMI_1", label: "HDMI 1" }, { id: "HDMI_3", label: "Switch" }];
const tv = (over = {}) => ({ paired: true, reachable: true, power: "Active", input: "HDMI_1", coreInput: "HDMI_1", inputs, outcome: null, ...over });

test("the TV's line says what it shows, and Core's input by name", () => {
  assert.equal(tvLine(tv()), "On · HDMI 1 · Core");
  assert.equal(tvLine(tv({ input: "HDMI_3" })), "On · Switch");
  assert.equal(tvLine(tv({ power: "Screen Off" })), "Screen off · sound on");
  assert.equal(tvLine(tv({ reachable: false, outcome: "unreachable" })), "Off or asleep");
  assert.equal(tvLine(tv({ paired: false })), "Not paired yet");
  assert.equal(tvLine(tv({ input: null })), "On");
});

test("the pill is green only on Core's input", () => {
  assert.deepEqual(tvPill(tv()), { text: "On · Core's input", good: true });
  assert.equal(tvPill(tv({ input: "HDMI_3" })).good, false);
  assert.equal(tvPill(tv({ power: "Active Standby" })).text, "Off");
  assert.equal(tvPower(tv({ reachable: false, outcome: "certificateChanged" })), "away");
});

test("inputs and picture modes read as the TV's menu does", () => {
  assert.equal(inputLabel("HDMI_2", inputs), "HDMI 2");
  assert.equal(inputLabel(null, inputs), "");
  assert.equal(pictureName("expert1"), "Expert (bright room)");
  assert.equal(pictureName("hdrCinemaBright"), "Hdr Cinema Bright");
  assert.equal(pictureModes("hdrCinemaBright")[0].id, "hdrCinemaBright", "the one in use comes first when it isn't listed");
  assert.equal(pictureModes("game").filter((mode) => mode.id === "game").length, 1);
});

test("the monitor's line, with and without the cable answering", () => {
  const monitor = { present: true, answers: true, asleep: false, input: 0x11, inputs: [] };
  assert.equal(monitorLine(monitor, "Home"), "On · dock: Home");
  assert.equal(monitorLine({ ...monitor, answers: false }, null), "On · buttons only");
  assert.equal(monitorLine({ ...monitor, asleep: true }, "Home"), "Asleep · wakes when needed");
  assert.equal(monitorLine({ ...monitor, present: false }, null), "Not on");
});

test("no TV and no monitor: no card, as today", () => {
  assert.equal(screensCardShows(false, false), false);
  assert.equal(screensCardShows(true, false), true);
  assert.equal(screensCardShows(false, true), true);
});

test("each failure has its one fix, and no em dash", () => {
  for (const word of ["unreachable", "noWake", "notPaired", "certificateChanged", "otherInput", "refused", "failed"]) {
    const { title, line } = tvFailure(word);
    assert.ok(title && line);
    assert.ok(!/—/.test(title + line));
  }
  assert.match(tvFailure("unreachable").line, /button under the middle of the TV/);
});

test("two-screen rows: nothing with one screen and no pick, as today", () => {
  const tvScreen = { id: "tv", name: "LG TV" };
  assert.equal(twoScreenRowsShow(null, ""), false);
  assert.equal(twoScreenRowsShow({ screens: [tvScreen], tv: tvScreen, lower: null, auto: false, ask: false }, ""), false);
  assert.equal(twoScreenRowsShow({ screens: [tvScreen], tv: tvScreen, lower: null, auto: false, ask: false }, "mon"), true);
});

test("the Lower screen choice: found under the TV, his pick, his pick off, or ask", () => {
  const tvScreen = { id: "tv", name: "LG TV" };
  const monitor = { id: "mon", name: "Sceptre" };
  const names = new Map([["tv", "LG TV"], ["mon", "Sceptre"]]);
  const found = lowerChoices({ screens: [tvScreen, monitor], tv: tvScreen, lower: monitor, auto: true, ask: false }, "", names);
  assert.equal(found.selected, "auto");
  assert.equal(found.display, "Sceptre");
  assert.deepEqual(found.options.map((option) => option.id), ["auto", "mon"]);
  assert.equal(found.options[0].label, "Under the TV (Sceptre)");
  const mine = lowerChoices({ screens: [tvScreen, monitor], tv: tvScreen, lower: monitor, auto: false, ask: false }, "mon", names);
  assert.equal(mine.display, "Sceptre");
  const off = lowerChoices({ screens: [tvScreen], tv: tvScreen, lower: null, auto: false, ask: false }, "mon", names);
  assert.equal(off.display, "Off now");
  const ask = lowerChoices({ screens: [tvScreen, monitor, { id: "c", name: "Other" }], tv: tvScreen, lower: null, auto: false, ask: true }, "", names);
  assert.equal(ask.display, "Choose one");
});

test("the controller marker says where it landed and how games hear it", async () => {
  const { markerText, markerDetail, tvNoticeText } = await import("./secondRules.ts");
  const monitor = { player: 2, screen: "monitor", stays: false };
  assert.equal(markerText(monitor), "Controller 2 is here");
  assert.equal(tvNoticeText(monitor), "Controller 2 is on the monitor");
  assert.equal(markerDetail(monitor), "", "Core Control's game: its pad rests, nothing to add");
  assert.equal(markerDetail({ ...monitor, unplugged: true }), "Games see it as unplugged until it's back on the TV");
  assert.equal(markerDetail({ ...monitor, mayHear: true }), "A game reading it directly may still hear it");
  assert.equal(markerText({ player: 1, screen: "tv", stays: true }), "This controller stays on the TV");
  assert.equal(markerDetail({ player: 1, screen: "tv", stays: true, unplugged: true }), "");
  assert.equal(markerText({ player: 0, screen: "tv", stays: false, all: true }), "Every controller is on the TV");
  assert.equal(tvNoticeText({ player: 3, screen: "tv", stays: false }), "Controller 3 is here");
});

// Core 3.5.0 (tour 3, board T34Dock): "If the monitor can't take it, Core says why".
test("a controller that stays on the TV says why", async () => {
  const { markerText, markerDetail } = await import("./secondRules.ts");
  const stays = { player: 1, screen: "tv", stays: true };
  assert.equal(markerText({ ...stays, why: "off" }), "The monitor is off");
  assert.equal(markerDetail({ ...stays, why: "off" }), "Your controller stays on the TV");
  assert.equal(markerText({ ...stays, why: "dockOff" }), "The dock is off");
  assert.match(markerDetail({ ...stays, why: "dockOff" }), /Screens card/);
  assert.equal(markerText({ ...stays, why: "twoScreens" }), "The monitor shows the game's second screen");
  assert.equal(markerDetail({ ...stays, why: "kind" }), "Guitars and Wii Remotes play on the TV");
});

test("the players on the monitor follow each move", async () => {
  const { playersAfter } = await import("./dock/dockPage.ts");
  assert.deepEqual(playersAfter([], { player: 1, screen: "monitor", stays: false }), [1]);
  assert.deepEqual(playersAfter([1], { player: 1, screen: "monitor", stays: true }), []);
  assert.deepEqual(playersAfter([1, 2], { player: 1, screen: "tv", stays: false }), [2]);
  assert.deepEqual(playersAfter([1, 2], { player: 0, screen: "tv", stays: false, all: true }), []);
});
