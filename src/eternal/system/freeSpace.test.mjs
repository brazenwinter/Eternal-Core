// Core 3.5.0 (drawing 51): Free up space in Health, the Recycle Bin question, signing in, the update mark.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { freeRows, freeTotal, recycledSummary } from "./freeSpaceModel.ts";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("rows come in the drawing's order, empty ones left out", () => {
  const rows = freeRows([{ id: "recycle", bytes: 11 }, { id: "temporary", bytes: 6 }, { id: "graphics", bytes: 0 }, { id: "forge", bytes: 1 }]);
  assert.deepEqual(rows.map((row) => row.id), ["temporary", "forge", "recycle"]);
  assert.equal(freeTotal(rows), 18);
});

test("the Recycle Bin names what Core put there", () => {
  const entry = (kind, name = "x") => ({ kind, name, bytes: 1, at: 1 });
  assert.equal(recycledSummary([entry("film"), entry("film"), entry("mod"), entry("mod"), entry("mod"), entry("game", "Tide Runner.chd")]),
    "2 films you stopped halfway, 3 old mod versions, and an old copy of Tide Runner");
  assert.equal(recycledSummary([entry("mod")]), "1 old mod version");
  assert.equal(recycledSummary([]), "");
});

test("Not now comes first on both risky questions", () => {
  const page = source("./FreeSpacePage.tsx");
  assert.match(page, /initialId="not-now"/);
  assert.ok(page.indexOf('id: "not-now"') < page.indexOf('id: "empty"'));
  const settings = source("../../views/Settings.tsx");
  assert.match(settings, /cancelLabel=\{signInWords\.notNow\(\)\} cancelFirst initialAction="cancel"/);
  const words = source("./signIn.ts");
  assert.match(words, /t\("Sign in to Windows by itself"\)/);
  assert.match(words, /t\("Needs the first switch"\)/);
  assert.match(words, /t\("Turns on with the first switch"\)/);
  // The switch comes in off: Rust refuses sign-in until Core's own switch is on, and it is set only after his answer.
  assert.match(source("../settings.ts"), /windowsSignIn: false,/);
  assert.match(source("../../../src-tauri/src/console_logon.rs"), /windows_sign_in\(&app\)/);
});

test("Free up space lives in Health and Core notes what it puts in the bin", () => {
  assert.match(source("./HealthPage.tsx"), /<FreeSpacePage/);
  assert.match(source("../../../src-tauri/src/eternal/rom_files.rs"), /recycled::note\(&sizes\)/);
  assert.match(source("../../../src-tauri/src/eternal/captures.rs"), /recycled::note/);
});

test("the update mark and Update beside Play", () => {
  assert.match(source("../../components/Cover.tsx"), /className="core-cover-update"/);
  // The cover's arrow has a class of its own: .core-update-mark is the keyhole on Core's own update screen (shell/eye.tsx).
  assert.doesNotMatch(source("../aster13/aster13.css"), /\.core-update-mark/);
  assert.match(source("../../views/Details.tsx"), /actions\.splice\(play \+ 1, 0, updateAction\)/);
});
