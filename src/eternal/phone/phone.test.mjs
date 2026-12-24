// Core 3.2.0 (board M32Phone, "Send to your phone"; M32Motion "Point your phone at it"): the words the panel says, the capture
// notice's Home + X, and the rules the Rust page keeps (home network only, a one-time token, nothing logged that opens it).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { clipLength, endWords, itemMeta, itemTitle, noticeTakesHomeX, promises, sendingLine, severalPool, sizeWords, stageOf } from "./words.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the name and line under the code, as the board writes them", () => {
  const clip = { path: "C:/c/Ember Reach 1.mp4", kind: "clip", game: "Ember Reach", seconds: 30, at: 1 };
  assert.equal(itemTitle([clip]), "Ember Reach clip");
  assert.equal(itemMeta([clip], 48e6), "30 seconds · 48 MB");
  assert.equal(itemTitle([{ path: "a.png", kind: "screenshot", game: null }]), "Your screenshot");
  assert.equal(itemMeta([{ path: "a.png", kind: "screenshot" }], 3.2e6), "Screenshot · 3 MB");
  assert.equal(itemMeta([{ path: "a.mp4", kind: "clip" }], 0), "Clip");
  const several = [clip, { ...clip, path: "b.mp4" }, { path: "c.png", kind: "screenshot", game: "Glasswing" }];
  assert.equal(itemTitle(several), "3 captures");
  assert.equal(itemMeta(several, 96e6), "Ember Reach and 1 more · 96 MB");
  assert.equal(clipLength(84), "1:24");
  assert.equal(clipLength(120), "2 minutes");
  assert.equal(sizeWords(0), "0 KB");
});

test("the three promises, and the second counts down at the end", () => {
  assert.deepEqual(promises(1, null), ["Phone on your home Wi-Fi", "This one file, for ten minutes", "Straight from this PC, never uploaded"]);
  assert.equal(promises(3, 600)[1], "These 3 files, for ten minutes");
  assert.equal(promises(1, 170)[1], "This one file, for 3 more minutes");
  assert.equal(promises(1, 61)[1], "This one file, for 2 more minutes");
  assert.equal(promises(1, 60)[1], "This one file, for one more minute");
  assert.equal(promises(1, 12)[1], "This one file, for under a minute");
  assert.equal(sendingLine(12e6, 48e6), "On its way · 12 of 48 MB");
  assert.equal(sendingLine(0, 48e6), "On its way · 0 KB of 48 MB");
});

test("arrival, run out and no network each have their own words; only some offer A", () => {
  assert.deepEqual(endWords("done", null, 1), { title: "It's on your phone", sub: "In its Downloads, ready to share.", retry: false });
  assert.equal(endWords("done", null, 3).title, "They're on your phone");
  assert.equal(endWords("expired", null, 1).retry, true);
  assert.equal(endWords("error", "network", 1).title, "This PC isn't on your home network");
  assert.equal(endWords("error", "gone", 1).retry, false);
  assert.equal(endWords("error", "start", 1).retry, true);
  assert.equal(endWords("waiting", null, 1), null);
  assert.equal(stageOf("waiting", false), "opening");
  assert.equal(stageOf("waiting", true), "waiting");
  assert.equal(stageOf(undefined, false), "opening");
  // No em dashes in what Core says.
  for (const words of [read("./words.ts"), read("./SendToPhone.tsx"), read("./offer.tsx")]) assert.doesNotMatch(words, /—/);
});

test("Home + X is the capture notice's only while it shows, and only when Home + X runs something", () => {
  const table = { "home+x": { action: "lastGame" } };
  const notice = { at: 1000, shownMs: 4200 };
  assert.equal(noticeTakesHomeX("lastGame", table, notice, 3000), true);
  assert.equal(noticeTakesHomeX("lastGame", table, notice, 1000 + 4200 + 1500), true);
  assert.equal(noticeTakesHomeX("lastGame", table, notice, 1000 + 4200 + 1501), false);
  assert.equal(noticeTakesHomeX("playPause", table, notice, 3000), false, "another shortcut runs as usual");
  assert.equal(noticeTakesHomeX("lastGame", {}, notice, 3000), false);
  assert.equal(noticeTakesHomeX("lastGame", table, null, 3000), false);
});

test("several at once: what he picked first, then the same game's from that day, then the newest", () => {
  const day = new Date(2026, 11, 20, 21).getTime();
  const picked = [{ path: "a", kind: "clip", game: "Ember Reach", at: day }];
  const pool = [
    { path: "z", kind: "screenshot", game: "Other", at: day + 5000 },
    { path: "b", kind: "screenshot", game: "Ember Reach", at: day - 1000 },
    { path: "A", kind: "clip", game: "Ember Reach", at: day },
    { path: "y", kind: "screenshot", game: "Other", at: day + 9000 },
  ];
  assert.deepEqual(severalPool(picked, pool).map((item) => item.path), ["a", "b", "y", "z"]);
});

test("the shortcut hook and the notice's offer", () => {
  const shortcuts = read("../controls/shortcuts.ts");
  assert.match(shortcuts, /takers\.some\(\(take\) => take\(payload\.action, shortcutTable\(\)/);
  assert.match(read("./state.ts"), /takeShortcutWhileShown\(phoneTakesShortcut\)/);
  const toast = read("../media/CaptureToast.tsx");
  assert.equal((toast.match(/\{offer && <PhoneOffer \/>\}/g) ?? []).length, 2, "the clip card and the screenshot card");
  assert.match(read("./offer.tsx"), /t\("Home, then"\)\}<\/span><Glyph b="x" \/>\{t\("to your phone"\)/);
  // Media's X sheet and the viewer's both offer it.
  assert.match(read("../media/MediaPage.tsx"), /label: t\("Send to your phone"\)/);
  assert.match(read("../media/MediaViewer.tsx"), /label: t\("Send to your phone"\)/);
});

test("the panel binds meanings, the board's hints, and the written-in code", () => {
  const panel = read("./SendToPhone.tsx");
  assert.match(panel, /useMeanings\("screen"/);
  assert.match(panel, /hint\("options", "Several at once"\), hint\("back", "Close"\)/);
  const css = read("./phone.css");
  assert.match(css, /animation-delay: calc\(var\(--i\) \* 36ms\)/, "written in line by line");
  assert.match(css, /core-phone-wipe var\(--core-dur-2\)[^;]*;\s*animation-delay: calc\(var\(--i\) \* 24ms\)/, "wipes away");
  assert.match(css, /var\(--core-travel\)/, "Reduce Motion turns travel into fades");
  assert.doesNotMatch(css, /:has\(/);
  // Only transform and opacity move.
  for (const [, body] of css.matchAll(/@keyframes core-phone-[\w-]+ \{([^}]*\})/g)) assert.doesNotMatch(body, /\b(width|height|left|top|margin)\s*:/);
});

test("Rust: home network only, a one-time token, one file, nothing logged that opens it", () => {
  const rust = read("../../../src-tauri/src/eternal/phone_send.rs");
  assert.match(rust, /TcpListener::bind\(SocketAddr::new\(IpAddr::V4\(nic\.address\), 0\)\)/, "bound to the home address, never 0.0.0.0");
  assert.doesNotMatch(rust, /0, 0, 0, 0|"0\.0\.0\.0:0"\)\.ok\(\)\?;\s*socket\.connect/);
  assert.match(rust, /if !same_network\(peer\.ip\(\), &nic\)/);
  assert.match(rust, /getrandom::getrandom\(&mut random\)/);
  assert.match(rust, /const LIFETIME: Duration = Duration::from_secs\(600\)/);
  assert.match(rust, /super::captures::known_paths/, "only Media's own captures");
  for (const line of rust.split("\n").filter((text) => /\blog\(&?format!|\blog\("/.test(text))) {
    assert.doesNotMatch(line, /\{token\}|\{url\}|token\)|url\)|\.path\.display|\{path/, `logs nothing that opens the page: ${line.trim()}`);
  }
  // Registered on the eternal plugin.
  assert.match(read("../../../src-tauri/src/eternal/mod.rs"), /phone_send::phone_send_start, phone_send::phone_send_status, phone_send::phone_send_stop/);
  assert.match(read("../../../src-tauri/src/eternal/build_support.rs"), /"phone_send_start", "phone_send_status", "phone_send_stop"/);
});
