// Core 2.3.0 (2.2.0 tour, downloads stuck on "Starting download…"): a Steam row always says why it waits, with A to
// retry, and offers Settings' own Steam sign-in when that is what's missing. Source checks (the modules import i18n).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const phase = read("./steamPhase.ts");
const install = read("./steamInstall.ts");
const util = read("../../util.ts");

test("every hold reason has its own words, each with A to retry", () => {
  for (const line of ["Waiting for {game} to close · A to retry", "Steam paused downloads · A to retry", "Disk full · A to retry",
    "Steam stopped it: {reason} · A to retry"]) assert.ok(phase.includes(line), line);
  assert.ok(phase.includes("Restarting Steam quietly to start this download"));
  assert.ok(phase.includes("Sign in to Steam in Settings · A"));
});

test("a held row is pressable: A tries again; sign_in opens Settings' own sign-in", () => {
  assert.match(phase, /step\?\.phase === "no_answer" \|\| step\?\.phase === "held"\) return "retry"/);
  assert.match(phase, /step\?\.phase === "sign_in"\) return "sign_in"/);
  assert.ok(install.includes('store.openSignIn("steam")'));
});

test("Steam's own pause says why, not only \"Install paused\"", () => {
  assert.match(util, /case "paused":\n\s+return steamHoldLabel\(p\.id\) \?\?/);
});

test("the row keeps Rust's reason and words for a hold", () => {
  assert.match(install, /case "held":[\s\S]{0,200}setSteamPhase\(id, \{ phase, reason: payload\.reason \?\? "error", detail: payload\.detail \}\)/);
});
