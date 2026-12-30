// Core 4.0.0 (play slice): the pieces are wired where the page contract and the plugin want them. Run with:
// node --test src/eternal/achievements/playWiring.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const rust = (path) => read(`../../../src-tauri/src/${path}`);

test("the new commands are on the eternal plugin and in its permissions", () => {
  for (const command of ["core_forza_listen", "core_forza_stop", "core_forza_state", "core_forza_gate", "core_missable_progression", "core_button_names"]) {
    assert.match(rust("eternal/mod.rs"), new RegExp(`::${command}[,\\]]`), command);
    assert.match(rust("eternal/build_support.rs"), new RegExp(`"${command}"`), command);
  }
  assert.doesNotMatch(rust("lib.rs"), /core_forza|core_missable|core_button_names/, "never in lib.rs's own list");
});

test("the three pages are registered with their ids, marks, channels and order", () => {
  const index = read("../screens/dock/pages/index.ts");
  for (const page of ["achievementsPage", "controllerPage", "gaugesPage"]) assert.match(index, new RegExp(`^  ${page},$`, "m"), page);
  const pages = { Achievements: ["achievements", "core-dock-achievements", 30], Controller: ["controller", "core-dock-controller", 50], Gauges: ["gauges", "core-dock-gauges", 60] };
  for (const [file, [id, channel, order]] of Object.entries(pages)) {
    const text = read(`../screens/dock/pages/${file}.tsx`);
    assert.match(text, new RegExp(`id: "${id}"`));
    assert.match(text, new RegExp(`channel: "${channel}"`));
    assert.match(text, new RegExp(`order: ${order}`));
    assert.doesNotMatch(text, /@tauri-apps|coreApi/, `${file} calls nothing in Tauri: the monitor's window only listens`);
  }
  assert.match(read("../screens/dock/feeders.ts"), /^  startPlayFeeder,$/m);
});

test("the gauges go straight to the monitor's window, at most 15 a second, from 127.0.0.1 only", () => {
  const forza = rust("eternal/forza.rs");
  assert.match(forza, /const DOCK: &str = "core-dock";/);
  assert.match(forza, /const CHANNEL: &str = "core-dock-gauges";/);
  assert.match(forza, /pub const PER_SECOND: u32 = 15;/);
  assert.match(forza, /UdpSocket::bind\(\(Ipv4Addr::LOCALHOST, port\)\)/);
  assert.doesNotMatch(forza, /emit_to\("main", "core-dock-gauges"/, "the main window never gets the numbers");
});

test("the contract file is the one every slice shares, unchanged", () => {
  const contract = read("../screens/dock/pages/contract.ts");
  assert.match(contract, /^\/\/ Core 4\.0\.0: the contract between the monitor's page host/);
  assert.match(contract, /export const DOCK_ACTION_EVENT = "core-dock-action";\n$/);
});
