// Run with: node --test src/eternal/jarvis/hubRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { addTalk, carOf, quietHub, homeGrid, todayCardsLayout, HUB_SECTIONS, isOn, localDay, nextSection, readTalk, sliderOf, statusPill, stepLevel, TALK_KEEP, tileValue,
  toggleWidgetTile, widgetTiles, WIDGET_TILES } from "./hubRules.ts";

const entity = (id, state, more = {}) => ({ id, name: id, domain: id.split(".")[0], state, kind: "toggle", deviceClass: null, unit: null,
  level: null, current: null, source: null, action: null, adjustable: false, ...more });

test("L1 and R1 go round the four sections, Today first", () => {
  assert.deepEqual(HUB_SECTIONS, ["today", "home", "play", "talk"]);
  assert.equal(nextSection("today", 1), "home");
  assert.equal(nextSection("talk", 1), "today");
  assert.equal(nextSection("today", -1), "talk");
});

test("the pill says who answers, and never names a model", () => {
  assert.deepEqual(statusPill(true, "home"), { home: true, text: "Home is answering" });
  assert.deepEqual(statusPill(true, "tv"), { home: false, text: "Core on its own" });
  assert.deepEqual(statusPill(false, null), { home: false, text: "Core on its own" });
});

test("tiles say their value in plain words", () => {
  assert.equal(tileValue(entity("light.living_room", "on", { level: 60 })), "On · 60%");
  assert.equal(tileValue(entity("light.hall", "off")), "Off");
  assert.equal(tileValue(entity("media_player.lg_tv", "on", { source: "HDMI 2" })), "On · HDMI 2");
  assert.equal(tileValue(entity("climate.thermostat", "heat", { level: 70, action: "heating" })), "70° · heating");
  assert.equal(tileValue(entity("lock.front_door", "locked", { kind: "security" })), "Locked");
  assert.equal(tileValue(entity("alarm_control_panel.home", "armed_home", { kind: "security" })), "Armed home");
  assert.equal(tileValue(entity("cover.garage", "closed", { kind: "security" })), "Closed");
  assert.equal(tileValue(entity("sensor.car_battery", "64", { unit: "%" })), "64%");
  assert.equal(tileValue(entity("light.x", "unavailable")), "Not answering");
  assert.equal(isOn(entity("light.x", "on")), true);
  assert.equal(isOn(entity("lock.x", "locked")), false);
});

test("sliders keep inside their range", () => {
  const light = entity("light.x", "on", { level: 95, adjustable: true });
  assert.deepEqual(sliderOf(light), { min: 0, max: 100, step: 10, unit: "%" });
  assert.equal(stepLevel(light, null, 1), 100);
  assert.equal(stepLevel(light, 100, 1), 100);
  assert.equal(stepLevel(light, 10, -1), 0);
  const heat = entity("climate.t", "heat", { level: 70, adjustable: true });
  assert.equal(stepLevel(heat, null, 1), 71);
  const celsius = entity("climate.t", "heat", { level: 21, adjustable: true });
  assert.equal(stepLevel(celsius, null, -1), 20.5);
  assert.equal(sliderOf(entity("switch.x", "on")), null);
});

test("the car is the labelled battery sensor, with its range and charging", () => {
  const list = [entity("sensor.car_battery", "64", { deviceClass: "battery", unit: "%", name: "Car battery" }),
    entity("sensor.car_range", "182.4", { deviceClass: "distance", unit: "mi" }),
    entity("binary_sensor.car_charging", "off", { deviceClass: "battery_charging" })];
  assert.deepEqual(carOf(list), { name: "Car battery", battery: "64%", detail: "182 mi · not charging" });
  assert.equal(carOf([entity("light.x", "on")]), null);
});

test("the widget shows his six, in his order, or the first six labelled", () => {
  const list = Array.from({ length: 9 }, (_, n) => entity(`light.l${n}`, "on"));
  assert.deepEqual(widgetTiles(list, ["light.l4", "light.gone", "light.l1"]).map((e) => e.id), ["light.l4", "light.l1"]);
  assert.equal(widgetTiles(list, []).length, WIDGET_TILES);
  let chosen = [];
  for (let n = 0; n < 8; n++) chosen = toggleWidgetTile(chosen, `light.l${n}`);
  assert.equal(chosen.length, WIDGET_TILES);
  assert.deepEqual(toggleWidgetTile(chosen, "light.l0").includes("light.l0"), false);
});

test("Talk keeps the last twenty whole exchanges, newest first", () => {
  let list = [];
  for (let n = 0; n < 25; n++) list = addTalk(list, { asked: `q${n}`, answer: `a${n}`, from: "home", at: n });
  assert.equal(list.length, TALK_KEEP);
  assert.equal(list[0].asked, "q24");
  assert.equal(addTalk(list, { asked: " ", answer: "x", from: "tv", at: 99 }).length, TALK_KEEP);
  assert.deepEqual(readTalk([{ asked: "a", answer: "b", from: "tv", at: 1 }, { asked: 1 }, null, { asked: "a", answer: "b", from: "x", at: 2 }]),
    [{ asked: "a", answer: "b", from: "tv", at: 1 }]);
  assert.deepEqual(readTalk("nope"), []);
});

test("the page and the widget turn the day over at his midnight", () => {
  // 11:59 PM and 12:01 AM in New York (UTC-5, offset 300) are two days; 11:59 PM and 7 PM the same day.
  const ny = 300;
  const late = Date.UTC(2026, 11, 23, 4, 59); // 22 Dec, 11:59 PM ET
  const early = Date.UTC(2026, 11, 23, 5, 1); // 23 Dec, 12:01 AM ET
  const evening = Date.UTC(2026, 11, 23, 0, 0); // 22 Dec, 7 PM ET
  assert.notEqual(localDay(late, ny), localDay(early, ny));
  assert.equal(localDay(late, ny), localDay(evening, ny));
});

test("Home's tiles fill the page; fewer tiles get bigger (3.0.0, Tour25Jarvis)", () => {
  assert.deepEqual(homeGrid(12), { cols: 4, rows: 3 });
  assert.deepEqual(homeGrid(20), { cols: 4, rows: 3 });
  assert.deepEqual(homeGrid(8), { cols: 4, rows: 2 });
  assert.deepEqual(homeGrid(6), { cols: 3, rows: 2 });
  assert.deepEqual(homeGrid(4), { cols: 2, rows: 2 });
  assert.deepEqual(homeGrid(2), { cols: 2, rows: 1 });
  assert.deepEqual(homeGrid(0), { cols: 1, rows: 1 });
  for (let n = 1; n <= 12; n++) {
    const { cols, rows } = homeGrid(n);
    assert.ok(cols * rows >= n, `${n} tiles fit`);
    assert.ok(cols * rows - n < cols, `${n} tiles leave no empty row`);
  }
});

test("Today's cards never leave a hole", () => {
  assert.equal(todayCardsLayout(0), "none");
  assert.equal(todayCardsLayout(3), "three");
  assert.equal(todayCardsLayout(4), "four");
});

// Join of 3.4.0 (code check N0417, his yes 27 Dec 3:38 PM ET): the house stops answering, nothing old shows as live.
test("when the house stops answering every tile, security ones too, reads Not answering, and the next good read brings them back", () => {
  const hub = { label: true, weather: { id: "weather.home", state: "sunny", temperature: 41, unit: "°F" }, entities: [
    entity("lock.front_door", "locked", { kind: "security" }), entity("cover.garage", "closed", { kind: "security" }),
    entity("light.hall", "on", { level: 60 }), entity("sensor.car_battery", "81", { deviceClass: "battery", unit: "%" })] };
  const quiet = quietHub(hub);
  assert.deepEqual(quiet.entities.map(tileValue), ["Not answering", "Not answering", "Not answering", "Not answering"]);
  assert.ok(quiet.entities.every((tile) => !isOn(tile)), "nothing lit");
  assert.equal(quiet.weather, null, "no old weather on Today");
  assert.equal(carOf(quiet.entities), null, "no old battery on Today");
  assert.equal(tileValue(hub.entities[0]), "Locked", "the hub it came from is untouched; a fresh read replaces the quiet one");
  const store = readFileSync(new URL("./homeHub.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(store, /hub: state\.hub \? quietHub\(state\.hub\) : null/, "a failed read quiets the tiles");
  assert.match(store, /\.then\(\(hub\) => useHomeHub\.setState\(\{ hub, at: Date\.now\(\), error: null \}\)\)/, "a good read brings them back");
});
