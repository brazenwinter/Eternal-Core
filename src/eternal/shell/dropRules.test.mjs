// Core 2.5.0 (2.4.0 tour: "Notifications should always be directly under time and date not off to the side"; his correction
// 22 Dec, board T24Activities): one notice-narrow box holds the clock as its header; notices and the volume pill are the
// box's width, on its right edge (the clock's right edge plus the box's margin), just under the clock. Checked at his TV's
// 1280x720 CSS px, at 1080p and at 4K.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { DROP, dropBox, dropLine, hungLeft } from "./dropRules.ts";

/** Core's html font-size: min(.8333vw, 1.4815vh). */
const remAt = (width, height) => Math.min(width * .008333, height * .014815);
/** The top bar's clock at the top right: 4.5 rem from the edge, "3:01 AM Tue, Dec 22 31°F" (23.5 rem wide, 2.5 rem tall). */
const clockAt = (width, rem) => {
  const right = width - 4.5 * rem;
  return { left: right - 23.5 * rem, right, width: 23.5 * rem, top: 2.25 * rem, bottom: 4.75 * rem };
};

for (const [name, width, height] of [["his TV, 1280x720", 1280, 720], ["1080p", 1920, 1080], ["4K", 3840, 2160]]) {
  test(`${name}: the box and every notice hang straight under the clock, right edges lined up`, () => {
    const rem = remAt(width, height);
    const clock = clockAt(width, rem);
    const box = dropBox(width, rem, clock);
    const margin = DROP.padRem * rem;
    assert.ok(Math.abs(box.right - (clock.right + margin)) < .01, "the right edge is the clock's plus the box's margin");
    assert.ok(box.left <= clock.left - margin + .01, "the clock sits inside the box, with the margin on its left too");
    assert.ok(box.left >= DROP.edge && box.right <= width - DROP.edge, "on screen");
    assert.ok(Math.abs(box.width - Math.max(DROP.widthRem * rem, clock.width + 2 * margin)) < .01, "notice-narrow");
    assert.ok(box.width < width / 2, `never half the screen (2.4.0's 650 px banner was half of 1280): ${box.width}`);
    assert.ok(box.top < clock.top && clock.top - box.top <= DROP.aboveRem * rem + .01, "the box starts just above the clock: it holds it");
    assert.ok(box.noticeTop > clock.bottom && box.noticeTop - clock.bottom <= DROP.belowRem * rem + .01, "notices hang just under the time");
    // A notice card is the box's width on the same right edge; the volume pill (18.75 rem) hangs from the same edge.
    assert.ok(Math.abs(hungLeft(box.right, box.width) + box.width - box.right) < .01);
    const pill = 18.75 * rem;
    assert.ok(Math.abs(hungLeft(box.right, pill) + pill - box.right) < .01);
  });
}

test("1080p matches the board: 470 px box, 22 px round the clock, 18 px above it, notices 12 px under it", () => {
  const box = dropBox(1920, 16, { left: 1472, right: 1848, width: 376, top: 36, bottom: 76 });
  assert.equal(box.width, 470);
  assert.equal(box.right, 1870);
  assert.equal(box.left, 1400);
  assert.equal(box.top, 18);
  assert.equal(box.noticeTop, 88);
});

test("a wide clock (battery, seconds, weather) widens the box rather than poking out of it", () => {
  const box = dropBox(1920, 16, { left: 1248, right: 1848, width: 600, top: 36, bottom: 76 });
  assert.equal(box.width, 600 + 44);
  assert.equal(box.left, 1248 - 22);
});

test("no clock (over a game): the bar's usual top right", () => {
  const box = dropBox(1920, 16, null);
  assert.equal(box.right, 1920 - 72 + 22);
  assert.equal(box.noticeTop, 112);
});

test("the log says where a notice dropped against the clock", () => {
  const line = dropLine({ left: 1400, right: 1870, top: 88 }, { left: 1472, right: 1848, width: 376, top: 36, bottom: 76 });
  assert.match(line, /drop at x=1400\.\.1870, y=88; clock 1472\.\.1848, bottom 76; right edge \+22 px from the clock's, 12 px under it/);
  assert.match(dropLine({ left: 1, right: 2, top: 3 }, null), /no clock/);
});

test("Core draws its own card (Aster's banner stays for Aster mode), hung from the right edge, and logs it", () => {
  const drop = readFileSync(new URL("./NoticeDrop.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.ok(!drop.includes("<NoticeToast"), "no Aster banner in Core's drop");
  assert.match(drop, /<CoreNoticeCard notice=\{showing\} \/>/);
  assert.match(drop, /\[core:notices\] \$\{dropLine\(/);
  const css = readFileSync(new URL("./core-activities.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const last = css.lastIndexOf(".core-notice-window {");
  const rule = css.slice(last, css.indexOf("}", last));
  assert.match(rule, /right: var\(--core-drop-right/);
  assert.match(rule, /width: var\(--core-drop-width/);
  assert.ok(!css.includes(":has("), "no :has()");
});

test("the Activities box: the clock is its header (no second big clock), five rows, R3 rolls it from the clock", () => {
  const activities = readFileSync(new URL("./CoreActivities.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(activities, /<DropClockHead part="clock" \/>/);
  assert.ok(!activities.includes('<ClockHeader size="drop"'), "2.4.0's big clock header is gone from the drop");
  assert.match(activities, /const VISIBLE_ROWS = 6;/, "3.5.0 (T34Activities): six rows that always fit, then the list scrolls");
  // 3.4.0 (tour 19): one clock: the bar's clock is never hidden while the box shows (it blinked as the plate faded in).
  assert.doesNotMatch(activities, /setAttribute\("data-core-clock-open"/);
  assert.match(activities, /groupRows\(\{/, "3.4.0 (tour 20): Needs you, Now, then by day with folds");
  const css = readFileSync(new URL("./core-activities.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  // 3.2.0 (Tour31Activities): the plate round the clock shows at the first frame; the surface slides down from under it.
  assert.match(css, /--core-drop-room: calc\(var\(--core-clock-bottom, 4\.75rem\) - var\(--core-drop-head-top, 1\.125rem\)\);/);
  assert.match(css, /\.core-drop-plate \{[^}]*height: var\(--core-drop-room\);/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.core-activity-drop\.is-opening, \.core-activity-drop\.is-closing \{ animation: none; \} \}/);
});

test("3.1.0 A1: the volume pill is centred in the notices' box (same right edge, same width) and logs where it sat", async () => {
  const { pillLine } = await import("./dropRules.ts");
  assert.match(pillLine({ left: 1485, right: 1785 }, { left: 1400, width: 470 }), /middle on the notices' middle/);
  assert.match(pillLine({ left: 1570, right: 1870 }, { left: 1400, width: 470 }), /\+85 px from the notices' middle/);
  const css = readFileSync(new URL("./core-activities.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const last = css.lastIndexOf(".core-volume-window {");
  const rule = css.slice(last, css.indexOf("}", last));
  assert.match(rule, /right: var\(--core-drop-right/);
  assert.match(rule, /width: var\(--core-drop-width/);
  assert.match(rule, /justify-content: center/);
  const drop = readFileSync(new URL("./NoticeDrop.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(drop, /\[core:volume\] \$\{pillLine\(/);
});
