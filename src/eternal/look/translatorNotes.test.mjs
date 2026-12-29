// Core 3.5.0 (3.4.0 tour note 9, "Installed (collection)" on the Library's tab): an English key can carry a note for
// translators in brackets, and English shows the key itself unless i18n.ts gives it its English words. This catches any
// such key the code uses that English would show with its note.
// Run with: node --test src/eternal/look/translatorNotes.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
/** Words that only ever tell a translator which sense is meant, never words a player should read. */
const NOTE = /^(.+) \((collection|noun|verb|singular|plural|button|title|menu|tab|action|adjective|label|context|short|header|heading|filter|category|status|one game|games)\)$/;

function files(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) { if (name !== "locales" && name !== "node_modules") files(path, out); }
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) && !/\.d\.ts$/.test(name)) out.push(path);
  }
  return out;
}

test("every key with a translator's note has its own English words", () => {
  const i18n = read(join(SRC, "i18n.ts"));
  const english = /const CATALOGS[^=]*= \{ en: \{([^}]*)\} \}/.exec(i18n)?.[1] ?? "";
  const mapped = new Set([...english.matchAll(/"([^"]+)":\s*"[^"]+"/g)].map((match) => match[1]));
  assert.ok(mapped.has("Installed (collection)"), "the Library's tab reads Installed");
  const found = new Map();
  for (const path of files(SRC)) {
    for (const match of read(path).matchAll(/"([^"\n]{2,80})"/g)) {
      if (NOTE.test(match[1])) found.set(match[1], path.slice(SRC.length));
    }
  }
  const shown = [...found].filter(([key]) => !mapped.has(key));
  assert.deepEqual(shown, [], "these would show their translator's note in English");
});

test("English reads its own words before the language is set", () => {
  const i18n = read(join(SRC, "i18n.ts"));
  assert.match(i18n, /let catalog: Catalog = CATALOGS\.en;/);
});
