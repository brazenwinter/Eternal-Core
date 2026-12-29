// Run with: node --test src/eternal/pages33.test.mjs
// Core 3.3.0, the pages slice of his 3.2.0 tour: C1 C2 J1 D1 P3 F1 F2 T1 E1-E3 K1 (N9, N11 and N12 are tested in Rust).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isWideArt } from "./controlCenter/playerArt.ts";
import { countsLine, enhancementsLine, enhancementsState, enhancementsWhy, offersMove } from "./forge/enhancementsRules.ts";
import { fillShelves, shelfProbe } from "./storefront/storeRules.ts";
import { filterPast, isPlainView, movePast, PAST_DEFAULT, pastRows, sortPast, systemsLabel, systemsOf } from "./club/pastModel.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("C1: the Core Control widget's art box has its own class, so the 3.2.0 page rules no longer reach it", () => {
  const widget = read("./control/ControlWidget.tsx");
  assert.match(widget, /core-ctl-wstage/);
  assert.doesNotMatch(widget, /className="core-ctl-stage"/);
  const css = read("./control/control.css");
  assert.match(css, /\.core-ctl-wstage \{[^}]*place-items: center/);
});

test("C1: Core Control's own pad is published as virtual, so Settings shows no extra P3 chip", () => {
  const guide = read("../../src-tauri/src/guide.rs");
  assert.match(guide, /crate::eternal::control::own_pads\(\)/);
  assert.match(guide, /as_core_pad\(\)/);
  assert.match(read("../../src-tauri/src/guide_pad_state.rs"), /pub\(super\) fn as_core_pad\(mut self\) -> Self \{ self\.r#virtual = true; self \}/);
});

test("C2: remap callouts use the short stick names and the page leaves room for them", () => {
  assert.match(read("./control/widgetModel.ts"), /const short: Record<string, string> = \{ ls: "LS", rs: "RS", l3: "L3", r3: "R3" \}/);
  const css = read("./control/control.css");
  assert.match(css, /\.core-ctl-stage :is\(\.core-pad-art, ?\.core-photo\)\.has-callouts \{ padding-inline: 13rem; \}/);
  assert.match(css, /\.core-ctl-stage \.core-pad-call \{ max-width: none; \}/);
});

test("J1: Jarvis Today's picks use square art", () => {
  assert.match(read("./jarvis/picks.ts"), /export function squarePickArt/);
  assert.match(read("./jarvis/JarvisTab.tsx"), /squarePickArt\(/);
  assert.match(read("./jarvis/hub.css"), /aspect-ratio: 1/);
});

test("D1: the Discord card with no pins says nothing twice", () => {
  const pins = read("./controlCenter/discordPins.tsx");
  assert.match(pins, /is-nopins/);
  assert.doesNotMatch(pins, /Pins show here first/);
});

test("P3: video podcast art is drawn wide on the Player card", () => {
  assert.equal(isWideArt(1280, 720), true);
  assert.equal(isWideArt(1000, 1000), false);
  assert.equal(isWideArt(0, 0), false);
  assert.match(read("./controlCenter/widgets22.css"), /\.core-p22-media\.is-art\.is-wide \{ aspect-ratio: 16 \/ 9; \}/);
});

test("F1 F2: Forge names the real reason, offers to move a game to Core's copy, and counts what there is", () => {
  const empty = { gecko: [], addGecko: false, patches: [] };
  const old = { improvements: empty, texture: { state: "unsupported", reason: "no-packs", emulator: "dolphin", profile: "dolphin-1", coresCopy: false } };
  assert.equal(enhancementsState(old), "unsupported");
  assert.equal(offersMove(old), true);
  assert.match(enhancementsWhy(old), /still plays from your old .+, not Core's copy\. Codes and packs come with Core's copy: A moves it\./);
  const none = { improvements: empty, texture: { state: "unsupported", reason: "no-profile" } };
  assert.equal(offersMove(none), false);
  assert.match(enhancementsWhy(none), /^No emulator in Core plays this game yet/);
  const drive = { improvements: empty, texture: { state: "unsupported", reason: "one-drive", emulator: "pcsx2", coresCopy: true } };
  assert.match(enhancementsWhy(drive), /OneDrive, and Core never writes there/);
  const unread = { improvements: empty, texture: { state: "unidentified", fileType: "chd" } };
  assert.equal(enhancementsState(unread), "unidentified");
  assert.match(enhancementsWhy(unread), /\(a \.chd file\)/);
  assert.equal(countsLine({ improvements: { gecko: [{}, {}], addGecko: false, patches: [{}] }, texture: { state: "none" } }), "No texture pack yet · 2 codes · 1 patch");
  assert.match(enhancementsLine("Sly 2", old), /^enhancements for Sly 2: unsupported/);
  // No em dashes in what the page says.
  for (const line of [enhancementsWhy(old), enhancementsWhy(none), enhancementsWhy(drive), enhancementsWhy(unread)]) assert.doesNotMatch(line, /\u2014/);
});

test("F2: compressed PS2 images give up their serial, and a moved emulator is found by its old path", () => {
  assert.match(read("../../src-tauri/src/rom_signatures.rs"), /pub\(crate\) fn ps2_disc_serial/);
  const emulators = read("../../src-tauri/src/emulators.rs");
  assert.match(emulators, /core_moved_from: Option<String>/);
  assert.match(emulators, /fn moved_profile</);
});

test("T1: Featured fills short with Core's own shelves and the probe says where each one stands", () => {
  const games = (ids) => ids.map((id) => ({ id }));
  const fill = fillShelves(1, ["a", "b"], [
    { id: "deals", title: "Top deals", games: games(["a", "b", "c", "d", "e", "f"]) },
    { id: "short", title: "Short", games: games(["c", "x"]) },
    { id: "more", title: "More", games: games(["g", "h", "i", "j"]) },
  ]);
  assert.deepEqual(fill.map((shelf) => shelf.id), ["deals", "more"]);
  assert.deepEqual(fill[0].games.map((game) => game.id), ["c", "d", "e", "f"]);
  assert.equal(fillShelves(4, [], [{ id: "x", title: "x", games: games(["1", "2", "3", "4"]) }]).length, 0);
  const line = shelfProbe({ bodyHeight: 500, scrollTop: 0, scrollHeight: 800, steamShelves: ["top"], shelves: [
    { id: "top", top: 10, height: 200, opacity: 1, images: 6, loaded: 6 }, { id: "deals", top: 400, height: 200, opacity: 1, images: 6, loaded: 2 }] });
  assert.match(line, /top at 10 h 200 o1 img 6\/6, deals at 400 h 200 o1 img 2\/6 \(cut at the foot\); whole 1 of 2$/);
  const page = read("./storefront/Storefront.tsx");
  assert.match(page, /data-shelf=/);
  assert.match(page, /--core-store-shelves/);
});

test("E1 E3: Core mode's mixed tabs keep even rows, and the grid leaves the scroll alone while the head has the focus", () => {
  const rows = read("../views/libraryRows.ts");
  assert.match(rows, /export function evenRows\(/);
  assert.match(rows, /if \(!follow\) return;/);
  const library = read("../views/Library.tsx");
  // 3.4.0 ("Cover sizes stay still"): console pages keep one height too.
  assert.match(library, /const evenTab = emulation && !custom && \(!!filter\.console \|\| filter\.id in FRAMED_TABS\) && coreMarksOn\(\);/);
  assert.match(library, /useJustifiedRows\(tileAspects, i, page, active, !!reduced, evenTab, !headFocused\)/);
  const page = read("./emulation/consolePage.tsx");
  assert.match(page, /scroll kept at the top as the head became/);
  assert.match(page, /export const FRAMED_TABS/);
  assert.match(read("./emulation/consoleOptions.tsx"), /id: "only-here"/);
  assert.match(read("./emulation/console-page.css"), /\.core-console-beside \.core-console-card \{ width: 23\.25rem; height: 12\.5rem; \}/);
});

const pick = (title, console, year, rating, beaten, event = "month") => ({ title, console, rating, beaten, picks: [{ event, starts: `${year}-06-01` }] });
const startOf = (game) => Date.parse(game.picks[0].starts);
const CLUB = [
  pick("Metroid Prime", "GameCube", 2026, 4.7, 41), pick("Final Fantasy VI", "SNES", 2026, 4.8, 28, "week"), pick("Okami", "PS2", 2025, 4.6, 19),
  pick("Ico", "PS2", 2025, 4.3, 27), pick("Shadow of the Colossus", "PS2", 2024, 4.8, 36, "season"), pick("Unrated", "PS2", 2024, null, null),
];

test("K1: Past picks leads with the latest pick, groups the rest by year, and moves like rows", () => {
  const sorted = sortPast(CLUB, "newest", startOf);
  const rows = pastRows(sorted, PAST_DEFAULT, startOf);
  assert.equal(rows[0].hero, true);
  assert.equal(rows[0].games[0].title, "Metroid Prime");
  assert.deepEqual(rows.slice(1).map((row) => [row.label.text, row.label.vars.year, row.games.length]),
    [["{year} · {n} picks", "2026", 1], ["{year} · {n} picks", "2025", 2], ["{year} · {n} picks", "2024", 2]]);
  assert.equal(rows[1].label.vars.n, 2, "the year counts the hero too");
  assert.deepEqual(movePast(rows, { row: 2, col: 1 }, "up"), { row: 1, col: 0 });
  assert.deepEqual(movePast(rows, { row: 0, col: 0 }, "down"), { row: 1, col: 0 });
  assert.equal(movePast(rows, { row: 2, col: 1 }, "right"), null);
  assert.equal(movePast(rows, { row: 0, col: 0 }, "up"), null);
});

test("K1: All systems and Newest first work: System, Order, Only games I beat and Event", () => {
  assert.deepEqual(systemsOf(CLUB).map((entry) => [entry.name, entry.count]), [["PS2", 4], ["GameCube", 1], ["SNES", 1]]);
  assert.deepEqual(systemsLabel([]), { text: "All systems" });
  assert.deepEqual(systemsLabel(["PS2", "SNES"]), { text: "{name} + {n}", vars: { name: "PS2", n: 1 } });
  const view = { ...PAST_DEFAULT, systems: ["PS2"], sort: "rated" };
  assert.equal(isPlainView(view), false);
  const ps2 = sortPast(filterPast(CLUB, view, () => false), "rated", startOf);
  assert.deepEqual(ps2.map((game) => game.title), ["Shadow of the Colossus", "Okami", "Ico", "Unrated"]);
  const rows = pastRows(ps2, view, startOf);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].hero, undefined);
  assert.deepEqual(rows[0].label, { text: "PS2 · {n} picks · highest rated first", vars: { n: 4 } });
  assert.deepEqual(sortPast(CLUB, "beaten", startOf).map((game) => game.title).slice(0, 2), ["Metroid Prime", "Shadow of the Colossus"]);
  assert.deepEqual(filterPast(CLUB, { ...PAST_DEFAULT, event: "week" }, () => false).map((game) => game.title), ["Final Fantasy VI"]);
  assert.deepEqual(filterPast(CLUB, { ...PAST_DEFAULT, onlyBeaten: true }, (game) => game.title === "Ico").map((game) => game.title), ["Ico"]);
  // Filtered newest first: by year, no hero.
  const newestPs2 = pastRows(sortPast(filterPast(CLUB, { ...PAST_DEFAULT, systems: ["PS2"] }, () => false), "newest", startOf), { ...PAST_DEFAULT, systems: ["PS2"] }, startOf);
  assert.equal(newestPs2[0].hero, undefined);
  assert.equal(newestPs2[0].label.vars.year, "2025");
});

test("K1: the page wires the sheet, L2/R2 and the chips to the view, never to dead chips", () => {
  const club = read("./club/ClubTab.tsx");
  const body = club.slice(club.indexOf("function PastPicks"), club.indexOf("\nfunction Vote"));
  assert.match(body, /subTabs: \(direction\) => nextEvent\(direction\)/);
  assert.match(body, /id: "system", label: t\("System"\)/);
  assert.match(body, /id: "order", label: t\("Order"\)/);
  assert.match(body, /id: "beaten", label: t\("Only games I beat"\)/);
  assert.match(body, /id: "event", label: t\("Event"\)/);
  assert.match(body, /<Chip tone=\{view\.systems\.length \? "quiet" : undefined\}>\{systemsChip\}<\/Chip>/);
  assert.doesNotMatch(body, /<Chip>\{t\("All systems"\)\}<\/Chip><Chip>\{t\("Newest first"\)\}<\/Chip>/);
  assert.match(body, /<PastCaption /);
});

test("3.3.0 review: after a move to Core's copy the emulator row asks again, and a refused move says why", () => {
  const page = read("./forge/ForgePage.tsx");
  assert.match(page, /\}, \[rom, game\.id, tab, emuAsk\]\);/, "clearing the answer alone left the row on Checking for good");
  assert.match(page, /if \(emuStep === "done"\) \{ setEmuAnswer\(undefined\); setEmuAsk\(/);
  assert.match(read("./emulation/coreSetup.ts"), /moveProfileToCore\(profileId: string\): Promise<string \| null>/);
});
