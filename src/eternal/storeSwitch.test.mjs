// Core 3.3.0: Ubisoft and EA are off and hidden whole until their switch is on, and a Steam or Epic game that needs their
// launcher never hears of it. The rule itself, that Rust and the page say the same, and the lines in Aster's files that keep
// it (docs/eternal/UPSTREAM.md, "Ubisoft and EA switched off whole"): a merge that drops one fails here.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { shopHidden, storeHidden, WHOLE_STORES, withoutHidden } from "./storeSwitchRules.ts";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const rust = (path) => read(`src-tauri/src/${path}`);
const off = { steam: true, epic: true, ubisoft: false, ea: false };

test("both are hidden until their own switch is on, and before the settings are read", () => {
  for (const sources of [off, {}, null, undefined]) for (const id of ["ubisoft", "ubisoft:46", "ea", "ea:Origin.OFR.50.0001"]) assert.equal(storeHidden(sources, id), true, id);
  assert.equal(storeHidden({ ...off, ubisoft: true }, "ubisoft:46"), false);
  assert.equal(storeHidden({ ...off, ubisoft: true }, "ea"), true);
});

test("no other store is ever hidden, whatever its switch says", () => {
  const none = { steam: false, epic: false, gog: false, xbox: false, amazon: false, battlenet: false };
  for (const id of ["steam:1222670", "epic:x", "gog:1", "xbox:pfn", "amazon:a", "battlenet:w3", "itch", "custom:ea", "gamepass:9X", "easy"])
    assert.equal(storeHidden(none, id), false, id);
});

test("their downloads leave the page with them, and nothing else does", () => {
  const installs = { "steam:1": 1, "ubisoft:46": 2, "ea:1": 3 };
  assert.deepEqual(withoutHidden(off, installs), { "steam:1": 1 });
  assert.deepEqual(withoutHidden({ ...off, ea: true }, installs), { "steam:1": 1, "ea:1": 3 });
  assert.equal(withoutHidden({ ubisoft: true, ea: true }, installs), null);
  assert.equal(withoutHidden(off, { "steam:1": 1 }), null);
});

test("their own shops leave the prices, under the names Rust gives them", () => {
  assert.deepEqual(["GOG", "Epic", "EA app", "Ubisoft", "Battle.net"].filter((shop) => !shopHidden(off, shop)), ["GOG", "Epic", "Battle.net"]);
  const itad = rust("eternal/itad.rs");
  for (const name of ["EA app", "Ubisoft"]) assert.ok(itad.includes(`"${name}")`), name);
});

test("Rust and the page mean the same stores, both off in a new Core and settled once in an old one", () => {
  const switches = rust("eternal/store_switch.rs");
  const whole = switches.match(/pub const WHOLE: \[&str; \d+\] = \[([^\]]+)\]/)[1].match(/"(\w+)"/g).map((name) => name.slice(1, -1));
  assert.deepEqual(whole, WHOLE_STORES.map(([id]) => id));
  const store = rust("store.rs");
  for (const id of whole) {
    assert.ok(new RegExp(`Sources \\{ steam: true[\\s\\S]*?\\b${id}: false[\\s\\S]*?settled: true \\}`).test(store), id);
    assert.ok(switches.includes(`"${id}" => Some(sources.${id})`), id);
    assert.ok(switches.includes(`    sources.${id} = false;`), id);
  }
  // Missing in the file means "from before 3.3.0": the field's own default, not the struct's.
  assert.match(store, /#\[serde\(default\)\]\n    pub settled: bool,/);
  assert.match(store, /store_switch::at_start\(&mut user\.settings\.sources\);[^\n]*\n\s+let moved = crate::eternal::ubisoft_session::load/, "the switch is known before the sign-in would be read");
  assert.equal(store.match(/store_switch::note\(&user\.settings\.sources\)/g).length, 2, "both saves");
});

// The launcher as the partner of another store's game: these go by the game's folder and the programs on the PC.
const PARTNER = ["launch_clients.rs", "launch_curtain.rs", ...readdirSync(new URL("../../src-tauri/src/launch_curtain", import.meta.url)).filter((name) => name.endsWith(".rs")).map((name) => `launch_curtain/${name}`),
  "launcher.rs", "launcher_windows.rs", "launcher_signals.rs", "launch_arguments.rs", "game_process.rs", "client_lifecycle.rs", "uninstall.rs", "ea_offers.rs",
  "epic_install.rs", "steam_install.rs", "steam_play.rs", "setup_pad.rs", "eternal/steam_install.rs", "eternal/warp.rs", "eternal/warp_launchers.rs",
  "eternal/launch_skip.rs", "eternal/first_frame.rs", "eternal/resume.rs", "eternal/quiet_close.rs", "eternal/app_close.rs", "eternal/start_times.rs"];

test("a Steam or Epic game that needs the EA app or Ubisoft Connect never asks the switch", () => {
  for (const file of PARTNER) {
    const code = rust(file).split("\n").filter((line) => !line.trim().startsWith("//")).join("\n").split("\n#[cfg(test)]\nmod tests")[0];
    assert.doesNotMatch(code, /store_switch|\bsources\.(?:ubisoft|ea)\b/, file);
  }
  // The launcher closes after the game whatever store it is of, by its program's name.
  const warp = rust("eternal/warp.rs");
  for (const program of ["EADesktop.exe", "upc.exe", "UbisoftConnect.exe"]) assert.ok(warp.includes(`"${program}"`), program);
  // What says "this Steam game brings Ubisoft Connect, or the EA app" looks in the game's own folder.
  const clients = rust("launch_clients.rs");
  for (const file of ["UbisoftConnectInstaller.exe", "upc_r2_loader64.dll", "EAappInstaller_installScript.vdf"]) assert.ok(clients.includes(file), file);
});

test("every gate is there", () => {
  const gates = {
    "src-tauri/src/lib.rs": ["store_switch::hidden(&user.settings.sources, &game.source)", "store_switch::shows(&event.progress.id)", "store_switch::after_save(&app)"],
    "src-tauri/src/store.rs": ["cache.library.retain(|game| !crate::eternal::store_switch::hidden("],
    "src-tauri/src/library/watch.rs": ["store_switch::shows(store)", "|| before != switched"],
    "src-tauri/src/connected_catalogs.rs": ["store_switch::shows(self.provider())"],
    "src-tauri/src/external_stores.rs": ['store_switch::shows("ubisoft")'],
    "src-tauri/src/external_installs.rs": ["store_switch::shows(id)"],
    "src-tauri/src/store_managed_updates.rs": ["store_switch::shows(name)"],
    "src-tauri/src/store_game_operations.rs": ["store_switch::shows(id) &&"],
    "src-tauri/src/aster_backup.rs": ["store_switch::restored("],
    "src-tauri/src/eternal/backup.rs": ["store_switch::restored("],
    "src-tauri/src/eternal/settings_recovery.rs": ["store_switch::restored("],
    "src-tauri/src/eternal/direct_downloads.rs": ['shows("ubisoft") && with(', "store_switch::shows(name)", "stores.ubisoft = StoreState::default()"],
    "src-tauri/src/eternal/ubisoft_session.rs": ["if !shown && held.is_empty() { return false; }"],
    "src-tauri/src/eternal/exclusives.rs": ['id == "ea" && !ea_on'],
    "src/views/Settings.tsx": ["EXTERNAL_STORES.filter(({ id }) => !storeHidden(settings.sources, id))", "...storeSwitchRows(", '&& !storeHidden(settings?.sources, "ea")'],
    "src/views/Setup.tsx": ["!storeHidden(sources, store)", '&& !storeHidden(sources, "ea")'],
    "src/store.ts": ["storeHidden(get().settings?.sources, progress.id)"],
    "src/eternal/settingsRows.ts": ['!storeHidden(useStore.getState().settings?.sources, "ubisoft")'],
    "src/eternal/storefront/data.ts": ["!shopHidden(", "import { shopHidden }"],
  };
  for (const [file, lines] of Object.entries(gates)) for (const line of lines) assert.ok(read(file).includes(line), `${file}: ${line}`);
});

test("Setup's stores all come from the list without the ones that are off", () => {
  const setup = read("src/views/Setup.tsx");
  assert.equal(setup.match(/\bSTORES\.map/g).length, 1, "only the row counts read the whole list");
});
