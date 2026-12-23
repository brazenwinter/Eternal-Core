// Core 2.4.0 (2.3.0 tour): download notices name the game, then say what happened.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { downloadLines, installPhase } from "./downloadRules.ts";

const names = (id) => ({ "steam:945360": "Among Us" })[id];

test("Core's own download notice: the game over one line", () => {
  assert.deepEqual(downloadLines({ text: "Among Us", category: "installs", media: { gameId: "steam:945360", detail: "Download cancelled" } }, names),
    { title: "Among Us", detail: "Download cancelled" });
});

test("Aster's finished download reads the same way", () => {
  assert.deepEqual(downloadLines({ text: "Download complete", message: { key: "Download complete" }, category: "installs",
    media: { gameId: "steam:945360", detail: "Among Us" } }, names), { title: "Among Us", detail: "Download finished" });
});

test("other notices are left as they are", () => {
  assert.equal(downloadLines({ text: "Hi", category: "system", media: { gameId: "steam:945360" } }, names), null);
  assert.equal(downloadLines({ text: "Steam needs you", category: "installs" }, names), null);
});

test("Steam download notices go through downloadNotice, one wording each, cancel says Download cancelled", () => {
  const source = readFileSync(new URL("../devices/steamInstall.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.ok(!/notify\(t\(lines\[index\]/.test(source), "no alternating sentence notices");
  assert.match(source, /"Download cancelled"/);
  assert.ok(!source.includes("is out of Steam's queue"));
});

// Core 2.5.0 (2.4.0 tour, "Download bar should slowly flash during installation portion after download has finished").
const install = (state, done, total, secondary) => ({ kind: "install", state, secondary, progress: { done, total, unit: "bytes" } });

test("every byte down, not installed yet: the install phase, its line from Steam's hold when a game is in the way", () => {
  assert.equal(installPhase(install("running", 1, 2)), null, "still downloading");
  assert.deepEqual(installPhase(install("running", 693574192, 693574192)), { waiting: null }, "reads Installing");
  assert.deepEqual(installPhase(install("processing", 100, 100, "Installing…")), { waiting: null });
  assert.deepEqual(installPhase(install("queued", 5, 5, "Waiting for Persona 3 Reload to close · A to retry")),
    { waiting: "Waiting for Persona 3 Reload to close" });
  assert.deepEqual(installPhase(install("paused", 5, 5, "Waiting for Hades II to close · A to retry")), { waiting: "Waiting for Hades II to close" });
  assert.equal(installPhase(install("paused", 5, 5, "Steam paused downloads · A to retry")), null, "a pause isn't installing");
  assert.equal(installPhase({ kind: "stremio", state: "running", progress: { done: 5, total: 5, unit: "bytes" } }), null);
  assert.equal(installPhase({ kind: "install", state: "running" }), null, "nothing known");
});

test("the bar breathes over 2 s and holds still with reduced motion", () => {
  const css = readFileSync(new URL("../shell/core-activities.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(css, /@keyframes core-install-breathe \{ 0%, 100% \{ opacity: 1; \} 50% \{ opacity: \.45; \} \}/);
  assert.match(css, /animation: core-install-breathe 2s ease-in-out infinite/);
  const reduced = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
  assert.match(reduced, /\[data-installing\] > b \{ animation: none; \}/);
  const model = readFileSync(new URL("./model.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(model, /data-installing=\{phase \? "" : undefined\}/);
});
