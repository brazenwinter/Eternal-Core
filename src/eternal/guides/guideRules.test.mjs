// Core 4.0.0 (guide slice, M40Guide and M40Map's manual): the Guide page's rules. Run with:
// node --test src/eternal/guides/guideRules.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseGuide, readAuthor, spoilersOf, youtubeId, pageTitle } from "./markdown.ts";
import { matchGuide, readPageName, foldTitle } from "./raMatch.ts";
import { RA_GUIDE_INDEX } from "./raIndex.ts";
import { findInGuide, keyWords, lettersPerLine, lineWidth, moveStop, offerKey, partReached, placeFor, progressOf, stopOfPart, stopsOf,
  toggleSpoiler, withPlace, KEEP_PLACES } from "./reading.ts";
import { feedOf, firstView, guideViewOf, linkSiteFor, optionsFor, pacedSender, partNamed, windowOf, LINK_ONLY } from "./guideFeed.ts";
import { spreadLine, turnSpread, spreadOf, rightOf, GUIDE_ACTIONS, GUIDE_CHANNEL } from "./dockTypes.ts";
import { guideCommand, matchCommand } from "../voice/commands.ts";

const GUIDE = `<img width="721" src="https://media.retroachievements.org/Images/1.png" />

# Synopsis
|   |   |
|:--|:--|
|Set Difficulty|7/10|

* [**Credits**](#credits)
* [**The Flooded Hall**](#the-flooded-hall)

# Credits
| Avatar | Username | Credit |
| --- | --- | :---: |
| <img src="https://media.retroachievements.org/UserPic/A.png"> | SetMaker | RA Set Author |
| <img src="https://media.retroachievements.org/UserPic/B.png"> | [Writer](https://retroachievements.org/user/Writer) | RAGuide Author |

# The Flooded Hall
The hall fills again each time you leave it. Turn the left wheel first
and wait for the **bell**.

<details>
<summary>Where the second key is</summary>

Behind the third painting, on the side with the broken lamp.
</details>

<details><summary>The boss</summary>
Hit the lantern three times. [Video](https://youtu.be/abcdefghijk)
</details>

## The Bell Stairs
- Climb to the top.
- Ring the bell.

### Lantern Master
Light every lantern in the keep.
`;

test("a guide becomes parts at its headings, with its pictures hosted where they are and its contents list left out", () => {
  const guide = parseGuide(GUIDE, "Lantern Keep");
  assert.deepEqual(guide.parts.map((part) => part.title), ["Lantern Keep", "Synopsis", "Credits", "The Flooded Hall", "The Bell Stairs", "Lantern Master"]);
  assert.deepEqual(guide.parts[0].blocks, [{ kind: "img", src: "https://media.retroachievements.org/Images/1.png", alt: "" }]);
  const synopsis = guide.parts[1].blocks;
  assert.deepEqual(synopsis, [{ kind: "row", cells: ["Set Difficulty", "7/10"] }]);
  const hall = guide.parts[3].blocks;
  assert.equal(hall[0].kind, "p");
  assert.equal(hall[0].text, "The hall fills again each time you leave it. Turn the left wheel first and wait for the bell.");
  assert.deepEqual(guide.parts[4].blocks.map((block) => block.text), ["Climb to the top.", "Ring the bell."]);
  assert.deepEqual(guide.videos, ["abcdefghijk"]);
});

test("spoilers stay as spoilers, with their own titles, and the author is the guide's, not the set's", () => {
  const guide = parseGuide(GUIDE, "Lantern Keep");
  const spoilers = spoilersOf(guide.parts[3]);
  assert.deepEqual(spoilers.map((spoiler) => spoiler.title), ["Where the second key is", "The boss"]);
  assert.equal(spoilers[0].blocks[0].text, "Behind the third painting, on the side with the broken lamp.");
  assert.notEqual(spoilers[0].id, spoilers[1].id);
  assert.equal(guide.author, "Writer");
  assert.equal(guide.authorLink, "https://retroachievements.org/user/Writer");
  assert.deepEqual(readAuthor(["**Guide Authors:** [Jacques](https://retroachievements.org/user/Jacques) and [Gnem](https://retroachievements.org/user/Gnem)"]),
    { name: "Jacques and Gnem", link: "https://retroachievements.org/user/Jacques" });
  assert.equal(readAuthor(["Set developed by cirellio, guide written by benit149"])?.name, "benit149");
  // A generic summary reads as a plain spoiler.
  const generic = parseGuide("# A\n<details>\n<summary><b>Click here</b> to toggle open this summary</summary>\nHidden\n</details>", "x");
  assert.equal(spoilersOf(generic.parts[0])[0].title, "Spoiler");
  assert.equal(youtubeId("https://www.youtube.com/watch?v=abcdefghijk&t=40"), "abcdefghijk");
  assert.equal(youtubeId("https://example.com/watch?v=abcdefghijk"), null);
  assert.equal(pageTitle("Okami-(PlayStation-2)"), "Okami (PlayStation 2)");
});

test("spoilers are closed until A, and A opens only the one in focus", () => {
  let open = null;
  open = toggleSpoiler(open, "p3s0");
  assert.equal(open, "p3s0");
  open = toggleSpoiler(open, "p3s1");
  assert.equal(open, "p3s1", "opening another closes the first");
  open = toggleSpoiler(open, "p3s1");
  assert.equal(open, null, "A on the open one closes it");
  assert.equal(toggleSpoiler("p3s0", null), "p3s0", "A on a heading changes nothing");
});

test("Up and Down go from heading to heading and to the spoilers under them, and stop at the ends", () => {
  const guide = parseGuide(GUIDE, "Lantern Keep");
  const stops = stopsOf(guide.parts);
  assert.deepEqual(stops.slice(3, 7), [{ part: 3, spoiler: null }, { part: 3, spoiler: "p3s0" }, { part: 3, spoiler: "p3s1" }, { part: 4, spoiler: null }]);
  assert.equal(moveStop(stops.length, 0, -1), 0);
  assert.equal(moveStop(stops.length, stops.length - 1, 1), stops.length - 1);
  assert.equal(moveStop(stops.length, 3, 1), 4);
  assert.equal(stopOfPart(stops, 4), 6);
});

test("each game keeps its place in its guide, for the 200 most recent games", () => {
  const places = withPlace({}, "game-1", { page: "Lantern-Keep", part: 3, offset: 120.4, at: 1 });
  assert.deepEqual(placeFor(places, "game-1", "Lantern-Keep"), { page: "Lantern-Keep", part: 3, offset: 120, at: 1 });
  assert.equal(placeFor(places, "game-1", "Another-Guide"), null, "another guide starts at its top");
  assert.equal(placeFor(places, "game-2", "Lantern-Keep"), null);
  let many = {};
  for (let at = 0; at < KEEP_PLACES + 5; at++) many = withPlace(many, `g${at}`, { page: "p", part: 1, offset: 0, at });
  assert.equal(Object.keys(many).length, KEEP_PLACES);
  assert.ok(!many.g0 && many[`g${KEEP_PLACES + 4}`], "the oldest go first");
  assert.equal(progressOf(5, 9), 63);
});

test("guide text is 52 px and about 60 letters a line", () => {
  assert.equal(lineWidth(), 1560);
  assert.equal(lettersPerLine(1560, 52), 60);
  const css = readFileSync(new URL("../screens/dock/pages/Guide.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(css, /\.guide-p \{[^}]*max-width: 30em;[^}]*font-size: calc\(52 \* var\(--gp\)\)/);
  // Nothing under 40 px at 1080p, and the bottom 96 px stay for the strip.
  const sizes = [...css.matchAll(/font-size: calc\((\d+) \* var\(--gp\)\)/g)].map((match) => Number(match[1]));
  assert.ok(sizes.length > 5 && sizes.every((size) => size >= 40), `sizes: ${sizes}`);
  assert.match(css, /\.guide-page \{[^}]*inset: 0 0 calc\(96 \* var\(--gu\)\) 0/);
  assert.ok(!css.includes(":has("), "no :has() (Aster's surfaceMarks test)");
});

test("a guide is matched by the game's RetroAchievements page first, then by title and console, and says when unsure", () => {
  const index = [
    ["Lantern-Keep-(PlayStation-2)", [4242], null, 1],
    ["Lantern-Keep-(PlayStation)", [], "ps1", 0],
    ["Lantern-Keep-[Subset-‐-Bonus]", [4243], null, 1],
    ["Okami-(PlayStation-2)", [3001], "ps2", 1],
    ["Crash-Bandicoot", [], "ps1", 0],
    ["Chrono-Trigger-Achievement-Guide", [319], "snes", 0],
  ];
  assert.deepEqual(matchGuide({ name: "Anything", raId: 4242, console: "ps1" }, index), { page: "Lantern-Keep-(PlayStation-2)", how: "link", unsure: false });
  assert.deepEqual(matchGuide({ name: "Lantern Keep", raId: null, console: "ps1" }, index), { page: "Lantern-Keep-(PlayStation)", how: "title", unsure: false });
  assert.deepEqual(matchGuide({ name: "Lantern Keep", console: "ps2" }, index), { page: "Lantern-Keep-(PlayStation-2)", how: "title", unsure: false });
  assert.equal(matchGuide({ name: "Lantern Keep", console: null }, index)?.unsure, true, "no console known: unsure");
  assert.equal(matchGuide({ name: "Okami", console: "wii" }, index), null, "another console's guide is never offered");
  assert.deepEqual(matchGuide({ name: "Okami HD", console: "ps2" }, index), { page: "Okami-(PlayStation-2)", how: "title", unsure: true });
  assert.equal(matchGuide({ name: "Crash Bandicoot 2: Cortex Strikes Back", console: "ps1" }, index), null, "never across a number");
  assert.equal(matchGuide({ name: "Chrono Trigger", console: "snes" }, index)?.page, "Chrono-Trigger-Achievement-Guide");
  assert.deepEqual(readPageName("(WIP)-Final-Fantasy-IV-(NDS)"), { title: "final fantasy 4", console: "nds", subset: false, wip: true });
  assert.equal(foldTitle("The Legend of Zelda: Ocarina of Time"), "legend of zelda ocarina of time");
  // The real index: built from the wiki, pages that link their game come back by id.
  assert.ok(RA_GUIDE_INDEX.length > 300);
  const okami = RA_GUIDE_INDEX.find((row) => row[0] === "Okami-(PlayStation-2)");
  assert.ok(okami && okami[1].includes(3001));
  assert.equal(matchGuide({ name: "x", raId: 3001 })?.page, "Okami-(PlayStation-2)");
});

test("Jarvis finds a part in the open guide only, and goes to the spoiler it names", () => {
  const guide = parseGuide(GUIDE, "Lantern Keep");
  assert.deepEqual(keyWords("Where's the second key?"), ["second", "key"]);
  assert.deepEqual(findInGuide(guide.parts, "second key"), { part: 3, spoiler: "p3s0" });
  assert.deepEqual(findInGuide(guide.parts, "the 2nd key"), { part: 3, spoiler: "p3s0" });
  assert.equal(findInGuide(guide.parts, "ring the bell")?.part, 4);
  assert.equal(findInGuide(guide.parts, "dragon boss sword"), null, "nothing that isn't there");
  // The words Jarvis hears, only while a guide is open.
  assert.deepEqual(matchCommand("Where's the second key?", { games: [], guideOpen: true }), { kind: "guide", action: "find", words: "the second key" });
  assert.equal(matchCommand("Where's the second key?", { games: [] })?.kind ?? null, null, "no guide open: home answers");
  assert.deepEqual(guideCommand("jump there"), { kind: "guide", action: "jump", words: "jump there" });
  assert.equal(guideCommand("search for hades"), null);
  assert.equal(matchCommand("pause", { games: [], guideOpen: true })?.kind, "music", "other commands are unchanged");
});

test("Jump to this part? only when an unlock is really named in a heading, and never twice for one part", () => {
  const guide = parseGuide(GUIDE, "Lantern Keep");
  const offered = new Set();
  assert.equal(partReached(guide.parts, "Lantern Master", 3, offered, "Lantern-Keep"), 5);
  offered.add(offerKey("Lantern-Keep", 5));
  assert.equal(partReached(guide.parts, "Lantern Master", 3, offered, "Lantern-Keep"), null, "never twice");
  assert.equal(partReached(guide.parts, "Lantern Master", 5, new Set(), "Lantern-Keep"), null, "not the part he's reading");
  assert.equal(partReached(guide.parts, "Master of Nothing", 0, new Set(), "Lantern-Keep"), null, "one shared word isn't enough");
  assert.equal(partReached(guide.parts, "Hall", 0, new Set(), "Lantern-Keep"), null, "a short word alone isn't a part");
});

test("What there is: the guide, the manual, a walkthrough and one link-only site; it opens on the one used last", () => {
  const options = optionsFor({ ra: { headings: ["A", "B", "The Flooded Hall", "D", "E"], part: 2, author: "Writer", unsure: false },
    manual: { pages: 24 }, video: { title: "Lantern Keep walkthrough" }, pcGame: false });
  assert.deepEqual(options.map((option) => [option.kind, option.detail, option.value]), [
    ["ra", "You stopped at The Flooded Hall", "50%"], ["manual", "From your server", "24 pages"],
    ["video", "Lantern Keep walkthrough", "On the TV"], ["link", "Opens on the TV", null]]);
  assert.equal(options[3].site, "StrategyWiki");
  assert.equal(linkSiteFor(true), "PCGamingWiki");
  assert.ok(LINK_ONLY.StrategyWiki("Okami").startsWith("https://strategywiki.org/"));
  assert.equal(optionsFor({ ra: { headings: ["A"], part: 0, author: "W", unsure: true }, manual: null, video: null, pcGame: false })[0].detail,
    "This guide may be for another version");
  assert.equal(firstView("manual", true, true), "manual");
  assert.equal(firstView("manual", true, false), "guide");
  assert.equal(firstView(undefined, false, true), "manual");
  assert.equal(firstView(undefined, false, false), "list");
});

test("only the visible part of a guide is sent, and the missable page can open it at a part", () => {
  const guide = parseGuide(GUIDE, "Lantern Keep");
  assert.deepEqual(windowOf(guide.parts, 3).parts.map((part) => part.title), ["Credits", "The Flooded Hall", "The Bell Stairs", "Lantern Master"]);
  const view = guideViewOf({ page: "Lantern-Keep", title: "Lantern Keep", author: null, link: "https://github.com/x", unsure: false, stale: false, parts: guide.parts },
    { part: 9, spoiler: null, offset: 0 });
  assert.equal(view.part, 5, "a place past the end goes to the last part");
  assert.equal(view.headings.length, 6);
  assert.equal(view.author, "the RetroAchievements community");
  assert.equal(partNamed(guide.parts, "The Bell Stairs"), 4);
  assert.equal(partNamed(guide.parts, 2), 2);
  assert.equal(partNamed(guide.parts, "nowhere"), null);
  assert.equal(GUIDE_ACTIONS.open, "guide:open");
  assert.equal(GUIDE_CHANNEL, "core-dock-guide");
});

test("a manual reads like the booklet: the cover alone, then two pages side by side", () => {
  assert.equal(spreadLine(0, 24), "1 of 24");
  assert.equal(spreadLine(5, 24), "6 and 7 of 24");
  assert.equal(spreadLine(6, 24), "6 and 7 of 24");
  assert.equal(spreadLine(23, 24), "24 of 24");
  assert.equal(turnSpread(0, 24, 1), 1);
  assert.equal(turnSpread(5, 24, 1), 7);
  assert.equal(turnSpread(1, 24, -1), 0);
  assert.equal(turnSpread(23, 24, 1), 23, "the last page stays");
  assert.equal(spreadOf(6), 5);
  assert.equal(rightOf(0, 24), null);
  assert.equal(rightOf(5, 24), 6);
});

test("the Guide page calls nothing of Tauri's: it asks the main window", () => {
  const page = readFileSync(new URL("../screens/dock/pages/Guide.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.ok(!/@tauri-apps|coreApi|from "\.\.\/\.\.\/\.\.\/\.\.\/api"/.test(page));
  assert.match(page, /id: "guide", mark: "Guide", channel: GUIDE_CHANNEL, order: 40/);
});

test("the feeder sends at most once a second, only what changed, and the last change always goes", () => {
  let now = 0;
  const sent = [];
  const timers = [];
  const sender = pacedSender((value) => sent.push(value), 1000, () => now,
    (run, wait) => { const t = { run, at: now + wait }; timers.push(t); return t; },
    (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); });
  const tick = (to) => { now = to; for (const t of [...timers]) if (t.at <= now) { timers.splice(timers.indexOf(t), 1); t.run(); } };
  sender.send({ part: 1 });
  assert.equal(sent.length, 1);
  tick(100); sender.send({ part: 1 });
  assert.equal(sent.length, 1, "nothing changed, nothing sent");
  tick(200); sender.send({ part: 2 });
  tick(300); sender.send({ part: 3 });
  assert.equal(sent.length, 1, "a change inside the second waits");
  tick(1000);
  assert.deepEqual(sent, [{ part: 1 }, { part: 3 }], "only the last change goes, after the second");
  tick(1500); sender.send({ part: 3 });
  tick(3000);
  assert.equal(sent.length, 2);
  sender.send({ part: 4 }); sender.stop();
  assert.equal(sent.length, 3);
  sender.send({ part: 5 }); sender.stop(); tick(9000);
  assert.equal(sent.length, 3, "stop drops what was waiting");
});

test("the feed carries the visible part, the list and the manual spread", () => {
  const parsed = parseGuide(GUIDE, "Test (PlayStation)");
  const state = {
    loaded: { gameId: "g1", name: "Test", pcGame: false,
      guide: { page: "Test-(PlayStation)", title: "Test", author: null, link: "https://github.com/RetroAchievements/guides/wiki/Test-(PlayStation)", unsure: false, stale: false, parts: parsed.parts },
      manual: { rom: 7, pages: 24 }, video: null },
    view: "manual", place: { part: 0, spoiler: null, offset: 0 }, manualPage: 6, manualHi: false,
    pictures: { "5-1600": "asset://6", "6-1600": "asset://7" }, moved: 2, said: null,
  };
  const feed = feedOf(state);
  assert.equal(feed.gameId, "g1");
  assert.equal(feed.view, "manual");
  assert.equal(feed.guide.author, "the RetroAchievements community");
  assert.deepEqual(feed.list.map((row) => row.kind), ["ra", "manual", "link"]);
  assert.equal(spreadLine(feed.manual.page, feed.manual.pages), "6 and 7 of 24");
  assert.equal(feed.manual.left, "asset://6");
  assert.equal(feed.manual.right, "asset://7");
  assert.equal(feedOf({ ...state, loaded: null }), null);
});
