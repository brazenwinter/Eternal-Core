// Core 3.3.0 (his 3.2.0 tour I3): Close fully on a suspended game, and what it must never lose.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const api = read("./api.ts");
const rust = read("../../../src-tauri/src/eternal/resume.rs");
const quiet = read("../../../src-tauri/src/eternal/quiet_close.rs");

test("a PC game ends frozen; an emulated one wakes and closes, so its save gets written", () => {
  assert.match(api, /const endsFrozen = [^\n]*!!game && !isEmulatedGame\(game\)/);
  assert.match(api, /if \(endsFrozen\(gameById\(id\)\)\) \{\n\s+await core\("resume_force_close", \{ id \}\);/);
  // Core 3.4.0 (code check 36): the close's own refusal is kept (refused), so a failed close is never called closed.
  assert.match(api, /\} else \{\n[^\n]*\n\s+refused = \(await closeRunning\(id\)\) === false;/);
});

test("a suspended game that isn't among the running ones is asked to close, not only woken", () => {
  const launcher = read("../../../src-tauri/src/launcher.rs");
  const close = launcher.slice(launcher.indexOf("pub fn close(app"), launcher.indexOf("pub(crate) fn close_recognized_games_for_exit"));
  assert.ok(close.indexOf("resume::close_unlisted(app, id)") >= 0 && close.indexOf("resume::close_unlisted") < close.indexOf("resume::before_close"));
  const body = rust.slice(rust.indexOf("pub fn close_unlisted"), rust.indexOf("pub fn force_close"));
  assert.match(body, /thaw_entry\(app, &entry\);\n\s+platform::ask_to_close\(&entry\.processes\);/);
  assert.match(api, /const failed = !forced && \(refused \|\| isSuspended\(id\) \|\|/, "suspended again: never said to be closed");
});

test("ended frozen: the mute goes first, and a game Windows won't end stays in Quick Resume", () => {
  const body = rust.slice(rust.indexOf("pub fn force_close"), rust.indexOf("/// Closes a suspended game giving it time to save"));
  const at = (text) => { const found = body.indexOf(text); assert.ok(found >= 0, text); return found; };
  assert.ok(at("platform::unmute(pid)") < at("platform::kill(*process)"), "Windows keeps a program's mute for its next start");
  assert.ok(at("return Err(format!(\"Windows didn't let Core end") < at("state.games.retain"), "refused: still listed, so the usual close can wake it");
  assert.match(read("../saves/api.ts"), /if \(!\(await forceCloseGame\(id\)\)\) return false;/);
});

test("a game woken to close keeps its windows visible (off screen), and gets them back when the close fails", () => {
  assert.doesNotMatch(quiet, /ShowWindowAsync\(|SW_HIDE/, "a hidden window is never asked to close");
  assert.match(quiet, /if !ended \{\n\s+let back = away\.iter\(\)\.filter\(\|window\| platform::move_back\(window\)\)/);
  assert.match(read("../../../src-tauri/src/launcher.rs"), /if closed\.is_err\(\) \{ crate::eternal::quiet_close::failed\(\); \}/);
});
