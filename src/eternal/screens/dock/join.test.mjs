// Core 4.0.0 (the join): the seams between the monitor's host (dock) and the pages and feeders of guide, play and room.
// Run with: node --test src/eternal/screens/dock/join.test.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { dataHasMissable, firstPage } from "./rules.ts";
import { achievementsData } from "../../achievements/missable.ts";

const raw = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const read = (path) => raw(path).replace(/\r\n/g, "\n");

test("one contract file, byte for byte the plan's", () => {
  const sum = createHash("sha256").update(read("./pages/contract.ts")).digest("hex");
  assert.equal(sum, "db912f2165987a2fd6d1817f1b5e2f664c5cf6fc1bdc1843608e64b87ad96882");
});

test("every page and every feeder is registered once", () => {
  const index = read("./pages/index.ts");
  for (const page of ["nowPage", "friendsPage", "noticesPage", "achievementsPage", "controllerPage", "gaugesPage", "guidePage", "FOLLOW_PAGE", "SETUP_PAGE"]) {
    assert.equal(index.match(new RegExp(`^  ${page},$`, "gm"))?.length, 1, page);
  }
  assert.match(index, /DOCK_PAGES: DockPageDef<never>\[\]/);
  const feeders = read("./feeders.ts");
  for (const feeder of ["startDockNews", "startPlayFeeder", "startGuideFeeder", "startRoomFeeder"]) {
    assert.equal(feeders.match(new RegExp(`^  ${feeder},$`, "gm"))?.length, 1, feeder);
  }
});

test("play's achievements data carries the sign the dock's first page reads", () => {
  const item = (name, extra = {}) => ({ name, description: "", icon: null, unlocked: false, secret: false, progress: null, rarity: null,
    missable: false, medianSeconds: null, samples: 0, ...extra });
  const withMissable = achievementsData("g1", [item("Nine Lanterns", { missable: true, medianSeconds: 6 * 3600, samples: 140 })], 0, false);
  assert.equal(dataHasMissable(withMissable), true);
  assert.equal(firstPage({ setting: "last", last: null, marks: ["now", "achievements", "guide"], missable: dataHasMissable(withMissable) }), "achievements");
  assert.equal(dataHasMissable(achievementsData("g1", [item("Any Time")], 0, false)), false);
  assert.equal(dataHasMissable(achievementsData("s1", [item("Common", { rarity: 80 })], 0, true)), false, "Steam has no missable mark");
});

test("every feeder that keeps state sends it again when the monitor's window says it listens", () => {
  for (const path of ["../../achievements/dockFeeder.ts", "../../guides/dockFeeder.ts", "../roomFeeder.ts"]) {
    assert.match(read(path), /useDockReady\.subscribe\(/, path);
  }
  assert.match(read("./DockFeed.tsx"), /listen\("core-dock-ready"[^\n]*useDockReady\.setState/);
});

test("the gauges keep streaming through their own check, which leaves the dock's gate alone", () => {
  const feeder = read("../../achievements/dockFeeder.ts");
  assert.match(feeder, /core_dock_measure", \{ gauges: true \}/);
  assert.match(feeder, /if \(!isShown\(\)\) \{ if \(!checking\) stopForza\(\);/);
  const dock = read("../../../../src-tauri/src/eternal/dock.rs");
  assert.match(dock, /pub async fn core_dock_measure\(app: AppHandle, auto_session: Option<String>, gauges: Option<bool>\)/);
  const gaugesHalf = dock.slice(dock.indexOf("    if for_gauges {"), dock.indexOf("    match measured {"));
  assert.ok(gaugesHalf.includes("return Ok(gate);"));
  assert.doesNotMatch(gaugesHalf, /save_gate|core-dock-gate/, "the dock's own result is never saved from the gauges' check");
  assert.match(read("./Dock.tsx"), /const gaugesOn = hasData\("gauges"\);/, "the gauges page comes up when driving starts (M40Gauges)");
});

test("one kept page: room's dimming reads the dock's own Keep this page here", () => {
  const room = read("../room/RoomLayer.tsx");
  assert.match(room, /useDockKept\.getState\(\)\.page != null/);
  assert.doesNotMatch(room, /useEternal\("dockPin"\)/);
  const settings = read("../../settings.ts");
  assert.equal(settings.match(/^  dockScale\?: number;$/gm)?.length, 1);
  assert.equal(settings.match(/^  dockScale: 1,$/gm)?.length, 1);
});

test("night mode reaches the visible YouTube page only, through its one list of scripts", () => {
  const page = read("../../../../src-tauri/src/eternal/youtube_page.rs");
  assert.match(page, /monitor_room::yt_night_script\(app\)/);
  assert.doesNotMatch(read("../../../../src-tauri/src/site_viewer.rs"), /yt_night_script/);
  assert.doesNotMatch(read("../../../../src-tauri/src/eternal/youtube_lists.rs"), /yt_night_script|youtube_page::scripts/);
});

test("no code still asks for the walkthrough chapters that are gone", () => {
  assert.doesNotMatch(read("../../guides/guides.ts"), /"guide_chapters"/);
  assert.doesNotMatch(read("../../../../src-tauri/src/eternal/mod.rs"), /guide_chapters/);
  assert.doesNotMatch(read("../../../../src-tauri/src/eternal/guides.rs"), /fn clock_seconds/);
});

test("4.0.0 review: Home twice during a film wakes the monitor, and a guide jump brings the guide up", () => {
  const dock = read("./Dock.tsx");
  // M40Light: "Home twice wakes it". The room slice's feeder answers "room:wake"; the host is the one that knows a controller came.
  assert.match(dock, /if \(on && room\?\.dark\) ask\("room:wake"\);/);
  assert.match(read("../roomFeeder.ts"), /payload\?\.action === "room:wake"/);
  // "Jump to this part?" (strip or card) and Achievements' "Open the guide at this part" show the Guide page they moved.
  assert.equal(dock.match(/if \(marks\.includes\("guide"\)\) go\("guide"\);/g)?.length, 2);
  assert.match(read("./pages/Achievements.tsx"), /ask\("guide:open", \{ gameId: data\.gameId, part: opened\.name \}\);\n\s+\/\/[^\n]*\n\s+if \(marks\.includes\("guide"\)\) \{ setOpen\(null\); go\("guide"\); \}/);
});
