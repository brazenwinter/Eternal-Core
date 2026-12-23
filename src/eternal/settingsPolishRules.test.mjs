// Run with: node --experimental-strip-types --test src/eternal/settingsPolishRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { CATEGORY_GROUPS, CATEGORY_LINES, groupCategories } from "./settingsPolishRules.ts";

const settings = readFileSync(new URL("../views/Settings.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const ids = [...settings.slice(settings.indexOf("const CATEGORIES = ["), settings.indexOf("] as const;")).matchAll(/\["(\w+)", "/g)].map((match) => match[1]);

test("every Settings category has a line and a group", () => {
  assert.ok(ids.length >= 14);
  for (const id of ids) {
    assert.ok(CATEGORY_LINES[id], `a line for ${id}`);
    assert.ok(CATEGORY_GROUPS.some(([, list]) => list.includes(id)), `a group for ${id}`);
  }
});

test("lines are short and plain (no em dashes)", () => {
  for (const line of Object.values(CATEGORY_LINES)) {
    assert.ok(line.length <= 32, line);
    assert.ok(!line.includes("\u2014"), line);
  }
});

test("grouping keeps every category once, headings on the first of each group", () => {
  const shown = [["appearance"], ["video"], ["library"], ["music"], ["system"], ["mystery"]];
  const out = groupCategories(shown);
  assert.deepEqual(out.map((entry) => entry.category[0]), ["appearance", "video", "library", "music", "system", "mystery"]);
  assert.deepEqual(out.map((entry) => entry.heading ?? null), ["Look and sound", null, "Games", "Music", "System", null]);
});

// Core 2.5.0 (2.4.0 tour, photos 9486 and 9487).
test("no Search Settings pill in the title (Y still searches; the results line says what)", () => {
  assert.ok(!settings.includes("CoreSettingsSearch"));
  assert.match(settings, /Results for «\{query\}»/);
  const polish = readFileSync(new URL("./settingsPolish.tsx", import.meta.url), "utf8");
  assert.ok(!polish.includes("export function CoreSettingsSearch"));
});

test("category boxes show focus with the ring alone, no white line over their second line", () => {
  const css = readFileSync(new URL("./settings-polish.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.ok(!css.includes(".core-settings-search"));
  assert.match(css, /\.raised-key-scope \.settings-cat\.raised-key\.is-focused:not\(:disabled\) \{\n  background-image: var\(--raised-key-face, none\) !important;/);
});
