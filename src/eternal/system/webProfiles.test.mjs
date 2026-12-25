// Core 2.4.0: no sign-out may clear the main window's browser storage (the 2.3.0 "reset": signing out of Steam
// cleared the main WebView2 profile, and with it "Setup is finished"). Sign-in and store windows each run in a
// profile of their own (src-tauri/src/eternal/web_profiles.rs); only Core's page and its overlay windows, which
// draw Core's own pages and must share its storage, may use the main profile.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const RUST = "src-tauri/src";
const read = (file) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");

function rustFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...rustFiles(path));
    else if (name.endsWith(".rs")) out.push(path);
  }
  return out;
}

const files = rustFiles(RUST).map((path) => ({ path: relative(RUST, path).replace(/\\/g, "/"), text: read(path) }));
// Comments, test modules and assertions don't open windows.
const code = (text) => text.replace(/\n#\[cfg\(test\)\]\nmod tests \{[\s\S]*?\n\}(?=\n|$)/g, "\n").split("\n") // 3.3.0: wherever the module sits
  .filter((line) => !line.trim().startsWith("//") && !/assert\w*!/.test(line)).join("\n");

// The main window and the overlay windows that draw Core's own pages. Adding a file here needs a reason: it must
// be a window that shows Core's own page, never a sign-in, a store or any site.
const MAY_USE_MAIN = new Set([
  "lib.rs",
  "paths.rs",
  "notice_overlay.rs",
  "app_hints.rs",
  "external_keyboard.rs",
  "eternal/capture.rs",
  "eternal/pip.rs",
  "eternal/perf_overlay.rs",
  "eternal/mic.rs", // Core 2.5.0: the mic-off badge over games (index.html?overlay=core-mic), Core's own page
  "eternal/ingame/dial.rs", // Core 3.0.0: the stick shortcuts' dial over games (index.html?overlay=core-ingame), Core's own page
  "eternal/control/hud.rs", // Core 3.0.0: Jarvis, the radial menu and set names over a game (index.html?overlay=core-hud), Core's own page
  "eternal/dock.rs", // Core 3.3.0 (S3): the dock on the monitor (index.html?overlay=core-dock), Core's own page
]);

test("nothing that clears browsing data can touch the main window's profile", () => {
  const clearing = files.filter((file) => /clear_all_browsing_data|ClearBrowsingData/.test(code(file.text)));
  assert.ok(clearing.length > 0, "expected the sign-out code to be found");
  for (const file of clearing) {
    assert.doesNotMatch(code(file.text), /main_webview\s*\(|MAIN_WEBVIEW/, `${file.path} clears browsing data and names the main profile`);
  }
});

test("Steam's sign-out clears only Steam's own profile", () => {
  const flow = code(files.find((file) => file.path === "steam_account_flow.rs").text);
  const signOut = flow.slice(flow.indexOf("pub async fn steam_sign_out"));
  const body = signOut.slice(0, signOut.indexOf("\n}\n"));
  assert.match(body, /web_profiles::clear_after_sign_out\(app, "Steam", crate::eternal::web_profiles::STEAM/);
  assert.doesNotMatch(body, /main_webview|clear_all_browsing_data/);
});

test("only Core's own windows use the main profile", () => {
  const users = files.filter((file) => /main_webview\s*\(/.test(code(file.text))).map((file) => file.path);
  for (const path of users) assert.ok(MAY_USE_MAIN.has(path), `${path} opens a window in the main window's profile`);
});

test("every sign-in and store window names a profile of its own", () => {
  const own = {
    "steam_account_web.rs": "STEAM",
    "eternal/steam_web_read.rs": "STEAM",
    "eternal/store_window.rs": "STEAM",
    "eternal/forge/nexus.rs": "NEXUS",
    "accounts.rs": "XBOX",
    "ubisoft_direct/signin.rs": "UBISOFT", // Core 3.3.0
    "artwork_account.rs": "ARTWORK",
    "amazon_signin.rs": "AMAZON",
    "external_stores.rs": "GOG",
    "epic_signin.rs": "EPIC",
  };
  for (const [path, name] of Object.entries(own)) {
    const text = code(files.find((file) => file.path === path).text);
    assert.match(text, new RegExp(`web_profiles::profile\\(crate::eternal::web_profiles::${name}\\)`), `${path} should use ${name}`);
  }
  const profiles = code(files.find((file) => file.path === "eternal/web_profiles.rs").text);
  const values = [...profiles.matchAll(/pub const \w+: &str = "([^"]+)";/g)].map((match) => match[1]);
  assert.equal(new Set(values).size, values.length, "two services share a profile");
  assert.ok(!values.includes("main"));
});

test("every sign-out is logged without anything secret", () => {
  const profiles = code(files.find((file) => file.path === "eternal/web_profiles.rs").text);
  assert.match(profiles, /\[core:account\] signed out of \{service\}; cleared its own storage only/);
  assert.doesNotMatch(profiles, /log::\w+\(&format!\([^)]*(token|cookie|url)/i);
});
