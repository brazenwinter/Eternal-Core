// Core 3.3.0: a search in Settings finds what the pages show, once, and Core's own search only names pages and rows that exist.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { pagesOnce } from "./settingsSearchRules.ts";

const src = fileURLToPath(new URL("..", import.meta.url));
const read = (path) => readFileSync(join(src, path), "utf8");

test("a row found on two pages shows once, on the first; groups and rows without an id stay", () => {
  const pages = pagesOnce([
    { id: "a", label: "A", rows: [{ kind: "group" }, { kind: "toggle", id: "x" }, { kind: "button", id: "y" }] },
    { id: "b", label: "B", rows: [{ kind: "group" }, { kind: "button", id: "y" }, { kind: "button", id: "z" }] },
  ]);
  assert.deepEqual(pages.map((page) => page.rows.map((row) => row.id ?? row.kind)), [["group", "x", "y"], ["group", "z"]]);
});

test("Settings' search asks Core's pages for their rows, never Aster's raw sections", () => {
  const settings = read("views/Settings.tsx");
  assert.ok(settings.includes("of searchedPages(shownCategories, sections,"));
  assert.ok(!/for \(const \[id, label\] of CATEGORIES\) \{\s*const matches = sections/.test(settings));
  // Results are shown as found: they don't go through the open page's changes a second time.
  assert.ok(settings.includes("const rows = searchRows ?? coreSettingsRows(category, sections[category],"));
});

test("Core's search only offers settings that are there", () => {
  const list = read("eternal/search/sources.ts");
  const body = list.slice(list.indexOf("const SETTINGS"), list.indexOf("export function settings("));
  const entries = [...body.matchAll(/\["([^"]+)", "(\w+)"(?:, (?:undefined|"([\w-]+)"))?/g)];
  assert.ok(entries.length > 35);
  const hidden = ["gaming", "gameThemes", "devices"];
  const files = [];
  const walk = (folder) => { for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) { if (entry.name !== "locales" && entry.name !== "search") walk(path); }
    else if (/\.tsx?$/.test(entry.name)) files.push(readFileSync(path, "utf8"));
  } };
  walk(src);
  const all = files.join("\n");
  const settings = read("views/Settings.tsx");
  for (const [, label, category, row] of entries) {
    assert.ok(!hidden.includes(category), `${label}: ${category} isn't a page in Core`);
    assert.ok(settings.includes(`["${category}", "`), `${label}: no page ${category}`);
    if (row) assert.ok(all.includes(`"${row}"`), `${label}: no row ${row}`);
  }
});
