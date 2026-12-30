// Run with: node --test src/eternal/shops/shopAddons.test.mjs
// Core 3.5.0 (3.4.0 tour, items 16, 17 and 18): shop search addresses, ads and cookie prompts, and the controller in shops.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const raw = (path) => readFileSync(new URL(path, import.meta.url));
const read = (path) => raw(path).toString("utf8").replace(/\r\n/g, "\n");
const SRC = "../../../src-tauri/src/eternal/";

// Shared with shop_window.rs's a_site_is_its_last_two_labels test.
const SITES = [
  ["www.gamebillet.com", "gamebillet.com"], ["us.gamesplanet.com", "gamesplanet.com"], ["shop.example.co.uk", "example.co.uk"],
  ["www.nuuvem.com.br", "nuuvem.com.br"], ["fanatical.com", "fanatical.com"], ["GamersGate.com.", "gamersgate.com"],
  ["127.0.0.1", "127.0.0.1"], ["", ""],
];

function coreSite() {
  return new Function(`${read(SRC + "shop_site.js")}\nreturn coreSite;`)();
}

test("a page's site follows the same rule as Rust's site_of", () => {
  const site = coreSite();
  for (const [host, want] of SITES) assert.equal(site(host), want, host);
  assert.match(read(SRC + "shop_window.rs"), /\("www\.gamebillet\.com", "gamebillet\.com"\), \("us\.gamesplanet\.com", "gamesplanet\.com"\)/);
});

test("item 16 (4.0.0: item 9): every shop Core knows has a search address, looked through for the game in the shop window", () => {
  const keyshops = read(SRC + "keyshops.rs");
  const homes = keyshops.slice(keyshops.indexOf("const SHOP_HOMES"), keyshops.indexOf("];", keyshops.indexOf("const SHOP_HOMES")));
  const rows = [...homes.matchAll(/\("(\w+)", "[^"]+", "[^"]+", "([^"]+)"\)/g)];
  assert.ok(rows.length >= 16, `${rows.length} shops`);
  for (const [, key, search] of rows) assert.ok(search.includes("{q}") && search.startsWith("https://"), `${key}: ${search}`);
  assert.match(keyshops, /"https:\/\/www\.gamebillet\.com\/search\?q=\{q\}"/);
  // Core 4.0.0 (3.5.0 tour, item 9): the hidden test went; the shop window looks for the game and says when it falls back.
  const check = read(SRC + "shop_check.rs");
  assert.doesNotMatch(check, /WebviewWindowBuilder|status_of|found_script/, "no hidden window any more");
  assert.match(check, /didn't show it, so here's its front page/);
  assert.match(read(SRC + "buy.rs"), /super::shop_window::open_find\(&app, job, visit\)/);
});

test("item 17: autoconsent is DuckDuckGo's file unchanged, refuses by default and ships with its licence", () => {
  // The file as published (LF); a Windows checkout may have turned its line ends into CRLF.
  const text = read("../../../src-tauri/vendor/autoconsent/autoconsent.standalone.js");
  assert.equal(createHash("sha256").update(text, "utf8").digest("hex"), "1936ccf9d8259889a1ad90e9c4a34bb1ec71313eb648b1b7dc671ec96e9e4096");
  assert.match(text, /autoAction: "optOut"/);
  assert.match(read("../../../src-tauri/vendor/autoconsent/LICENSE"), /^Mozilla Public License Version 2\.0/);
  assert.match(read("../../../src-tauri/resources/ShopAddons/uBlock-Origin-Lite-LICENSE.txt"), /GNU GENERAL PUBLIC LICENSE\s+Version 3/);
  const conf = JSON.parse(read("../../../src-tauri/tauri.conf.json"));
  const resources = conf.bundle.resources;
  assert.equal(resources["resources/ShopAddons"], "ShopAddons");
  assert.equal(resources["vendor/autoconsent/LICENSE"], "licenses/autoconsent/LICENSE");
  for (const credits of ["../../../CREDITS.md", "../../../docs/eternal/CREDITS.md"]) {
    const page = read(credits);
    assert.match(page, /uBlock Origin Lite/, credits);
    assert.match(page, /autoconsent/, credits);
  }
  const workflow = read("../../../.github/workflows/build-check.yml");
  assert.match(workflow, /python scripts\/eternal\/fetch_ublock_lite\.py \./);
  const pin = JSON.parse(read("../../../src-tauri/resources/ShopAddons/ublock-lite.json"));
  assert.equal(pin.repo, "uBlockOrigin/uBOL-home");
  assert.match(pin.sha256, /^[0-9a-f]{64}$/, "pinned");
});

// The wrapper with a stand-in for autoconsent, run in a fresh context as a page of `host` (and, inside a frame, of `top`).
function runCookies(host, allowed, top) {
  const wrapper = read(SRC + "shop_cookies.js")
    .replace("/*SITE*/", read(SRC + "shop_site.js"))
    .replace("/*ALLOWED*/", JSON.stringify(allowed))
    .replace("/*BUNDLE*/", "window.ran = true;");
  const window = {};
  const location = { hostname: host, ancestorOrigins: top ? [`https://${top}`] : [] };
  const context = vm.createContext({ window, location, URL });
  vm.runInContext(wrapper, context);
  return window.ran === true;
}

test("item 17: cookie prompts are answered everywhere but on a site he allowed, also inside the prompt's own frame", () => {
  assert.equal(runCookies("www.gamebillet.com", []), true);
  assert.equal(runCookies("www.gamebillet.com", ["gamebillet.com"]), false);
  assert.equal(runCookies("cdn.privacy-mgmt.com", ["gamebillet.com"], "www.gamebillet.com"), false);
  assert.equal(runCookies("cdn.privacy-mgmt.com", ["fanatical.com"], "www.gamebillet.com"), true);
  const rust = read(SRC + "shop_window.rs");
  assert.match(rust, /\.initialization_script_for_all_frames\(cookie_script\(&allowed_sites\)\)/);
  assert.match(rust, /\.browser_extensions_enabled\(true\)/);
  assert.doesNotMatch(read(SRC + "shop_cookies.js"), /optIn/);
});

test("item 18: the ring reaches boxes on top, starts on the main button, lives in the top layer; X has the site switch", () => {
  const js = read(SRC + "shop_window.js");
  assert.match(js, /setAttribute\("popover", "manual"\)/);
  assert.match(js, /showPopover\(\)/);
  assert.match(js, /el\.shadowRoot && el !== host\) yield\* links\(el\.shadowRoot\)/);
  assert.match(js, /document\.elementFromPoint\(x, y\)/);
  // Core 4.0.0: the main button is the shop's own Buy, read by its words (shop_site.js).
  assert.match(js, /const el = p\.buy\[0\] \|\| p\.pay\[0\] \|\| p\.results\[0\]/);
  assert.match(read(SRC + "shop_site.js"), /add to \(cart\|basket\|bag\)/);
  assert.match(js, /Ads and cookie prompts/);
  assert.match(js, /Allowed here/);
  assert.match(js, /tell\(blocking\(\) \? "site:allow" : "site:block"\)/);
  assert.match(js, /page\(event\.key === "BrowserBack" \? -1 : 1\)/);
  assert.match(js, /jump\(event\.key === "AudioVolumeDown" \? -1 : 1\)/);
  assert.doesNotMatch(js, /\u2014/, "no em dashes in Core's words");
  assert.doesNotMatch(js, /\.value\s*=|\.click\(\)|form\.submit|fetch\(/, "never fills, presses or sends anything on the page");
  // The page script parses as the function Rust wraps it in.
  assert.equal(typeof new Function(`return (${js}\n)`)(), "function");
  const rust = read(SRC + "shop_window.rs");
  assert.match(rust, /pub fn back\(hwnd: usize\) -> bool/);
  assert.match(rust, /0xA6 => "page\(-1\)", 0xA7 => "page\(1\)", 0xAE => "jump\(-1\)", 0xAF => "jump\(1\)"/);
  assert.match(read("../../../src-tauri/src/login_window.rs"), /crate::eternal::shop_window::back\(hwnd as usize\)/);
});
