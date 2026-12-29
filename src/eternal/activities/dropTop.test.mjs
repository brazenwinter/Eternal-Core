// Core 3.4.0: Up at the drop's first row goes back to Tonight's games; the page (hold R3) uses the drop's three groups.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { handUpToAbove, reportDropAbove, useDropTop } from "./dropTop.ts";

test("Up hands the focus to the block above only when it shows rows", () => {
  reportDropAbove(0, false);
  assert.equal(handUpToAbove(), false);
  reportDropAbove(2, false);
  const before = useDropTop.getState().up;
  assert.equal(handUpToAbove(), true);
  assert.equal(useDropTop.getState().up, before + 1);
  assert.equal(useDropTop.getState().focusAbove, true);
  reportDropAbove(2, false); // Down at its last row gave the focus back
  assert.equal(useDropTop.getState().focusAbove, false);
});

test("the Activities page and the drop share one set of groups", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const page = read("./ActivitiesPage.tsx");
  const drop = read("../shell/CoreActivities.tsx");
  for (const source of [page, drop]) assert.match(source, /groupRows\(\{/);
  assert.match(page, /toggleFold\(selectedRow\.id\)/);
  assert.match(drop, /handUpToAbove\(\)/);
});
