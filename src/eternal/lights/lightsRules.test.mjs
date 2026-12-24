// Run with: node --test src/eternal/lights/lightsRules.test.mjs
// Core 3.2.0 (board M32Lights): lights that follow the game. The pure rules, and guards on the code that reaches Home Assistant:
// lights and scenes only, never a lock, the garage or the alarm (his rule), and the room changing over a full second.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { choiceFor, choiceFound, choiceName, clockDark, lightsPrefs, LEVELS, momentOf, nextLevel, noticeLine, pageState, roomStep, toggleLight,
  validChoice } from "./lightsRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

const targets = {
  scenes: [{ id: "scene.game_night", name: "Game night", on: false, level: null, lights: 3 }, { id: "scene.film", name: "Film", on: false, level: null, lights: 2 }],
  lights: [{ id: "light.sofa", name: "Sofa", on: true, level: 60, lights: 0 }, { id: "light.tv_strip", name: "TV strip", on: false, level: null, lights: 0 }],
  dark: true, darkFrom: "sun",
};

test("his settings fill in: off until he turns it on, after sunset, back as it was, one line on the TV", () => {
  const prefs = lightsPrefs(undefined);
  assert.equal(prefs.on, false);
  assert.equal(prefs.afterSunset, true);
  assert.equal(prefs.restore, true);
  assert.equal(prefs.sayIt, true);
  assert.equal(prefs.game, null);
  assert.deepEqual(prefs.perGame, {});
  // A choice that isn't a light or a scene is dropped, never passed on.
  assert.equal(lightsPrefs({ game: { kind: "scene", id: "lock.front_door" } }).game, null);
  assert.equal(lightsPrefs({ afterSunset: false }).afterSunset, false);
});

test("only scenes and lights are ever a choice", () => {
  assert.ok(validChoice({ kind: "scene", id: "scene.game_night" }));
  assert.ok(validChoice({ kind: "lights", ids: ["light.sofa"], level: 30 }));
  assert.ok(validChoice({ kind: "lights", ids: ["light.sofa"], level: 0 }));
  for (const bad of [{ kind: "scene", id: "lock.front_door" }, { kind: "scene", id: "cover.garage_door" }, { kind: "lights", ids: ["alarm_control_panel.home"], level: 10 },
    { kind: "lights", ids: [], level: 10 }, { kind: "lights", ids: ["light.sofa"], level: 140 }, { kind: "script", id: "script.core_phone_confirm" }, null, "scene.x",
    { kind: "lights", ids: ["light.sofa", "lock.front_door"], level: 10 }]) {
    assert.equal(validChoice(bad), false, JSON.stringify(bad));
  }
});

test("Core's own events are the moments: a game or a film starting and ending", () => {
  assert.deepEqual(momentOf("game_started"), { moment: "game", starts: true });
  assert.deepEqual(momentOf("video_ended"), { moment: "film", starts: false });
  assert.equal(momentOf("music_started"), null);
  assert.equal(momentOf("sleeping"), null);
});

test("a game wins over a film, and only the end of what the room follows brings it back", () => {
  assert.equal(roomStep(null, "game_started"), "start");
  assert.equal(roomStep(null, "video_started"), "start");
  assert.equal(roomStep("game", "video_started"), null);
  assert.equal(roomStep("game", "game_started"), null); // one game to the next: the room stays as it is
  assert.equal(roomStep("game", "video_ended"), null);
  assert.equal(roomStep("game", "game_ended"), "end");
  assert.equal(roomStep("film", "video_ended"), "end");
  assert.equal(roomStep(null, "game_ended"), null);
});

test("a game's own scene comes first; null there leaves the lights for that game", () => {
  const prefs = lightsPrefs({ on: true, game: { kind: "scene", id: "scene.game_night" }, film: { kind: "scene", id: "scene.film" },
    perGame: { glasswing: { kind: "scene", id: "scene.film" }, quiet: null } });
  assert.deepEqual(choiceFor(prefs, "game", "ember"), { kind: "scene", id: "scene.game_night" });
  assert.deepEqual(choiceFor(prefs, "game", "glasswing"), { kind: "scene", id: "scene.film" });
  assert.equal(choiceFor(prefs, "game", "quiet"), null);
  assert.deepEqual(choiceFor(prefs, "film", "glasswing"), { kind: "scene", id: "scene.film" });
});

test("names on the page, and a choice that's gone from Home Assistant shows as missing", () => {
  assert.equal(choiceName({ kind: "scene", id: "scene.game_night" }, targets), "Game night");
  assert.equal(choiceName({ kind: "lights", ids: ["light.sofa"], level: 35 }, targets), "Sofa at 35%");
  assert.equal(choiceName({ kind: "lights", ids: ["light.sofa", "light.tv_strip"], level: 0 }, targets), "2 lights off");
  assert.equal(choiceName(null, targets), "Leave the lights");
  assert.equal(choiceFound({ kind: "scene", id: "scene.gone" }, targets), false);
  assert.equal(choiceFound({ kind: "scene", id: "scene.film" }, targets), true);
});

test("the page's states, the empty state included (his house has no scenes or living room lights yet)", () => {
  assert.equal(pageState(false, null, null), "setup");
  assert.equal(pageState(true, null, null), "asking");
  assert.equal(pageState(true, null, "Home Assistant didn't answer"), "error");
  assert.equal(pageState(true, { scenes: [], lights: [], dark: null, darkFrom: "" }, null), "empty");
  assert.equal(pageState(true, targets, null), "ready");
});

test("lights at one level: in and out of the choice, and the level steps down then round", () => {
  const one = toggleLight(null, "light.sofa", "game");
  assert.deepEqual(one, { kind: "lights", ids: ["light.sofa"], level: 35 });
  assert.deepEqual(toggleLight(one, "light.tv_strip", "game"), { kind: "lights", ids: ["light.sofa", "light.tv_strip"], level: 35 });
  assert.equal(toggleLight(one, "light.sofa", "game"), null);
  assert.equal(toggleLight(null, "light.sofa", "film").level, 10);
  assert.equal(nextLevel(35), 20);
  assert.equal(nextLevel(0), LEVELS[0]);
  assert.equal(nextLevel(100), 75);
});

test("the page's own clock, only when Home Assistant knows neither the sun nor the house's place", () => {
  assert.equal(clockDark(19), true);
  assert.equal(clockDark(3), true);
  assert.equal(clockDark(12), false);
});

test("the line on the TV changes each time and has no em dash", () => {
  const lines = [0, 1, 2].map((turn) => noticeLine("game", "Ember Reach", turn));
  assert.equal(new Set(lines).size, 3);
  assert.ok(lines.every((line) => line.includes("Ember Reach") && !line.includes("\u2014")));
  assert.ok(!noticeLine("film", "", 0).includes("\u2014"));
});

test("the room reaches Home Assistant only through Rust's lights and scenes commands, over a full second", () => {
  const lights = read("./lights.ts");
  const calls = [...lights.matchAll(/core(?:<[^>]+>)?\("([a-z_]+)"/g)].map((match) => match[1]);
  assert.ok(calls.length > 0);
  assert.ok(calls.every((name) => name.startsWith("ha_lights_")), calls.join(", "));
  assert.ok(!/ha_home_call|ha_home_confirm|core_phone_confirm/.test(lights));
  const rust = read("../../../src-tauri/src/eternal/home_lights.rs");
  assert.match(rust, /pub const TRANSITION_S: u32 = 1;/);
  assert.match(rust, /matches!\(\(domain, service\), \("light", "turn_on"\) \| \("light", "turn_off"\) \| \("scene", "turn_on"\)\)/);
  // Every service call goes through `call`, which asks `allowed` first.
  const posts = rust.match(/api\/services\//g) ?? [];
  assert.equal(posts.length, 1);
  assert.match(rust, /if let Err\(why\) = allowed\(domain, service, &entities\)/);
  // Never the token in a log line.
  for (const line of rust.split("\n").filter((text) => text.includes("log::"))) assert.ok(!/token/i.test(line), line);
});

test("the room crossfades on the page over a full second, opacity only", () => {
  const css = read("./lights.css");
  assert.match(css, /--core-lights-dur: 1s/);
  assert.match(css, /transition: opacity var\(--core-lights-dur\)/);
  assert.ok(!/transition:[^;]*(?:width|height|left|top|background)/.test(css));
});
