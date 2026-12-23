// Core 2.4.0: the search bar no longer lists what the tabs under it say.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { searchPlaceholder } from "./placeholder.ts";

test("the bar says Search, or the screen it came from", () => {
  assert.equal(searchPlaceholder("home"), "Search");
  assert.equal(searchPlaceholder(undefined), "Search");
  assert.equal(searchPlaceholder("library"), "Search the Library");
  assert.equal(searchPlaceholder("settings"), "Search Settings");
});

test("the bar never repeats the tabs, and the sources tab is short", () => {
  const search = readFileSync(new URL("./CoreSearch.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.ok(!search.includes("Games, apps, store, music, shows, settings, Jarvis"));
  const sources = readFileSync(new URL("./sources.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(sources, /id: "sources", label: "Sources"/);
  assert.ok(!sources.includes("From your sources"));
});
