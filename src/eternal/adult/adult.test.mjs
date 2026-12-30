// Core 3.5.0 (tour item 2, drawing 61 T34Adult): adult games. Pure rules imported, the wiring read as text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { adultWhy, whichValue, whyLine, withoutAdult, inLibraryView, covered, steamPrivacyPlan, steamPrivacyAfter, friendsPlan,
  friendsFailed, failedContext, sameRommGame, NEUTRAL, CALL_WORDS, FAILED_WORDS } from "./adultRules.ts";
import { segStep, segGroup } from "./segmentRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const src = (path) => read(`../../${path}`);
const rust = (path) => read(`../../../src-tauri/src/${path}`);

test("his mark wins, then a sure source, then unsure (treated as adult)", () => {
  const found = { a: { found: "sure", from: "steam" }, b: { found: "unsure", from: "steam" } };
  assert.deepEqual(adultWhy("a", {}, found), { adult: true, by: "found", from: "steam" });
  assert.deepEqual(adultWhy("b", {}, found), { adult: true, by: "unsure", from: "steam" });
  assert.deepEqual(adultWhy("a", { a: false }, found), { adult: false, by: "you" });
  assert.deepEqual(adultWhy("c", { c: true }, found), { adult: true, by: "you" });
  assert.deepEqual(adultWhy("d", {}, found), { adult: false, by: null });
  assert.equal(whyLine(adultWhy("a", {}, found)), "Found by its rating");
});

test("Which games reads like the drawing: 6, 2 by you", () => {
  const whys = [...Array(4)].map(() => ({ adult: true, by: "found" })).concat([{ adult: true, by: "you" }, { adult: true, by: "you" }, { adult: false, by: "you" }]);
  assert.equal(whichValue(whys).value, "6, 2 by you");
  assert.equal(whichValue([]).value, "None");
  assert.equal(whichValue([{ adult: true, by: "unsure" }]).value, "1, 1 to check");
});

test("the three looks: Hide leaves library views, Cover and Hide cover, the rules hold in all three", () => {
  assert.equal(inLibraryView(true, "show"), true);
  assert.equal(inLibraryView(true, "cover"), true);
  assert.equal(inLibraryView(true, "hide"), false);
  assert.equal(inLibraryView(false, "hide"), true);
  assert.equal(covered(true, "show"), false);
  assert.equal(covered(true, "cover"), true);
  assert.equal(covered(true, "hide"), true);
  assert.deepEqual(withoutAdult(["x", "y"], (id) => id === "x"), ["y"]);
  assert.equal(NEUTRAL, "an adult game");
});

test("Steam privacy: new ones made private, only Core's own undone", () => {
  assert.deepEqual(steamPrivacyPlan([1, 2], [2, 3], true), { make: [1], undo: [3] });
  assert.deepEqual(steamPrivacyPlan([1, 2], [2, 3], false), { make: [], undo: [2, 3] });
  assert.deepEqual(steamPrivacyAfter([2, 3], [1], [3]), [1, 2]);
});

test("friends: Discord unless left open, Xbox only for Xbox games, off does nothing; a failed step asks", () => {
  assert.deepEqual(friendsPlan({ id: "g", source: "steam" }, true, []), { discord: true, xbox: false });
  assert.deepEqual(friendsPlan({ id: "g", source: "xbox" }, true, ["g"]), { discord: false, xbox: true });
  assert.deepEqual(friendsPlan({ id: "g", source: "xbox" }, false, []), { discord: false, xbox: false });
  assert.equal(friendsFailed({ discord: "closed", xbox: "failed" }), true);
  assert.equal(friendsFailed({ discord: "absent", xbox: "skipped" }), false);
  assert.equal(FAILED_WORDS.title, "Friends may see this one");
  assert.deepEqual(FAILED_WORDS.rows.map((row) => row.label), ["Not now", "Start anyway"]);
  assert.match(failedContext({ discord: "failed", xbox: "skipped" }), /Discord's app didn't close/);
  assert.match(CALL_WORDS.context, /won't close Discord while you're in a call/);
});

test("RomM: same console and plain title", () => {
  assert.equal(sameRommGame({ console: "ps2", name: "Game: Two!" }, { console: "ps2", name: "game two" }), true);
  assert.equal(sameRommGame({ console: "ps2", name: "Game" }, { console: "gc", name: "Game" }), false);
});

test("Settings: left and right inside the choices, up and down skip the group and the note", () => {
  const rows = [{ id: "core-skip-launchers" }, { id: "core-seg:adult:show" }, { id: "core-seg:adult:cover", value: "chosen" },
    { id: "core-seg:adult:hide" }, { id: "core-adult-which" }, { id: "core-adult-friends" }, { id: "core-note:adult-rules" }, { id: "next" }];
  assert.equal(segGroup("core-seg:adult:show"), "adult");
  assert.equal(segStep(rows, "core-seg:adult:cover", 1, true), "core-seg:adult:hide");
  assert.equal(segStep(rows, "core-seg:adult:hide", 1, true), "edge");
  assert.equal(segStep(rows, "core-seg:adult:show", -1, true), "categories");
  assert.equal(segStep(rows, "core-skip-launchers", 1, false), "core-seg:adult:cover", "lands on the chosen one");
  assert.equal(segStep(rows, "core-adult-which", -1, false), "core-seg:adult:cover");
  assert.equal(segStep(rows, "core-seg:adult:show", 1, false), "core-adult-which");
  assert.equal(segStep(rows, "core-adult-friends", 1, false), "next", "the note is never focused");
  assert.equal(segStep(rows, "next", -1, false), "core-adult-friends");
  assert.equal(segStep(rows, "core-adult-which", 1, false), undefined, "an ordinary move stays Aster's");
  assert.equal(segStep(rows, "core-skip-launchers", 1, true), undefined);
});

test("settings start on Show, Keep from friends on", () => {
  const settings = src("eternal/settings.ts");
  assert.match(settings, /adultLook: "show",/);
  assert.match(settings, /adultKeepFromFriends: true,/);
  assert.match(settings, /adultMarks: \{\},/);
});

test("every place that reports, continues or recommends asks the shared check", () => {
  const places = {
    "eternal/system/homeAssistant.ts": /isAdult\(game\)/, "eternal/screens/dock/DockFeed.tsx": /isAdult\(game\)/,
    "eternal/screens/dock/DockHands.tsx": /startList\(notAdult\(state\.games\)/, "eternal/datedLog/watch.ts": /if \(isAdult\(game\)\) continue;/,
    "eternal/anywhere/anywhere.ts": /!isAdult\(game\)/, "eternal/jarvis/home.ts": /isAdult\(front\)/,
    "eternal/home/shelfLabel.tsx": /pins\?\.includes\(game\.id\)/, "views/Home.tsx": /suspendedIds, pins\)/,
    "eternal/resume/wakeLanding.ts": /!isAdult\(entry\.id\)/, "eternal/jarvis/JarvisTab.tsx": /useSuspendedGames\(\)\.filter\(\(game\) => !isAdult/,
    "eternal/jarvis/todayCards.tsx": /!isAdult\(game\)/, "eternal/search/jarvis.ts": /!isAdult\(entry\)/,
    "eternal/emulation/consolePage.tsx": /continueTile\(all\.filter\(\(game\) => !isAdult/, "eternal/achievements/data.ts": /isAdult\(game\)\) continue/,
    "tonight.ts": /all\.filter\(\(game\) => !isAdult\(game\)\)/, "eternal/jarvis/surprise.ts": /!isAdult\(game\)/,
    "eternal/jarvis/picks.ts": /!isAdult\(game\)/, "eternal/jarvis/Play.tsx": /!isAdult\(game\)/, "eternal/motion/canon.tsx": /!isAdult\(game\)/,
    "eternal/search/CoreSearch.tsx": /useFirstPage\(group, open && empty && group !== "all", quiet\)/, "App.tsx": /!isAdult\(game\)\)\.map\(\(game\) => game\.id\)/,
    "store.ts": /withoutAdultRows\(found\.games\)/, "eternal/controlCenter/slot.tsx": /!isAdult\(game\)\) \/\/ 3\.5\.0/,
    "eternal/game/closing.ts": /reportTitle\(game\)/, "eternal/saves/api.ts": /reportTitle\(gameById/, "eternal/saves/screens.ts": /reportTitle\(game\)/,
    "eternal/vision/vision.tsx": /isAdult\(found\)/, "views/Library.tsx": /shownInLibrary\(g\)/, "components/Cover.tsx": /coreCovered \? <CoveredArt \/>/,
  };
  for (const [file, pattern] of Object.entries(places)) assert.match(src(file), pattern, file);
  // Store search still finds them: only rows and pages are filtered.
  assert.doesNotMatch(src("store.ts").split("export async function steamPage")[0].slice(-400), /steamStoreSearch.*withoutAdult/);
});

test("Home hears Nothing, Core's lights still hear the game", () => {
  const ha = src("eternal/system/homeAssistant.ts");
  assert.match(ha, /fire\("game_started", \{ game: name \}, !adult\)/);
  assert.match(ha, /adult \? "Nothing" : name \|\| "Nothing"/);
});

test("Rust: commands registered, Steam tag ids looked up by name, counts only in the log, a log scrub for names", () => {
  const mod = rust("eternal/mod.rs");
  for (const command of ["adult_found", "adult_ids_set", "adult_steam_private", "adult_friends_before", "adult_friends_after"]) {
    assert.match(mod, new RegExp(`adult::${command}`), command);
    assert.match(rust("eternal/build_support.rs"), new RegExp(`"${command}"`), command);
  }
  const adult = rust("eternal/adult.rs");
  const body = adult.split("#[cfg(test)]")[0];
  assert.match(body, /tagdata\/populartags\/english/);
  assert.doesNotMatch(body, /\b(9130|24904|12095)\b/, "no Steam tag id written from memory");
  assert.match(body, /descriptors\.contains\(&3\)/);
  assert.doesNotMatch(body, /contains\(&1\)|contains\(&2\)|contains\(&5\)/, "never from violence or maturity");
  assert.match(rust("log.rs"), /crate::eternal::adult::hide_adult\(scrubbed\)/);
  assert.match(rust("steam_store.rs"), /adult: crate::eternal::adult::steam_signs\(&item\)/);
  assert.match(rust("eternal/romm.rs"), /adult: super::adult::romm_adult\(rom\)/);
  assert.match(rust("emulation_metadata.rs"), /"SteamAppId", "ESRB"\]/);
  assert.match(rust("emulation_metadata.rs"), /b"ASTERLB6"/);
  // Never his Discord status, settings or files; never a token in a log line.
  assert.doesNotMatch(body, /settings\.json|discord_token|Authorization.*log\(/i);
});

test("Keep from friends: Discord closed and reopened hidden, Xbox cloaked and put back, a crash puts it back at start", () => {
  const adult = rust("eternal/adult.rs");
  assert.match(adult, /--start-minimized/);
  assert.match(adult, /"Cloaked"/);
  assert.match(adult, /"Active"/);
  assert.match(adult, /adult-restore\.json/);
  assert.match(rust("eternal/mod.rs"), /adult::at_start\(app\)/);
  assert.match(adult, /if !call_ok && discord_in_call\(\) \{ return "call"; \}/);
  assert.match(rust("eternal/steam_remote.rs"), /pub\(crate\) async fn account_service/);
  assert.match(adult, /IAccountPrivateAppsService\/ToggleAppPrivacy/);
  assert.match(src("store.ts"), /friends\.friendsBeforePlay\(game\)/);
});

test("the Settings page and the Options rows say the drawing's words", () => {
  const rows = read("./settingsRows.tsx");
  for (const words of ["Show", "Cover the picture", "Hide", "Which games", "Keep from friends", "On Steam, Discord and Xbox",
    "Always, for every adult game", "Never shown as being played, at home or to friends", "Never in Continue playing", "Never suggested",
    "Core finds them from ratings and store tags. Your own mark wins"]) assert.ok(rows.includes(`"${words}"`), words);
  const options = read("./optionRows.tsx");
  assert.ok(options.includes('"Adult game"'));
  assert.ok(options.includes('"Leave Discord open"'));
  assert.match(src("views/Settings.tsx"), /coreSettingsNode\(item, actions/);
  assert.match(src("views/Settings.tsx"), /coreRowStep\(actions, selected\?\.id/);
  assert.doesNotMatch(rows + options + read("./adultRules.ts"), /—/, "no em dashes in UI text");
});

test("review: Jarvis's length answer, typed Search, the monitor and the first seconds after a start", () => {
  // Jarvis never names an adult game among the short ones he suggests.
  assert.match(src("eternal/search/jarvis.ts"), /game\.installed && !game\.hidden && !isAdult\(game\)\)/);
  // Typed Search still finds an adult game, covered in Cover and Hide, and acts on the real game.
  const search = src("eternal/search/CoreSearch.tsx");
  assert.match(search, /isCovered\(item\.game\)\) return item;/);
  assert.match(search, /game: coveredGame\(item\.game\)/);
  assert.match(search, /openGameDetails\(real\(item\.game\)\)/);
  assert.match(search, /launch\(real\(item\.game\)\)/);
  assert.match(search, /openGameMenu\(real\(item\.game\)\)/);
  assert.match(src("eternal/search/shapes.tsx"), /isVeiled\(game\) \? <CoveredArt small \/>/);
  // The monitor hears nothing of an adult game: windows, Quick Resume entries, its launch or achievements.
  const hands = src("eternal/screens/dock/DockHands.tsx");
  assert.match(hands, /if \(entry && !isAdult\(entry\)\) windows\.push/);
  assert.match(hands, /suspended\.filter\(\(item\) => !isAdult\(item\.id\)\)/);
  assert.match(hands, /entry && !isAdult\(entry\) \? \{ name: entry\.name/);
  assert.match(hands, /const kept = shownGame \?/);
  // At start the check answers at once, without waiting for Steam's tag list; a quick answer never replaces a full one.
  const adult = read("./adult.ts");
  assert.match(adult, /void refreshAdult\(true\);/);
  assert.match(adult, /if \(quick && fullLanded\) return;/);
  assert.match(rust("eternal/adult.rs"), /pub async fn adult_found\(app: AppHandle, quick: Option<bool>\)/);
});

test("review: Aster Vision, uBlock Origin Lite and autoconsent are in the in-app credits too", () => {
  const credits = src("components/AsterCredits.tsx");
  assert.match(credits, /lozaza\("Aster Vision", "Aster"\)/);
  assert.match(credits, /project\("uBlock Origin Lite", "https:\/\/github\.com\/uBlockOrigin\/uBOL-home"\)/);
  assert.match(credits, /project\("autoconsent", "https:\/\/github\.com\/duckduckgo\/autoconsent"\)/);
  // Core 4.0.0 review: SponsorBlock's data (CC BY-NC-SA 4.0) and the RetroAchievements guides (GPL-3.0) in the app's credits too.
  assert.match(credits, /project\("SponsorBlock", "https:\/\/sponsor\.ajay\.app\/"\)/);
  assert.match(credits, /project\("RetroAchievements guides", "https:\/\/github\.com\/RetroAchievements\/guides\/wiki"\)/);
});
