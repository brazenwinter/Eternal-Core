// Core 3.0.0 (review M6): errors say what happened and why, offer one fix, and reach the log without secrets.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { actionLine, problemLogLine, problemText, scrubDetail, sentence, UNKNOWN_WHY } from "./problemRules.ts";

test("a problem reads as what happened, then why, as two plain sentences", () => {
  assert.equal(problemText({ what: "the change to Speed dial wasn't saved", why: "Core couldn't write its settings file just now" }),
    "The change to Speed dial wasn't saved. Core couldn't write its settings file just now.");
  assert.equal(problemText({ what: "Picture in picture didn't open." }), `Picture in picture didn't open. ${UNKNOWN_WHY}.`,
    "with no reason, it says so and points at the log instead of guessing");
  assert.equal(sentence("Done!"), "Done!");
  assert.ok(!problemText({ what: "a \u2014 b", why: "c \u2013 d" }).match(/[\u2013\u2014]/), "no em or en dashes in what he reads");
  assert.ok(problemText({ what: "x".repeat(400) }).length <= 220);
});

test("the fix is one short label, and none means none", () => {
  assert.equal(actionLine("  Try   again "), "Try again");
  assert.equal(actionLine(""), undefined);
  assert.equal(actionLine(undefined), undefined);
});

test("raw error text reaches the log only, without queries, tokens, keys or cookies", () => {
  const raw = scrubDetail(new Error("GET https://store.steampowered.com/api/x?access_token=abc123&l=en failed; token=zzz; api_key: \"k9\" cookie=c1"));
  assert.ok(raw.includes("https://store.steampowered.com/api/x"), raw);
  for (const secret of ["abc123", "zzz", "k9", "c1", "?access_token"]) assert.ok(!raw.includes(secret), `${secret} in ${raw}`);
  assert.equal(scrubDetail(undefined), "");
  assert.equal(scrubDetail({ code: 5 }), '{"code":5}');
  assert.ok(scrubDetail("y".repeat(900)).length <= 400);
});

test("the log line carries the area, the words, the fix and the scrubbed detail", () => {
  const line = problemLogLine("settings", { what: "the change wasn't saved", why: "disk full", actionLabel: "Try again" }, "os error 112 key=secret");
  assert.equal(line, "[core:settings] The change wasn't saved. Disk full. Fix: Try again. detail: os error 112 key=(withheld)");
  assert.ok(problemLogLine("Bad Area!", { what: "x" }).startsWith("[core:notice] "), "an odd area falls back to notice");
});

test("problem notices are kept in Activities and A runs their fix", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(read("../shell/notices.ts"), /CORE_KEPT_BRANDS = \[[^\]]*"problem"/);
  assert.match(read("../activities/model.tsx"), /runProblemAction\(entry\.notice\)/);
  assert.match(read("../../notifications.ts"), /logShownNotice\(entry\)/, "every warning notice he sees reaches aster.log");
});

test("Core's own code no longer says the vague lines the 2.5.0 review listed", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  for (const file of ["../game/GameSettingsPage.tsx", "../music/speedDial.ts", "../controlCenter/resumeBridge.tsx", "../perf/state.ts", "../controlCenter/perfTiles.tsx"]) {
    assert.ok(!read(file).includes('"Could not save settings"'), file);
  }
  assert.ok(!read("../media/pipPlayer.ts").includes("Picture in picture didn't open.\""));
  assert.ok(!read("../forge/background.ts").includes('"something went wrong"'));
  assert.ok(!/toast\(String\(error\)/.test(read("../media/capture.ts") + read("../controlCenter/perfTiles.tsx")), "no raw error text in a toast");
});

test("3.4.0 (N0476): headers, bearer values and JSON secrets are withheld", () => {
  const header = scrubDetail("request failed: Authorization: Bearer abc.def; next");
  assert.ok(!header.includes("abc.def"), header);
  const cookie = scrubDetail("Cookie: A=1; B=2; C=3");
  assert.ok(!/B=2|C=3/.test(cookie), cookie);
  const json = scrubDetail({ token: "s3cr3t", user: "vonn" });
  assert.ok(!json.includes("s3cr3t"), json);
  assert.ok(json.includes("vonn"));
  assert.ok(!scrubDetail("bearer qwerty123").includes("qwerty123"));
});
