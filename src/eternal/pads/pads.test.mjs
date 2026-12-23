// Core 2.4.0: which controller is which (one list, read by Rust and the front end), and the SDL and GameInput pins.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { identify, isSteamController, padKind } from "./identify.ts";
import { kindOf } from "../control/menuMap.ts";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8").replace(/\r\n/g, "\n");
const table = JSON.parse(read("src/eternal/pads/kinds.json"));
const pins = JSON.parse(read("src-tauri/external-binaries.json"));

test("every case in the shared list (Rust's pads.rs checks the same cases)", () => {
  assert.ok(table.cases.length >= 10);
  for (const c of table.cases) {
    const who = identify(parseInt(c.vendor, 16), parseInt(c.product, 16), c.name);
    assert.deepEqual([who.kind, who.family], [c.kind, c.family], `${c.name} ${c.vendor}:${c.product}`);
  }
});

test("the 2026 Steam Controller's ids: wired, Bluetooth and both pucks", () => {
  for (const product of [0x1302, 0x1303, 0x1304, 0x1305]) {
    assert.equal(padKind(0x28de, product, ""), "steam2026");
    assert.equal(isSteamController(padKind(0x28de, product, "")), true);
  }
  assert.equal(identify(0x28de, 0x1304, "Steam Controller").label, "Steam Controller");
  assert.equal(padKind(0x28de, 0x11ff, ""), "steam-virtual", "Steam's stand-in is not the controller");
  assert.equal(isSteamController("steam-virtual"), false);
});

test("Core Control's kinds come from the same list; Steam's stand-in is a plain controller there", () => {
  assert.equal(kindOf(0x28de, 0x1304, "Steam Controller"), "steam2026");
  assert.equal(kindOf(0x28de, 0x11ff, "Steam Virtual Gamepad"), "generic");
  assert.equal(kindOf(0x057e, 0x0306, ""), "wiimote");
  const kinds = read("src-tauri/src/eternal/control/model.rs").match(/pub const KINDS: \[&str; \d+\] = \[([^\]]+)\]/)[1];
  for (const kind of Object.keys(table.kinds).filter((k) => k !== "steam-virtual")) assert.match(kinds, new RegExp(`"${kind}"`), kind);
});

test("the three old lists are gone: every screen reads the shared one", () => {
  assert.doesNotMatch(read("src/eternal/control/menuMap.ts"), /0x28de/);
  assert.doesNotMatch(read("src/eternal/devices/controllers.tsx"), /0x1302, 0x1303/);
  assert.match(read("src/eternal/devices/controllers.tsx"), /identify\(c\.vendorId, c\.productId, c\.name\)/);
  assert.match(read("src-tauri/src/eternal/control/model.rs"), /crate::eternal::pads::identify\(vendor, product, name\)/);
  assert.doesNotMatch(read("src-tauri/src/eternal/steam_controller.rs"), /CONTROLLER_PRODUCTS/);
  assert.match(read("src-tauri/src/eternal/pads.rs"), /include_str!\("\.\.\/\.\.\/\.\.\/src\/eternal\/pads\/kinds\.json"\)/);
});

test("SDL3.dll is the pinned SDL 3.4.16 release build, and the setup helper checks the same bytes", () => {
  const pin = pins.sdl3;
  assert.equal(pin.version, "3.4.16");
  assert.match(pin.url, /^https:\/\/github\.com\/libsdl-org\/SDL\/releases\/download\/release-3\.4\.16\//);
  const dll = readFileSync(new URL("src-tauri/resources/SDL3.dll", root));
  assert.equal(createHash("sha256").update(dll).digest("hex"), pin.payload_sha256);
  assert.match(read("src-tauri/src/setup_pad.rs"), new RegExp(`"${pin.payload_sha256.toUpperCase()}"`));
  assert.match(read(".github/workflows/build-check.yml"), /Verify SDL3\.dll against libsdl-org's release/);
});

test("SDL reads the Steam Controller and Xbox pads through GameInput; Valve's stand-in is counted once", () => {
  const guide = read("src-tauri/src/guide.rs");
  assert.match(guide, /hint\(c"SDL_JOYSTICK_HIDAPI_STEAM"\.as_ptr\(\)\.cast\(\), c"1"/);
  assert.match(guide, /hint\(c"SDL_JOYSTICK_GAMEINPUT"\.as_ptr\(\)\.cast\(\), c"1"/);
  assert.match(guide, /second_paths_to_skip/); // Core 2.4.x: the stand-in, and the same controller through another SDL driver
  assert.match(read("src-tauri/src/eternal/pads.rs"), /let mut skip = stand_ins_to_skip\(/);
  assert.match(guide, /report_buttons\(pad\.identity\.steam_controller\(\), buttons\)/);
  assert.match(guide, /change_line\(true, &label, vendor, product, via\)/);
  assert.match(read("src-tauri/src/eternal/capture.rs"), /capture: button down xbox=/);
});

test("Core Control is the default for Steam games: the leftover Steam Controller rule is gone", () => {
  const control = read("src-tauri/src/eternal/control/mod.rs");
  assert.doesNotMatch(control, /steam_controller::state\(\)\.present/);
  assert.doesNotMatch(control, /Some\("Steam Controller in use, until 2\.1\.0"/);
  assert.match(control, /fn usable\(kind: &str, _vendor: u16\) -> bool \{ kind != "wiimote" \}/);
});

test("setup adds Microsoft's GameInput with the pinned package", () => {
  const setup = read("src-tauri/setup/Setup.cs");
  const pin = pins.gameinput;
  assert.ok(setup.includes(`Url = "${pin.url}"`));
  assert.ok(setup.includes(`Sha256 = "${pin.sha256}"`));
  assert.ok(setup.includes(`PackagePart = "/${pin.entry}"`));
  assert.match(setup, /wanted\.Add\(GameInput\);/);
});
