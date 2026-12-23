// Core 2.5.0 (the 2.4.0 review, "Before the Aster merge"): Aster 1.1 drops Steam purchases from its own Steam tab, so the
// Store is Core's own route and its Buy hangs off one marked line in Aster's game page. This is the merge's check (run with
// the sorting gate's build, like every node test): after merging an Aster release, a Steam store game must still show
// Core's Buy, the Store tab must still be Core's, and Buy must still open Core's window, never Big Picture.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { coreStoreTabs, ETERNAL_TABS, storeViewFor } from "../tabs.ts";
import { storeActionFor } from "./storeRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const code = (text) => text.split("\n").filter((line) => !line.trim().startsWith("//")).join("\n");

test("a Steam store game still shows Buy on Aster's game page", () => {
  const details = code(read("../../views/Details.tsx"));
  const actions = details.slice(details.indexOf("function actionsFor("));
  const hook = actions.indexOf("if (isSteamStoreGame(game)) return coreStoreActions(game);");
  assert.ok(hook > 0, "Aster's actionsFor must hand a Steam store game to coreStoreActions");
  // Only the RomM line may come before it: nothing of Aster's may answer for a Steam store game first.
  const before = actions.slice(0, hook);
  assert.doesNotMatch(before, /return \[|label: t\("Buy"\)|openSteamStore|steam:\/\/store/, "something answers before Core's Buy");
  assert.match(details, /import \{[^}]*coreStoreActions[^}]*\} from "\.\.\/eternal\/storefront\/details"/);
  // The price stats replace the Prices box.
  assert.match(details, /isSteamStoreGame\(game\) \? <CoreStoreStats /);
  assert.doesNotMatch(details, /StorePriceCard/);
});

test("Core's store buttons: Buy (Get when free) first, through Core's Buy sheet", () => {
  const store = code(read("./details.tsx"));
  assert.match(store, /isStoreItem\(game\) && game\.source === "steam" && !!game\.steamAppId/);
  assert.match(store, /\{ id: "store", label: get \? t\("Get"\) : low \? t\("Buy · from \{price\}", \{ price: low\.price \}\) : t\("Buy"\), primary: true/);
  assert.match(store, /run: \(\) => openBuy\(game\)/);
  assert.match(store, /id: "dlc", label: t\("DLC"\), icon: DLC_ICON, run: \(\) => openCoreGamePage\("dlc", game\)/);
  assert.equal(storeActionFor({ price: "$4.99" }), "buy");
  assert.equal(storeActionFor({ price: "Free" }), "get");
});

test("the Store is Core's own tab, and Aster's three store tabs give way to it", () => {
  assert.ok(ETERNAL_TABS.some((tab) => tab.id === "store"));
  const tabs = ["home", "steam", "xboxstore", "gamepass", "store", "settings"].map((id) => ({ id }));
  assert.deepEqual(coreStoreTabs(tabs, false).map((tab) => tab.id), ["home", "store", "settings"]);
  assert.deepEqual(coreStoreTabs(tabs, true).map((tab) => tab.id), ["home", "steam", "xboxstore", "gamepass", "settings"]);
  assert.deepEqual(storeViewFor("gamepass", false), { view: "store", store: "xbox" });
  assert.equal(storeViewFor("steam", true), null);
  const views = code(read("../CoreViews.tsx"));
  assert.match(views, /selected=\{view === "store"\}/);
  assert.match(views, /useStoreRoute\(\)/);
  assert.match(code(read("../../aster.ts")), /return coreStoreTabs\(tabs, prefs\?\.eternal\?\.asterMode\)/);
});

test("Buy opens Core's own store window, never Big Picture, and the after-buy check reads the store's list", () => {
  const buy = code(read("../../../src-tauri/src/eternal/buy.rs"));
  assert.doesNotMatch(buy, /bigpicture|Big Picture'|open\/bigpicture/i);
  assert.match(buy, /store_window::open_target\(&app, target\)/);
  const after = code(read("./afterBuy.ts"));
  assert.match(after, /"store_owned_now"/);
  assert.doesNotMatch(after, /"steam_owns"/);
  assert.doesNotMatch(after, /console\.(info|log)/, "after-buy steps go to aster.log, not the console");
  const sheet = code(read("./BuySheet.tsx"));
  assert.match(code(read("./storeRules.ts")), /Pay on Steam's page\. Core adds it and starts the download\./);
  assert.doesNotMatch(sheet, /land back in Core/);
});
