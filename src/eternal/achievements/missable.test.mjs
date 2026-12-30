// Core 4.0.0 (play slice, board M40Missable): the monitor's Achievements page rules. Run with: node --test src/eternal/achievements/missable.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { MIN_SAMPLES, aboutText, achievementsData, atText, dueWarnings, joinMarks, missableOrder, mostHave, rememberWarned, shownSeconds, warningItem } from "./missable.ts";

const item = (name, extra = {}) => ({ name, description: `${name} words`, icon: null, unlocked: false, secret: false, progress: null, rarity: null,
  missable: false, medianSeconds: null, samples: 0, ...extra });
const H = 3600;

test("the ones you can miss come first, soonest first; those without a time after them", () => {
  const items = [item("Bell Ringer", { progress: { current: 4, target: 7 } }), item("Not a Drop", { missable: true, medianSeconds: 9 * H, samples: 80 }),
    item("Nine Lanterns", { missable: true, medianSeconds: 6 * H, samples: 140 }), item("No Time", { missable: true }),
    item("Done Already", { missable: true, unlocked: true, medianSeconds: H, samples: 99 })];
  assert.deepEqual(missableOrder(items).map((entry) => entry.name), ["Nine Lanterns", "Not a Drop", "No Time"]);
  const page = achievementsData("g1", items, 5 * H + 20 * 60, false);
  assert.equal(page.count, "1 of 5");
  assert.equal(page.sections[0].title, "You can still miss these");
  assert.equal(page.sections[0].rows[0].when, "About 6 h in");
  assert.equal(page.sections[0].rows[0].at, "You\u2019re at 5 h 20");
  assert.equal(page.sections[0].rows[1].at, null, "only the first one with a time says where he is");
  assert.equal(page.sections[0].rows[2].when, null, "no time from RetroAchievements: the line stays hidden");
  assert.equal(page.sections[1].title, "Any time");
  assert.equal(page.sections[1].rows[0].progress, "4 of 7");
});

test("a time stays hidden when too few players make it up", () => {
  assert.equal(shownSeconds({ medianSeconds: 6 * H, samples: MIN_SAMPLES - 1 }), null);
  assert.equal(shownSeconds({ medianSeconds: 6 * H, samples: MIN_SAMPLES }), 6 * H);
  assert.equal(shownSeconds({ medianSeconds: null, samples: 500 }), null);
  const page = achievementsData("g1", [item("Thin", { missable: true, medianSeconds: 2 * H, samples: 3 })], 0, false);
  assert.equal(page.sections[0].rows[0].when, null);
});

test("one warning each, about half an hour before its time, and never again", () => {
  const lanterns = item("Nine Lanterns", { missable: true, medianSeconds: 6 * H, samples: 140 });
  const thin = item("Thin", { missable: true, medianSeconds: 6 * H, samples: 2 });
  assert.equal(dueWarnings("g1", [lanterns, thin], 5 * H + 20 * 60, new Set()).length, 0, "too early (40 min ahead)");
  assert.deepEqual(dueWarnings("g1", [lanterns, thin], 5 * H + 31 * 60, new Set()).map((entry) => entry.name), ["Nine Lanterns"]);
  assert.equal(dueWarnings("g1", [lanterns], 5 * H + 31 * 60, new Set(["g1:Nine Lanterns"])).length, 0, "already warned");
  assert.equal(dueWarnings("g1", [lanterns], 7 * H, new Set()).length, 0, "long past: only the page shows it");
  assert.equal(dueWarnings("g1", [{ ...lanterns, unlocked: true }], 5 * H + 45 * 60, new Set()).length, 0);
  const strip = warningItem("g1", lanterns);
  assert.equal(strip.kind, "missable");
  assert.equal(strip.title, "You can miss Nine Lanterns.");
  assert.equal(strip.detail, "Usually about 6 h in");
  assert.equal(warningItem("g1", { ...lanterns, secret: true }).title, "You can miss a hidden achievement.");
  assert.deepEqual(rememberWarned(["a", "b"], "a"), ["b", "a"]);
  assert.equal(rememberWarned(Array.from({ length: 400 }, (_, n) => `k${n}`), "new").length, 400);
});

test("Steam: the ones most players have and he doesn't, the most common first; hidden ones stay hidden", () => {
  const items = [item("Common", { rarity: 81 }), item("Rare", { rarity: 3 }), item("Half", { rarity: 50 }), item("Have", { rarity: 90, unlocked: true }),
    item("Secret", { rarity: 66, secret: true })];
  assert.deepEqual(mostHave(items).map((entry) => entry.name), ["Common", "Secret", "Half"]);
  const page = achievementsData("s1", items, 0, true);
  assert.equal(page.sections.length, 1);
  assert.equal(page.sections[0].title, "Most players have these");
  assert.equal(page.sections[0].rows[0].when, "81% have it");
  assert.equal(page.sections[0].rows[1].hidden, true);
});

test("time words", () => {
  assert.equal(aboutText(6 * H + 10 * 60), "About 6 h in");
  assert.equal(aboutText(90 * 60), "About 1 h 30 in");
  assert.equal(aboutText(40 * 60), "About 40 min in");
  assert.equal(atText(5 * H + 5 * 60), "You\u2019re at 5 h 05");
  assert.equal(atText(40 * 60), "You\u2019re at 40 min");
});

test("RetroAchievements' marks join the list by title", () => {
  const joined = joinMarks([{ name: "Nine Lanterns", description: "d", icon: null, unlocked: false }, { name: "Other", description: "", icon: "x", unlocked: true }],
    [{ title: "Nine Lanterns", missable: false, medianSeconds: 21600, samples: 140 }], [{ title: "Nine Lanterns", missable: true, rarity: 12 }]);
  assert.equal(joined[0].missable, true);
  assert.equal(joined[0].medianSeconds, 21600);
  assert.equal(joined[0].rarity, 12);
  assert.equal(joined[1].missable, false);
});
