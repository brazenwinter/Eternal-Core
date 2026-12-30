// Core 4.0.0 (his 3.5.0 tour 28: "the time to beat is missing for a new game"). Vonn, 29 Dec: "No, leave it" to IGDB, so
// HowLongToBeat stays the one source. The game view shows nothing where it has no time: no wrong number, no empty box.
// Run with: node --test src/eternal/hltb40.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("no time, no stat: the game view draws the time to beat only when HowLongToBeat gave one", () => {
  const page = read("./game/gamePage.tsx");
  assert.match(page, /if \(!game \|\| !times\) return null;/, "no times: nothing to draw");
  assert.match(page, /return goal && goal > 0 \? \{ played, goal \} : null;/, "a zero goal draws nothing either");
  const details = read("../views/Details.tsx");
  assert.match(details, /\{coreBeat && <TimeToBeatStat beat=\{coreBeat\} \/>\}/);
  const hltb = read("./hltb.ts");
  assert.match(hltb, /if \(times === undefined\) return null; \/\/ the site couldn't be read: ask again next time, cache nothing/,
    "a site that couldn't be read is never remembered as no time");
});

test("the reading says what happened, so the next tour isn't a guess, and it never pins the lookup", () => {
  const call = readFileSync(new URL("../../src-tauri/src/eternal/hltb.rs", import.meta.url), "utf8");
  assert.match(call, /the site's scripts named no search call/);
  assert.match(call, /const LOOKUP_LIMIT: Duration = Duration::from_secs\(30\);/);
  assert.match(call, /tokio::time::timeout\(LOOKUP_LIMIT, lookup_within\(name, app_id\)\)/);
  assert.doesNotMatch(call, /igdb/i, "no second source (his 29 Dec answer)");
  const page = readFileSync(new URL("../../src-tauri/src/eternal/hltb_page.rs", import.meta.url), "utf8");
  assert.match(page, /\[core\] hltb page: \{name\} found/);
});
