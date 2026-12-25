// Core 3.3.0: drivers are asked about first, and can go again.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { driverAsk, driverFlow, driverStays } from "./driverRules.ts";

test("every driver has its question, and Core Control's own two are only ever taken out", () => {
  for (const id of ["xbox-one", "xbox-360"]) {
    assert.equal(driverAsk(driverFlow("add", id)).adding, true);
    assert.equal(driverAsk(driverFlow("remove", id)).adding, false);
  }
  for (const id of ["hidhide", "vigem"]) {
    assert.equal(driverAsk(driverFlow("add", id)), undefined);
    assert.ok(driverAsk(driverFlow("remove", id)).text.includes("Core's setup brings it back"));
  }
  assert.equal(driverAsk("core:devices:shortcuts"), undefined);
  assert.equal(driverAsk("core:devices:driver:remove:toString"), undefined);
});

test("a driver in use stays, in the page's words and in Rust's", () => {
  const rust = readFileSync(new URL("../../../src-tauri/src/eternal/driver_removal.rs", import.meta.url), "utf8");
  assert.equal(driverStays("hidhide", false, true), undefined);
  assert.equal(driverStays("xbox-360", false, true), undefined);
  for (const words of [driverStays("hidhide", true, false), driverStays("vigem", false, true)]) assert.ok(rust.includes(`"${words}"`), words);
  assert.equal(driverStays("xbox-one", false, true), driverStays("vigem", false, true));
});

test("an update of Core never brings back a driver he took out, and only Core's setup clears the note", () => {
  const setup = readFileSync(new URL("../../../src-tauri/setup/Setup.cs", import.meta.url), "utf8");
  const rust = readFileSync(new URL("../../../src-tauri/src/eternal/driver_removal.rs", import.meta.url), "utf8");
  assert.ok(setup.includes("if (step == null && TakenOut(driver)) continue;"));
  assert.ok(setup.includes("if (step != null) Wanted(driver);"));
  assert.ok(setup.includes('"Without" + driver.Service') && rust.includes('format!("Without{service}")'));
  for (const name of ["HidHide", "ViGEmBus"]) assert.ok(setup.includes(`Service = "${name}"`) && rust.includes(`Some("${name}")`));
  assert.ok(setup.includes("WithSetup = false"));
});
