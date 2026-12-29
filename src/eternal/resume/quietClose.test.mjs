// Core 2.5.0 (2.4.0 tour: "no warp if closing suspended game, a different notification would work better").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { beginQuietClose, closedLogLine, endQuietClose, freedMegabytes, noWarpFor, quietClose, useLeaving } from "./quietClose.ts";
import { setParked } from "./parked.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("a suspended game closing fully gets no Warp and its card leaves, until the close is over", () => {
  assert.equal(quietClose("steam:2668510"), false);
  beginQuietClose("steam:2668510");
  assert.equal(quietClose("steam:2668510"), true);
  assert.deepEqual(useLeaving.getState().ids, ["steam:2668510"]);
  endQuietClose("steam:2668510");
  assert.equal(quietClose("steam:2668510"), false);
  assert.deepEqual(useLeaving.getState().ids, []);
});

test("the log line says what was freed, in whole megabytes", () => {
  assert.equal(closedLogLine("Red Dead Redemption", 4.7 * 1024 ** 3), "[core] quick resume: closed Red Dead Redemption fully (was suspended, 4813 MB freed)");
  assert.equal(freedMegabytes(0), 0);
  assert.equal(freedMegabytes(Number.NaN), 0);
});

test("Warp skips it, the close goes to the log, and both views draw the card leaving", () => {
  const warp = read("../motion/warp.tsx");
  assert.match(warp, /isRealGame\(gameById\(id\)\) \|\| noWarpFor\(id\)\) return;[^\n]*\n\s+setClosing/);
  assert.match(warp, /export function beginWarpClose[\s\S]{0,400}if \(noWarpFor\(id\)\)/);
  const api = read("./api.ts");
  assert.match(api, /if \(isSuspended\(id\)\) \{\n\s+await closeSuspended\(id\);/);
  // 3.5.0 (tour item 4): no "closed" notice any more, only the log line; "suspended" still speaks.
  assert.ok(!api.includes('t("{game} closed · {size} freed"'));
  assert.match(api, /Suspended \{game\}\. Quick Resume has it/);
  assert.ok(api.includes("api.log(\"info\", closedLogLine(name, bytes))"));
  assert.ok(read("./QuickResumePage.tsx").includes('core-is-leaving'));
  assert.ok(read("../controlCenter/slot.tsx").includes('core-is-leaving'));
});

// 3.0.0 (2.5.0 tour, review B4): the Control Center's Close game raised Warp's cover before the quiet mark was set.
test("Warp skips any suspended game, before any close has marked it", () => {
  assert.equal(noWarpFor("steam:1091500"), false);
  setParked([{ id: "steam:1091500", title: "Cyberpunk 2077" }]);
  assert.equal(noWarpFor("steam:1091500"), true, "parked: no Warp even without the quiet mark");
  setParked([]);
  assert.equal(noWarpFor("steam:1091500"), false);
  beginQuietClose("steam:1091500");
  assert.equal(noWarpFor("steam:1091500"), true, "the quiet mark still counts once the game was let go");
  endQuietClose("steam:1091500");
});

test("the Control Center's Close game goes through beginWarpClose, which leaves a suspended game alone and says so", () => {
  const menu = read("../../components/QuickMenu.tsx");
  assert.equal((menu.match(/beginWarpClose\(closeTarget\.id\)/g) ?? []).length, 2);
  const warp = read("../motion/warp.tsx");
  assert.match(warp, /if \(noWarpFor\(id\)\) \{ api\.log\("info", `\[core:close\] no Warp for/);
});
