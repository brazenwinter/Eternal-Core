// Core 4.0.0 (boards M40Page, M40Strip, T35Monitor): the monitor's page rules. Run with: node --test src/eternal/screens/dock/pages.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { dataHasMissable, dockMarks, firstPage, friendActs, friendOrder, musicPress, nextChoice, NEWS_CHOICES, noticeAct, nothingOpen, nowStops,
  roomLook, stepMark, windowStart } from "./rules.ts";

const always = () => true;
const PAGES = [
  { id: "gauges", order: 60, shows: ({ hasData }) => hasData },
  { id: "now", order: 0, shows: always },
  { id: "notices", order: 20, shows: always },
  { id: "friends", order: 10, shows: always },
  { id: "achievements", order: 30, shows: ({ hasData }) => hasData },
  { id: "guide", order: 40, shows: ({ hasData }) => hasData },
  { id: "controller", order: 50, shows: ({ besideGame }) => besideGame },
  { id: "follow", order: 100, shows: always },
  { id: "setup", order: 110, shows: always },
];

test("the marks: in order, Gauges only with data, follow and setup never", () => {
  const data = new Set(["achievements", "guide"]);
  assert.deepEqual(dockMarks(PAGES, { besideGame: true, film: false }, (id) => data.has(id)),
    ["now", "friends", "notices", "achievements", "guide", "controller"]);
  data.add("gauges");
  assert.deepEqual(dockMarks(PAGES, { besideGame: true, film: false }, (id) => data.has(id)).at(-1), "gauges");
  // With no game: the same pages, as each page's own rule says.
  assert.deepEqual(dockMarks(PAGES, { besideGame: false, film: false }, () => false), ["now", "friends", "notices"]);
});

test("L1 and R1 go round the marks", () => {
  const marks = ["now", "friends", "notices", "guide"];
  assert.equal(stepMark(marks, "now", 1), "friends");
  assert.equal(stepMark(marks, "guide", 1), "now", "R1 past the last goes round");
  assert.equal(stepMark(marks, "now", -1), "guide", "L1 before the first goes round");
  assert.equal(stepMark(marks, "follow", 1), "now", "a page that isn't a mark starts from Now");
});

test("Left and Right on the music card skip songs; L1 and R1 never do", () => {
  assert.equal(musicPress("left", true), "music:previous");
  assert.equal(musicPress("right", true), "music:next");
  assert.equal(musicPress("a", true), "music:toggle");
  assert.equal(musicPress("left", false), null, "only on the music card");
  assert.equal(musicPress("lb", true), null);
  assert.equal(musicPress("rb", true), null);
});

test("Now's stops: the music card, then Down to the open windows or the games to start", () => {
  assert.deepEqual(nowStops("game", [{ id: "film" }, { id: "game:1" }], []), [["music"], ["window:film", "window:game:1"]]);
  assert.deepEqual(nowStops("home", [], [{ id: "a" }]), [["music"], ["start:a"]]);
  assert.deepEqual(nowStops("game", [], []), [["music"]]);
  assert.deepEqual(nowStops("music", [], []), [["music"]], "a song alone: Left and Right skip there too");
  assert.deepEqual(nowStops("stremio", [], []), [["film"]]);
  assert.deepEqual(nowStops("idle", [], []), []);
});

test("first page in a game: last used, else achievements he can miss, else the guide, else Now", () => {
  const marks = ["now", "friends", "notices", "achievements", "guide"];
  assert.equal(firstPage({ setting: "last", last: "notices", marks, missable: true }), "notices");
  assert.equal(firstPage({ setting: "last", last: null, marks, missable: true }), "achievements");
  assert.equal(firstPage({ setting: "last", last: null, marks, missable: false }), "guide");
  assert.equal(firstPage({ setting: "last", last: "gauges", marks: ["now", "friends"], missable: false }), "now", "a page that isn't there");
  assert.equal(firstPage({ setting: "achievements", last: "guide", marks, missable: false }), "achievements");
  assert.equal(firstPage({ setting: "guide", last: "achievements", marks, missable: true }), "guide");
  assert.equal(firstPage({ setting: "guide", last: null, marks: ["now"], missable: false }), "now");
  assert.equal(dataHasMissable({ missable: [{ id: 1 }] }), true);
  assert.equal(dataHasMissable({ hasMissable: true }), true);
  assert.equal(dataHasMissable({ missable: [] }), false);
  assert.equal(dataHasMissable(null), false);
});

test("a page he keeps wins over a film's darkness: it stays, dimmed", () => {
  assert.deepEqual(roomLook({ dark: true, dimmed: false, overlay: 0 }, false), { black: true, dimmed: false, overlay: 0 });
  assert.deepEqual(roomLook({ dark: true, dimmed: false, overlay: 0 }, true), { black: false, dimmed: true, overlay: 0 });
  assert.deepEqual(roomLook({ dark: false, dimmed: true, overlay: 0.4 }, false), { black: false, dimmed: true, overlay: 0.4 });
  assert.deepEqual(roomLook({ overlay: 7 }, false), { black: false, dimmed: false, overlay: 1 }, "the dark layer stays between 0 and 1");
  assert.deepEqual(roomLook(null, false), { black: false, dimmed: false, overlay: 0 }, "no room slice: as today");
});

test("nothing open: Now beside a game or at Home; a film, a kept page and other pages are open", () => {
  assert.equal(nothingOpen({ page: "now", feedPage: "game", kept: null }), true);
  assert.equal(nothingOpen({ page: "now", feedPage: "home", kept: null }), true);
  assert.equal(nothingOpen({ page: "now", feedPage: "stremio", kept: null }), false);
  assert.equal(nothingOpen({ page: "guide", feedPage: "game", kept: null }), false);
  assert.equal(nothingOpen({ page: "now", feedPage: "game", kept: "now" }), false);
});

test("a friend: Message only where Core can send, Join only where the game allows it, always Open on the TV", () => {
  assert.deepEqual(friendActs({ message: true, join: false }), ["message", "open"]);
  assert.deepEqual(friendActs({ message: false, join: false }), ["open"], "Discord: Open on the TV only");
  assert.deepEqual(friendActs({ message: true, join: true }), ["message", "join", "open"]);
  const order = friendOrder([{ name: "Tess", playing: false }, { name: "Kai", playing: true }, { name: "Jun", playing: false }, { name: "Rhea", playing: true }]);
  assert.deepEqual(order.map((friend) => friend.name), ["Kai", "Rhea", "Jun", "Tess"], "playing first, then by name");
  // Four at a time: the window follows the ring.
  assert.equal(windowStart(0, 0, 4, 10), 0);
  assert.equal(windowStart(4, 0, 4, 10), 1);
  assert.equal(windowStart(1, 3, 4, 10), 1);
  assert.equal(windowStart(2, 0, 4, 3), 0);
});

test("what A does with a notice", () => {
  assert.deepEqual(noticeAct({ category: "installs", media: { gameId: "g1" } }), { act: "start", word: "Start it" });
  assert.deepEqual(noticeAct({ category: "steamFriends", media: { kind: "message" } }), { act: "answer", word: "Answer" });
  assert.deepEqual(noticeAct({ category: "achievements", media: {} }), { act: "see", word: "See it" });
  assert.deepEqual(noticeAct({ category: "system", media: { eventId: "score:nba:1" } }), { act: "watch", word: "Watch" });
  assert.deepEqual(noticeAct({ category: "installs", tone: "warn", media: { gameId: "g1" } }), { act: "open", word: "See it" }, "a failed install isn't started");
  assert.deepEqual(noticeAct({ category: "system" }), { act: "open", word: "See it" });
});

test("X sheet choices go round", () => {
  assert.equal(nextChoice(NEWS_CHOICES, "strip"), "card");
  assert.equal(nextChoice(NEWS_CHOICES, "off"), "strip");
  assert.equal(nextChoice(NEWS_CHOICES, undefined), "strip");
});
