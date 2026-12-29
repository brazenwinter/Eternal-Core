// Core 3.0.0 (2.5.0 tour, review L6): the Christmas garland sits on the bar, left of the clock, out of every drop's path.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { dropBox } from "../shell/dropRules.ts";
import { garlandBox } from "./garlandRules.ts";

const clock = { left: 1500, right: 1840, width: 340, top: 20, bottom: 76 };

test("at 1080p it ends 24 px left of the drop's left edge and sits level with the clock", () => {
  const box = garlandBox(1920, 16, clock);
  const drop = dropBox(1920, 16, clock);
  assert.ok(box);
  assert.equal(box.left + box.width, Math.round(Math.min(clock.left, drop.left) - 24));
  assert.equal(box.width, 384);
  assert.ok(box.top >= clock.top && box.top + 16 <= clock.bottom, "level with the clock, not under it");
  assert.ok(box.top + 16 < drop.noticeTop, "above where notices and the volume pill drop");
});

test("on his TV's 1280 px page it still clears the drop", () => {
  const small = { left: 960, right: 1220, width: 260, top: 14, bottom: 52 };
  const rem = 1280 * .008333;
  const box = garlandBox(1280, rem, small);
  const drop = dropBox(1280, rem, small);
  assert.ok(box);
  assert.ok(box.left + box.width <= drop.left - rem, "clear of the drop's left edge");
});

test("it keeps clear of the running-game pill left of the clock and of the section tabs", () => {
  const box = garlandBox(1920, 16, clock, { statusLeft: 1300, tabsRight: 1000 });
  assert.ok(box);
  assert.equal(box.left + box.width, 1300 - 24, "ends 24 px left of the status group");
  assert.ok(box.left >= 1000 + 24, "never over the tabs");
  assert.equal(garlandBox(1920, 16, clock, { statusLeft: 1300, tabsRight: 1200 }), null, "no room: no garland");
});

test("no clock, or no room: no garland", () => {
  assert.equal(garlandBox(1920, 16, null), null);
  assert.equal(garlandBox(700, 16, { left: 300, right: 640, width: 340, top: 20, bottom: 76 }), null);
});

test("the strip uses the rule and no longer hangs under the clock", () => {
  const canon = readFileSync(new URL("./canon.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  // 3.5.0 (tour note 5): only the garland is drawn there now, so the strip measures the clock for Christmas alone.
  assert.match(canon, /useClockBox\(look === "christmas", true\)/);
  assert.match(canon, /className="core-canon-strip is-garland"/);
  assert.match(readFileSync(new URL("./motion.css", import.meta.url), "utf8"), /\.core-canon-strip\.is-garland \{ top: var\(--core-canon-top/);
});
