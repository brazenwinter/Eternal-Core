// Core 2.3.0: Steam's own type decides what's a tool (Quick Resume, the Home rail, Now Playing).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isToolType } from "./eternal/steamTypeRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("Steam's tools and applications aren't games; games, demos, playtests and unknowns are", () => {
  for (const kind of ["Tool", "application", "Config", "DLC", "Music", "Video", " tool "]) assert.ok(isToolType(kind), kind);
  for (const kind of ["Game", "game", "Demo", "Beta", "Mod", "", null, undefined]) assert.equal(isToolType(kind), false, String(kind));
});

test("the front end and Rust agree on the list", () => {
  const rust = read("../src-tauri/src/eternal/steam_types.rs");
  const block = rust.slice(rust.indexOf("pub fn is_tool_type"), rust.indexOf("fn read_types"));
  const rustKinds = [...block.matchAll(/"([a-z]+)"/g)].map((match) => match[1]).sort();
  const ts = read("./eternal/steamTypeRules.ts");
  const tsKinds = [...ts.slice(ts.indexOf("new Set(["), ts.indexOf("]);")).matchAll(/"([a-z]+)"/g)].map((match) => match[1]).sort();
  assert.deepEqual(tsKinds, rustKinds);
});

test("isTool asks Steam's type, and the command is registered on the eternal plugin", () => {
  assert.match(read("./eternal/utilities.ts"), /isSteamNonGame\(game\)/);
  assert.match(read("../src-tauri/src/eternal/mod.rs"), /steam_types::steam_app_types/);
  assert.match(read("../src-tauri/src/eternal/build_support.rs"), /"steam_app_types"/);
});
