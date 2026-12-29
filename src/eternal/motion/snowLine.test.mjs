// Core 3.5.0 (his 3.4.0 tour 5, "snow line under clock can be removed, I don't like it"): no snow line under the clock on any
// page; the garland and the falling snow stay.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the snow line under the clock is gone, the garland and the falling snow stay", () => {
  const canon = read("./canon.tsx");
  assert.doesNotMatch(canon, /SnowLine|is-snow|core-canon-snowline/);
  assert.match(canon, /core-canon-strip is-garland/);
  assert.match(canon, /core-canon-snow is-near/);
  assert.doesNotMatch(read("./motion.css"), /\.core-canon-strip\.is-snow/);
});
