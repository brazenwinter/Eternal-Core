// Core 2.3.0 (2.2.0 tour, downloads stuck on "Starting download…"): a Steam row always says why it waits, with A to
// retry, and offers Settings' own Steam sign-in when that is what's missing. Source checks (the modules import i18n).
// Core 2.4.0 (2.3.0 tour, "stuck on starting (this is getting ridiculous)"): every step has its own words, a row that
// stays the same for 20 s offers A to check why, Cancel says what Steam really did, and nothing calls downloads fixed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { cancelEnd, isStale, rowPress, STALE_MS } from "../downloads/rules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const phase = read("./steamPhase.ts");
const install = read("./steamInstall.ts");
const util = read("../../util.ts");
const check = read("../downloads/DownloadsCheck.tsx");
const checkState = read("../downloads/check.ts");

test("every hold reason has its own words, each with A to retry", () => {
  for (const line of ["Waiting for {game} to close · A to retry", "Steam paused downloads · A to retry", "Disk full · A to retry",
    "Steam stopped it: {reason} · A to retry"]) assert.ok(phase.includes(line), line);
  assert.ok(phase.includes("Restarting Steam quietly to start this download"));
  assert.ok(phase.includes("Sign in to Steam in Settings · A"));
});

test("2.4.0: every step Rust sends has its own words, and 2.3.0's catch-all is gone", () => {
  for (const line of ["Checking Steam…", "Asking Steam on this PC…", "Steam accepted it, waiting for this PC's Steam", "Trying Steam's own queue…",
    "Steam has it, waiting for it to start", "Waiting for {game} to close · A closes it and starts", "Couldn't start: {reason} · A to try again",
    "{line} · A to check why"]) assert.ok(phase.includes(line), line);
  assert.ok(!phase.includes('t("Starting download…")'), "no catch-all");
  // A pass Steam refused reads as refused, never as a sign-in that ran out.
  assert.ok(phase.includes('case "refused": return t("Steam refused Core\'s sign-in")'));
  assert.ok(!/ran out/.test(phase));
});

test("a held or stopped row is pressable: A tries again; sign_in opens Settings' own sign-in", () => {
  const now = 1_000_000;
  for (const held of ["held", "stopped", "no_answer"]) assert.equal(rowPress({ phase: held, at: now }, now), "retry");
  assert.equal(rowPress({ phase: "sign_in", at: now }, now), "sign_in");
  assert.equal(rowPress({ phase: "needs_you", at: now }, now), "open");
  assert.equal(rowPress({ phase: "blocked", at: now }, now), "clear");
  assert.equal(rowPress({ phase: "queued", ahead: 2, at: now }, now), "start");
  assert.ok(install.includes('store.openSignIn("steam")'));
});

test("after 20 s without change a waiting row offers A to check why, and not before", () => {
  const at = 5_000_000;
  for (const waiting of ["starting", "asking", "accepted", "app", "taken", "restarting", "steam"]) {
    assert.equal(rowPress({ phase: waiting, at }, at + STALE_MS - 1), undefined, waiting);
    assert.equal(rowPress({ phase: waiting, at }, at + STALE_MS), "check", waiting);
  }
  // A row with no step of Core's (Steam's record says pending): from when it was first seen.
  assert.equal(isStale(undefined, at + STALE_MS, at), true);
  assert.equal(isStale(undefined, at + 1000, at), false);
  assert.equal(isStale(undefined, at + STALE_MS), false);
  // Steps with a press of their own keep it.
  assert.equal(rowPress({ phase: "blocked", at }, at + 60_000), "clear");
  assert.equal(rowPress({ phase: "needs_you", at }, at + 60_000), "open");
  // The same step said again keeps its time (steamPhase.ts), so 20 s means 20 s without change.
  assert.match(phase, /const at = same \? before\.at : Date\.now\(\);/);
});

test("Cancel removes the row with what Steam really did", () => {
  assert.deepEqual(cancelEnd("never"), { drop: true, say: "never" });
  assert.deepEqual(cancelEnd("removed"), { drop: true, say: "removed" });
  assert.deepEqual(cancelEnd("kept"), { drop: false, say: "kept" });
  assert.equal(cancelEnd("unknown").drop, true);
  assert.equal(cancelEnd("anything else").drop, true);
  // 2.4.0 merge: one wording per kind (pages slice); the game's name is the notice's title.
  assert.ok(install.includes('never: "Download cancelled · Steam never had it"'));
  assert.ok(install.includes('removed: "Download cancelled"'));
  // 2.3.0's line said "out of Steam's queue" for a game Steam never listed.
  assert.ok(!install.includes("is out of Steam's queue"));
});

test("Steam's own pause says why, not only \"Install paused\"", () => {
  assert.match(util, /case "paused":\n\s+return steamHoldLabel\(p\.id, p\) \?\?/);
});

test("the row keeps Rust's reason and words for a hold, and the game in the way of a restart", () => {
  assert.match(install, /case "held":[\s\S]{0,300}setSteamPhase\(id, \{ phase, reason: payload\.reason \?\? "error", detail: payload\.detail, game: payload\.game \}\)/);
  assert.match(install, /case "blocked":[\s\S]{0,200}setSteamPhase\(id, \{ phase, detail: payload\.detail, game: payload\.game \}\)/);
  // Closing it is his press, closing fully, quietly; Steam never comes forward for it.
  assert.match(install, /closeGame\(blocker\.game!, \{ fully: true, quiet: true \}\)/);
});

test("the Downloads check only reads until a Try, and only Steam's own figures call it downloading", () => {
  assert.ok(check.includes("Read only until you press Try. No sign-in is ever shown or logged."));
  for (const label of ["Try Remote Downloads", "Try Steam's queue", "Try quiet restart"]) assert.ok(check.includes(label), label);
  assert.ok(checkState.includes('export const DOWNLOADING_LINE = "Steam is downloading it";'));
  // The ticked line comes from Rust's own verdict (`downloading`), never from the front end.
  assert.match(check, /tried\.downloading \? t\(DOWNLOADING_LINE\) : tried\.line/);
  // A Try waits for his press: none runs on open.
  assert.ok(!/useEffect\([^)]*tryRoute/.test(check));
});

// Core 2.5.0 (2.4.0 tour: installs stuck on "installing"; Aragami showed Play in Steam while Core said installing).
test("2.5.0: installing is said only while Steam installs; downloaded, held by a suspended game and Steam closed say so", () => {
  for (const line of ["Downloaded, waiting for Steam", "Downloaded, waiting for Steam · A asks it again",
    "Waiting for {game} to close · A closes it and finishes installing", "Steam is closed · A starts it quietly to finish"]) {
    assert.ok(phase.includes(line), line);
  }
  // The row's bytes reach the words: every byte down with no step of Core's reads Downloaded, not "Steam has it".
  assert.match(util, /steamPhaseLabel\(p\.id, p\)/);
  assert.match(phase, /if \(!step && allDown\(bytes\)\) return waiting\(t\("Downloaded, waiting for Steam"\)\)/);
  // Rust's new steps reach the row; "installed" clears Core's words.
  assert.match(install, /case "downloaded": case "steam_closed":/);
  assert.match(install, /case "installed":\n[^\n]*\n\s+setSteamPhase\(id, null\)/);
  // Nothing about installs calls them fixed.
  for (const text of [phase, install]) assert.ok(!/\bfixed\b/i.test(text.replace(/\/\/.*$/gm, "")), "no \"fixed\" in what the row says");
});

test("2.5.0: A on a game in the way of the install closes it (his press); downloaded and Steam closed ask again", () => {
  const now = 1_000_000;
  assert.equal(rowPress({ phase: "held", at: now, game: "steam:2161700" }, now), "clear");
  assert.equal(rowPress({ phase: "held", at: now }, now), "retry", "a hold with no game Core knows still retries");
  assert.equal(rowPress({ phase: "downloaded", at: now }, now + 60_000), "retry");
  assert.equal(rowPress({ phase: "steam_closed", at: now }, now + 60_000), "retry");
  assert.ok(install.includes("Closing {game}. {name} finishes installing once it's gone."));
});

test("2.5.0: download steps reach aster.log, not the browser's console", () => {
  const afterBuy = read("../storefront/afterBuy.ts");
  for (const [name, text] of [["steamInstall.ts", install], ["check.ts", checkState], ["afterBuy.ts", afterBuy]]) {
    assert.ok(!/console\.(info|warn|log)\(/.test(text), `${name} logs through coreLog`);
    assert.ok(text.includes("coreLog("), name);
  }
  const log = read("../downloads/log.ts");
  assert.match(log, /api\.log\(level, line\)/);
});
