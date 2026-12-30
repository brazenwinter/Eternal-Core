// Run with: node --test src/eternal/youtube/youtube.test.mjs
// Core 4.0.0: Core's YouTube page (drawing 43), SponsorBlock and the X sheet (45), Apps leaving Orbit (44), forgiving search,
// and Continue watching's room (his 3.5.0 tour, item 3).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { besideSheet, channelLine, clock, freshHidden, gridRows, homeRows, leftAt, minutesLeft, partLength, pictureLines, rowShift, shown, skippedLine, step,
  watchedAt, YT_TABS } from "./rules.ts";
import { offOrbitPage, orbitWithoutApps, zoneTabs, ETERNAL_TABS } from "../tabs.ts";
import { allowed, edits, typoCost, typoMatches } from "../search/typoRules.ts";
import { continueRoom, stageLift } from "../home/continueRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const video = (id, extra = {}) => ({ id, title: `Video ${id}`, channel: "Slow Miles", seconds: 1865, published: "2 days ago", progress: null, thumb: null, section: "", ...extra });
const skipRules = () => (0, eval)(read("../../../src-tauri/src/eternal/yt_skip.js"))({ rulesOnly: true });

test("SponsorBlock: only the 4-character hash prefix leaves the PC, never the id", () => {
  const rust = read("../../../src-tauri/src/eternal/sponsorblock.rs");
  assert.match(rust, /digest\.iter\(\)\.take\(2\)/, "two bytes = four hex characters");
  assert.match(rust, /push\(prefix\)/);
  assert.match(rust, /request_url\(prefix, wanted\)|request_url\(&prefix|request_url\(prefix/);
  assert.match(rust, /CLIENT\.get\(request_url\(prefix, wanted\)\)/);
  assert.doesNotMatch(rust.split("#[cfg(test)]")[0], /format!\([^)]*\{id\}/, "no id in a log line or address");
  // The page tells Core which video plays (on the PC); it never goes on the network itself.
  const page = read("../../../src-tauri/src/eternal/yt_skip.js");
  assert.doesNotMatch(page, /fetch\(|XMLHttpRequest|sendBeacon|document\.cookie/);
  assert.match(page, /postMessage\("core-skip:"/);
});

test("SponsorBlock: segments matched by the full id here, lengths must match, only sponsors by default", () => {
  const rust = read("../../../src-tauri/src/eternal/sponsorblock.rs");
  assert.match(rust, /item\["videoID"\]\.as_str\(\) == Some\(id\)/);
  assert.match(rust, /LENGTH_SLACK: f64 = 2\.0/);
  assert.match(rust, /if skip_sponsors \{ out\.push\("sponsor"\); \}/);
  assert.match(rust, /if also \{ out\.extend\(\["intro", "outro", "interaction"\]\); \}/);
  const settings = read("../settings.ts");
  assert.match(settings, /youtubeSkip: true,/);
  assert.match(settings, /youtubeAlsoSkip: false,/);
  assert.match(rust, /unwrap_or\(\(true, false\)\)/, "nothing saved yet: sponsors only");
});

test("the skip: one part at a time, Go back plays it and it isn't skipped again", () => {
  const rules = skipRules();
  const parts = [{ start: 60, end: 127, category: "sponsor", uuid: "a" }, { start: 300, end: 330, category: "sponsor", uuid: "b" }];
  const given = new Set();
  assert.equal(rules.due(parts, 30, given), null);
  assert.equal(rules.due(parts, 60.2, given)?.uuid, "a");
  assert.equal(rules.due(parts, 126.5, given), null, "not in a part's last moment");
  given.add("a");
  assert.equal(rules.due(parts, 61, given), null, "gone back to: it plays");
  assert.equal(rules.due(parts, 301, given)?.uuid, "b");
  assert.equal(rules.title("sponsor"), "Skipped a sponsor");
  assert.equal(rules.length(67), "1 min 7 s");
  assert.equal(rules.NOTICE_MS, 8000);
  assert.equal(rules.videoId("#/watch?v=aqz-KE-bpKQ&t=3", null), "aqz-KE-bpKQ");
  assert.equal(rules.videoId("#/browse", "aqz-KE-bpKQ"), "aqz-KE-bpKQ");
  assert.equal(rules.resumeTo(4, 420), 420);
  assert.equal(rules.resumeTo(430, 420), null, "YouTube's own place wins when it's further on");
  const page = read("../../../src-tauri/src/eternal/yt_skip.js");
  // A notice replaces the one before it (never two at once) and nothing is skipped during YouTube's own ads.
  assert.match(page, /box\.classList\.remove\("on"\);\n\s*void box\.offsetWidth;/);
  assert.match(page, /inAd\(\)\) return;/);
  // The player is only moved on (a seek): never restyled, slowed, muted or hidden.
  assert.doesNotMatch(page, /item\.style|playbackRate|\.muted|display\s*=\s*"none"/);
  assert.match(page, /item\.currentTime = part\.end/);
});

test("the X sheet: its rows, This video's lines and the credit", () => {
  assert.deepEqual(pictureLines(1080, { hdr: false, sharper: true }), { arrives: "1080p", sees: "4K, sharpened" });
  assert.deepEqual(pictureLines(2160, { hdr: true, sharper: true }), { arrives: "4K", sees: "4K in HDR" });
  assert.equal(pictureLines(0, { hdr: false, sharper: false }).sees, "As it arrives");
  assert.equal(skippedLine([{ category: "sponsor", seconds: 67 }]), "1 sponsor, 1 min 7 s");
  assert.equal(skippedLine([{ category: "sponsor", seconds: 60 }, { category: "intro", seconds: 12 }]), "2 parts, 1 min 12 s");
  assert.equal(skippedLine([]), "Nothing yet");
  assert.equal(partLength(45), "45 s");
  const sheet = read("./YouTubeSheet.tsx");
  for (const words of ["Skip sponsors", "With a way back each time", "Also skip", "Intros, outros, reminders", "Nothing else", "HDR for ordinary video",
    "Brighter lights, deeper color", "Sharper picture", "Below 4K only", "It arrives as", "You see", "Skipped so far", "Sponsor times: SponsorBlock, CC BY-NC-SA 4.0"]) {
    assert.ok(sheet.includes(`"${words}"`), words);
  }
  // HDR and Sharper left Settings › Video; their switches and what they do stay (perf/ytPicture.ts, sharper.rs).
  assert.doesNotMatch(read("../settingsRows.ts"), /ytPictureRows/);
  assert.match(read("../perf/ytPicture.ts"), /yt_picture_set/);
  const frame = besideSheet(1920, 1080);
  assert.ok(frame.x + frame.width <= 1920 - 49 * 16 + 1, "the video stays left of the sheet");
  assert.ok(Math.abs(frame.width / frame.height - 16 / 9) < 0.01);
});

test("the page: Home's rows in the drawing's order, hidden videos left out, Keep watching not again as new", () => {
  const lists = { keep: [video("k1", { progress: 0.75 })], subscriptions: [video("k1"), video("s1"), video("s2")], later: [video("l1"), video("s2")] };
  const rows = homeRows(shown(lists, { s2: Date.now() }));
  assert.deepEqual(rows.map((row) => row.id), ["keep", "subscriptions", "later"]);
  assert.deepEqual(rows[1].videos.map((v) => v.id), ["s1"]);
  assert.deepEqual(rows[2].videos.map((v) => v.id), ["l1"]);
  assert.deepEqual(homeRows({ keep: [], subscriptions: [], later: [video("l1")] }).map((row) => row.id), ["later"]);
  assert.deepEqual(YT_TABS.map((tab) => tab.label), ["Home", "Subscriptions", "Watch later", "All of YouTube"]);
  assert.equal(minutesLeft({ seconds: 1865, progress: 0.75 }), 8);
  assert.equal(leftAt({ seconds: 600, progress: 0.5 }), 297);
  assert.equal(clock(756), "12:36");
  assert.equal(clock(3723), "1:02:03");
  assert.equal(channelLine({ channel: "Desk Hours", published: "Today" }), "Desk Hours · Today");
  assert.equal(rowShift(4, true), 2);
  assert.equal(rowShift(2, false), 0);
  assert.deepEqual(step({ row: 0, col: 2 }, "down", [3, 1]), { row: 1, col: 0 });
  assert.equal(step({ row: 0, col: 0 }, "left", [3]), null);
  assert.equal(gridRows([1, 2, 3, 4, 5], 4).length, 2);
});

test("stored YouTube data stays 30 days at most, and the lists are never written down", () => {
  const now = Date.UTC(2026, 11, 30);
  assert.deepEqual(freshHidden({ old: now - 31 * 86_400_000, fresh: now - 86_400_000 }, now), { fresh: now - 86_400_000 });
  const rust = read("../../../src-tauri/src/eternal/youtube_lists.rs").split("#[cfg(test)]")[0];
  assert.doesNotMatch(rust, /std::fs::write|File::create|atomic_write/, "the lists live in memory only");
  assert.doesNotMatch(rust, /document\.cookie|SAPISID|Authorization/);
  assert.match(rust, /pause\(\)/, "every video in the reading window is paused");
  assert.ok(watchedAt("Today", 0, now) > watchedAt("Yesterday", 0, now));
  assert.ok(watchedAt("Monday", 0, now) > watchedAt("", 0, now));
});

test("Apps leaves Orbit by default and comes back with the switch; YouTube takes a stop after Stremio", () => {
  const tabs = [{ id: "home" }, { id: "apps" }, { id: "streaming" }, { id: "youtube" }, { id: "settings" }];
  assert.ok(!zoneTabs(tabs, false, false).some((tab) => tab.id === "apps"));
  assert.ok(!zoneTabs(tabs).some((tab) => tab.id === "apps"));
  assert.ok(zoneTabs(tabs, false, true).some((tab) => tab.id === "apps"));
  assert.ok(zoneTabs(tabs, true, false).some((tab) => tab.id === "apps"), "Aster mode keeps Aster's Orbit");
  assert.equal(orbitWithoutApps(tabs).length, tabs.length - 1);
  assert.ok(offOrbitPage("apps") && !offOrbitPage("library"));
  assert.deepEqual(ETERNAL_TABS.find((tab) => tab.id === "youtube"), { id: "youtube", label: "YouTube", icon: "youtube", after: "streaming" });
  assert.match(read("../settings.ts"), /appsInOrbit: false,/);
  assert.match(read("../../App.tsx"), /!order\.includes\(view\) && !offOrbitPage\(view\)/, "Apps stays open though it isn't a stop");
  assert.match(read("../voice/commands.ts"), /\{ kind: "page", page: "apps" \}/);
  assert.match(read("../search/CoreSearch.tsx"), /appsHit = \/\^\(\?:my \)\?\(\?:apps\?\|applications\?\)\$\/i/);
});

test("typo-tolerant search: exact first, typos found, short words strict", () => {
  assert.equal(allowed(3), 0);
  assert.equal(allowed(5), 1);
  assert.equal(allowed(7), 2);
  assert.equal(edits("zelad", "zelda"), 1, "two letters swapped count as one");
  assert.equal(typoCost("The Legend of Zelda", "zelad"), 1);
  assert.equal(typoCost("The Witcher 3", "witchr"), 1);
  assert.equal(typoCost("Hades", "hades"), null, "a plain match isn't a typo match");
  assert.equal(typoCost("Halo", "hal0"), null, "under 4 letters of letters, or a number swapped: no");
  assert.equal(typoCost("Doom", "dom"), null, "short words need a closer match");
  const games = [{ id: "a", name: "Hades" }, { id: "b", name: "Hades II" }, { id: "c", name: "Halo" }];
  assert.deepEqual(typoMatches(games, "hdes", new Set()).map((game) => game.id), ["a", "b"]);
  assert.deepEqual(typoMatches(games, "hdes", new Set(["a"])).map((game) => game.id), ["b"], "already found plainly: left out");
  const sources = read("../search/sources.ts");
  assert.match(sources, /\[\.\.\.own\.filter\(isGame\)\.sort\(\(a, b\) => rank\(b\) - rank\(a\)\), \.\.\.romm, \.\.\.pass, \.\.\.typos\]/, "typos only after every plain match");
});

test("Continue watching's room at his TV's 1280x720", () => {
  // Measured in 3.5.0's tour: the row was 219 of 720 lines (20.5rem at 10.67 px), the stage lifted 190 (17.8rem).
  const before = continueRoom({ screen: 67.5, rowHeight: 20.5, rowBottom: 0, shelfBottom: 2.7, shelfHeight: 21, gap: 0, topBar: 6 });
  assert.ok(before.between < 0.5, "the two rows almost touched");
  // 4.0.0: the row's foot grows by 1.2rem (room under the last line) and 2rem go between the rows.
  const css = read("../home/continue.css");
  assert.match(css, /padding: 1\.6rem 4\.5rem 2\.6rem var\(--pad-x, 6\.5rem\)/);
  const after = continueRoom({ screen: 67.5, rowHeight: 21.7, rowBottom: 0, shelfBottom: 2.7, shelfHeight: 21, gap: 2, topBar: 6 });
  assert.ok(Math.abs(after.between - 2) < 1e-9, "two rem between the rows");
  assert.ok(after.clearOfTopBar, "the games row stays clear of the top bar");
  assert.equal(stageLift({ rowHeight: 333, rowBottom: 0, shelfBottom: 44, gap: 32 }), 321);
  // The name and logo fade away, the games row dims and drops its outline, while the row is up.
  assert.match(css, /:root\.core-cw-up:not\(\.core-aster-mode\) \.home > \.hero-layer \{ opacity: 0;/);
  assert.match(css, /:root\.core-cw-up:not\(\.core-aster-mode\) \.home > \.shelf \{ opacity: \.38;/);
  assert.match(css, /\.shelf \.cover\.is-focused \.cover-frame \{ box-shadow: none; \}/);
  assert.ok(!css.includes(":has("), "no :has()");
  assert.match(read("../home/continueWatching.tsx"), /gap: CW_GAP_REM \* rem/);
});
