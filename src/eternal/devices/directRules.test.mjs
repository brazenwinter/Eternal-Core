// Core 3.3.0: direct downloads' words, who takes over, and the install sheet's sums (boards T25SteamSignIn, T25Install).
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  allows, bytesWords, connectTakesOver, driveLabel, firstPlace, needs, OFF, pageOf, placeLine, sizeLine, storeLine, trialGames, trialRow, waitsLine, whoLine,
} from "./directRules.ts";

const GB = 1024 ** 3;
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const view = (change) => ({ ...OFF, signedIn: true, ...change });
const trying = (step, failed = "") => view({ mode: "trying", step, trial: { id: "steam:1", name: "Hollow Knight", failed } });

test("both switches say what they need, as drawn", () => {
  assert.equal(storeLine("ubisoft", OFF), "Sign in first");
  assert.equal(storeLine("steam", view({ mode: "usual", proven: "Hollow Knight" })), "Signed in · tried on Hollow Knight");
  assert.equal(storeLine("steam", view({})), "Signed in · tries one game first");
  assert.equal(storeLine("steam", { ...OFF, mode: "usual", proven: "x" }), "Signed out. Steam downloads them until you sign in again");
});

test("every step of the trial says what comes next", () => {
  const lines = ["pick", "install", "start", "seen", "restart", "again", "ready", "failed"].map((step) => storeLine("steam", trying(step)));
  assert.equal(new Set(lines).size, lines.length);
  assert.match(storeLine("steam", trying("failed", "removed")), /uninstalled/);
  assert.match(storeLine("ubisoft", trying("failed", "refused")), /Ubisoft Connect has it/);
});

test("the usual way is offered only once the trial is through", () => {
  for (const step of ["pick", "install", "start", "seen", "restart", "again", "failed"]) assert.equal(trialRow("steam", trying(step)).id, "pick");
  assert.equal(trialRow("steam", trying("ready")).id, "usual");
  assert.equal(trialRow("steam", view({ mode: "usual" })), null);
  assert.equal(trialRow("steam", OFF), null);
});

test("only the game being tried goes direct until then", () => {
  assert.equal(allows(OFF, "steam:1"), false);
  assert.equal(allows(trying("install"), "steam:1"), true);
  assert.equal(allows(trying("install"), "steam:2"), false);
  assert.equal(allows(trying("failed", "refused"), "steam:1"), false);
  assert.equal(allows(view({ mode: "usual" }), "steam:2"), true);
});

test("Ubisoft Connect takes over unless it would only meet the same", () => {
  assert.equal(connectTakesOver("ubisoft.unavailable"), true);
  assert.equal(connectTakesOver(undefined), true);
  for (const code of ["ubisoft.no_space", "ubisoft.write_failed", "store.canceled"]) assert.equal(connectTakesOver(code), false);
});

test("the codes named here exist on the Rust side", () => {
  const codes = read("../../../src-tauri/src/failure.rs");
  for (const code of ["ubisoft.no_space", "ubisoft.write_failed", "store.canceled", "store.program_missing"]) assert.ok(codes.includes(`"${code}"`), code);
  const waits = read("../../../src-tauri/src/aurelia_library.rs");
  for (const reason of ["game", "launch", "steam-download"]) { assert.ok(waits.includes(`"${reason}"`), reason); assert.match(waitsLine(reason), /^Installed\. /); }
});

test("a drive says what is left, or by how much it is too small", () => {
  const size = 91 * GB;
  assert.deepEqual(placeLine(212 * GB, size, size, bytesWords), { line: "212 GB free · 121 GB left after this", fits: true });
  assert.deepEqual(placeLine(60 * GB, size, size, bytesWords), { line: "60 GB free · 31 GB too small", fits: false });
  assert.deepEqual(placeLine(60 * GB, null, 0, bytesWords), { line: "60 GB free", fits: true });
  assert.equal(placeLine(null, size, size, bytesWords).fits, true);
  assert.equal(needs(size, 0, true), size);
  assert.ok(needs(size, 0, false) > size);
  assert.equal(needs(size, 90 * GB, true), GB);
  assert.equal(needs(null, 0, false), 0);
});

test("the drive used last is in focus, unless the game no longer fits there", () => {
  const places = [{ location: "C:\\Steam", isDefault: true }, { location: "D:\\SteamLibrary", isDefault: false }, { location: "E:\\Old", isDefault: false }];
  assert.equal(firstPlace(places, "d:\\steamlibrary", () => true), 1);
  assert.equal(firstPlace(places, "E:\\Old", (place) => place.location !== "E:\\Old"), 0);
  assert.equal(firstPlace(places, null, (place) => place.location !== "C:\\Steam"), 1);
  assert.equal(firstPlace(places, null, () => false), 0);
});

test("sizes and drives read like the board", () => {
  assert.equal(driveLabel("Games (D:)"), "D: Games");
  assert.equal(driveLabel("E:"), "E:");
  assert.equal(bytesWords(1.4 * 1024 * GB), "1.4 TB");
  assert.equal(bytesWords(74.2 * GB), "74.2 GB");
  assert.equal(bytesWords(820 * 1024 ** 2), "820 MB");
  assert.equal(sizeLine(74.2 * GB, 91 * GB, bytesWords), "74.2 GB to download · 91 GB on the drive");
  assert.equal(sizeLine(null, 91 * GB, bytesWords), "91 GB on the drive");
});

test("the smallest games are offered first for the trial", () => {
  const games = [{ id: "a", name: "Big" }, { id: "b", name: "Unknown" }, { id: "c", name: "Small" }];
  assert.deepEqual(trialGames(games, { a: 50, c: 1 }).map((row) => row.game.id), ["c", "a", "b"]);
});

test("the licence counts its pages", () => {
  assert.deepEqual(pageOf(0, 100, 600), { page: 1, pages: 6 });
  assert.deepEqual(pageOf(130, 100, 600), { page: 2, pages: 6 });
  assert.deepEqual(pageOf(500, 100, 600), { page: 6, pages: 6 });
  assert.deepEqual(pageOf(0, 100, 80), { page: 1, pages: 1 });
});

test("who downloads it is said for every store", () => {
  for (const source of ["steam", "ubisoft"]) assert.match(whoLine(source, true), /takes over/);
  assert.equal(whoLine("steam", false), "Steam downloads it out of sight.");
  assert.equal(whoLine("epic", false), "Core downloads it itself.");
});

test("every command the pages call is on Core's plugin, in both lists", () => {
  const handlers = read("../../../src-tauri/src/eternal/mod.rs");
  const list = read("../../../src-tauri/src/eternal/build_support.rs");
  const pages = ["./directStores.ts", "./DirectPages.tsx", "./InstallSheet.tsx", "../saves/StoreSaves.tsx"].map(read).join("\n");
  const called = new Set([...pages.matchAll(/(?:call|core)(?:<[^(]*>)?\("([a-z_]+)"/g)].map((match) => match[1]));
  assert.ok(called.size >= 11, [...called].join(", "));
  for (const name of called) {
    assert.match(handlers, new RegExp(`(?:::|\\s)${name}[,\\]]`), name);
    assert.ok(list.includes(`"${name}"`), name);
  }
});

test("the Ubisoft sign-in is never written to his settings file, and Steam's never without its key", () => {
  assert.match(read("../../../src-tauri/src/store.rs"), /#\[serde\(with = "secret", default, skip_serializing\)\]\s+pub(?:\(crate\))? ubisoft_session/);
  assert.match(read("../../../src-tauri/src/aurelia_steam.rs"), /sealed_file\(\)/);
});

test("the phone shows the name the page promises", () => {
  assert.match(read("../../../src-tauri/vendor/aurelia-steam/src/steam_client/client.rs"), /set_device_friendly_name\("Core"/);
  assert.match(read("./DirectPages.tsx"), /It shows there as Core\./);
});

test("a cancelled direct download is written down first, and its files go before its row says so", () => {
  const install = read("../../../src-tauri/src/steam_install.rs");
  const cancel = install.slice(install.indexOf("fn cancel_direct("));
  assert.ok(cancel.indexOf("cancel_asked(id)") < cancel.indexOf("cancel_over_pause(id)"));
  assert.match(install, /direct::gone\(&id\);[^\n]*\n\s+return job\.finish\(&app, &id, "canceled"/);
  assert.doesNotMatch(read("../../../src-tauri/src/eternal/direct_jobs.rs").match(/\nfn clear\([\s\S]*?\n\}/)[0], /thread::spawn/);
});

test("Pause, Resume and Cancel ask the direct download first", () => {
  const lib = read("../../../src-tauri/src/lib.rs");
  assert.match(lib, /async fn cancel_install[^{]*\{\s+if eternal::direct_jobs::pause/);
  assert.match(lib, /direct_jobs::known\(&id\) \{ return eternal::direct_jobs::resume/);
  // Cancel: one in the line ends through its worker, one from before a restart of Core here (eternal/steam_install.rs).
  const cancel = read("../../../src-tauri/src/eternal/steam_install.rs");
  assert.match(cancel, /None if super::direct_jobs::cancel\(app, id\) => return "asked"/);
  assert.match(cancel, /Some\(Route::SteamDirect\) => \{ crate::steam_install::cancel_direct\(id\); return "asked"; \}/);
});
