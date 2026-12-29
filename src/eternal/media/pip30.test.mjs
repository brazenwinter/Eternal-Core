// Core 3.0.0 (B7, Q1): picture in picture opens straight on the Control Center's Player card, carries Streaming's
// subtitles (logged every time), keeps the black bars while subtitles show, and Core opened over a full-screen video
// moves the video into the Player card and back.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("B7: from Streaming the state goes out first and the window is made on the card's slot, not in its corner", () => {
  const player = read("./pipPlayer.ts");
  const open = player.slice(player.indexOf("async function openFromPlaying"), player.indexOf("/** 3.0.0 (Q1): Core was opened over this video"));
  assert.ok(open.indexOf("publish();") < open.indexOf("waitForDockSlot("), "the Control Center opens before the window is placed");
  assert.match(open, /core\("pip_dock", \{ label: slot\.label, rect: rectOf\(slot\.box\), view: slot\.view, ms: glide, open: true \}\)/);
  assert.match(open, /holdPlace = toCard;/, "nothing places it in a corner while it waits for the card");
  assert.ok(open.includes("[core:pip] the Player card's slot didn't show in time; opening in its corner"));
  const rust = read("../../../src-tauri/src/eternal/pip.rs");
  assert.match(rust, /if open && !\(is_open\(\) && app\.get_webview_window\(LABEL\)\.is_some\(\)\) \{/);
});

test("B7: subtitles are carried from both of Streaming's players and every hand-over is logged", () => {
  const player = read("./pipPlayer.ts");
  assert.ok(player.includes("[core:pip] subtitles carried ${carried.kept.length} of ${carried.total} from Streaming's mpv"));
  assert.ok(player.includes("[core:pip] subtitles carried ${subtitles.length} of ${nodes.length} from Streaming's web player"));
  assert.match(player, /track\[data-external-subtitle\]/, "the web player's hidden external track counts as chosen");
  assert.match(player, /url: `vtt:\$\{subtitles\.length\}`, vtt/, "a blob: subtitle goes along as its text");
  assert.ok(player.includes("[core:pip] next episode subtitles:"));
  const window = read("./PipWindow.tsx");
  assert.match(window, /src=\{vttUrls\[index\] \?\? sub\.url\}/);
  // 3.4.0 (his 26 Dec words): the bars are always cut now, and subtitles go over the picture instead.
  assert.match(window, /setProperty\("sub-use-margins", "no"\)/, "subtitles over the picture, not in the bars");
  assert.match(window, /if \(payload\.cmd === "sub-next"\) await reapplyBars\.current\?\.\(\)/);
});

// 3.1.0 (3.0.0 tour V1): B7 misread his note; the popcorn is back to 2.5.0's, 4rem tall in the bottom-right corner.
test("V1: the loading popcorn is 2.5.0's again: 4rem, in the corner", () => {
  const css = read("../streams/starting.css");
  assert.match(css, /\.core-starting-popcorn \{ display: block; width: 2\.6rem; height: 4rem; \}/);
  assert.match(css, /--cinema-popcorn-size: 4rem/);
  assert.doesNotMatch(css, /9rem/);
  const starting = read("../streams/Starting.tsx");
  // 3.2.0 (V3, board Tour31Ways): the add-on's name sits beside it, to its left.
  assert.match(starting, /<div className="core-starting-corner" aria-hidden="true">\n(?:.*core-starting-from.*\n)?      <span className="core-starting-popcorn">/);
});

test("Q1: Core opened over a video moves it into the Player card, A makes it full screen, closing Core grows it back", () => {
  const player = read("./pipPlayer.ts");
  assert.match(player, /window\.addEventListener\("core:open-over-video"/);
  assert.match(player, /window\.addEventListener\("core:close-over-video"/);
  assert.match(player, /if \(how === "over-video" && toCard && !reducedMotion\(\)\) await core\("pip_dock", \{ label: "main", rect: rectOf\(full\)/, "it starts full screen");
  assert.match(player, /const onCard = what === "Home";/, "Orbit and Activities (L3, R3) keep the video in its corner instead");
  assert.match(player, /if \(wasOverVideo && useStore\.getState\(\)\.overlay === "menu"\) useStore\.setState\(\{ overlay: null \}\);/, "A on the card closes the Control Center too");
  assert.match(player, /previous\.overlay === "menu" && state\.overlay === null/, "B on the Control Center grows it back");
  assert.match(player, /ms: GROW_MS \}\)/);
  const card = read("../controlCenter/player.tsx");
  assert.match(card, /if \(overVideo && action === "a" && !inside\(\)\) \{ if \(!repeat\) \{ aTaken\.current = true; sendPipCommand\("full"\); \} return true; \}/);
  assert.match(card, /\[\["a", "Full screen"\], \["b", "Back to the video"\]/);
});
