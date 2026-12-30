import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const src = dirname(fileURLToPath(import.meta.url));
const styles = (folder) => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => entry.isDirectory()
  ? styles(join(folder, entry.name)) : entry.name.endsWith(".css") ? [join(folder, entry.name)] : []);

/** The elements a whole page hangs from. */
const PAGE = /(?:^|[\s>+~(,}])(?:html|body|main|#root|\.(?:app|aster-scene|view|aster-tab-page|aster-modal|music-bp|music-provider|music-provider-browse|spotify-browse|cinema-page|music-provider-page-scroll|setup-scroll-viewport|cinema-scroll|library|library-viewport|grid-scroll))(?:[.#[:][^\s>+~,{}]*)?$/;

test("no page-sized element is watched by a :has() rule", () => {
  const found = [];
  for (const file of styles(src)) {
    const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const { index } of text.matchAll(/:has\(/g)) {
      // The part of the selector the condition is written on: `.app:is(.a, :has(` is still written on `.app`.
      let before = text.slice(Math.max(text.lastIndexOf("{", index), text.lastIndexOf("}", index), text.lastIndexOf(";", index)) + 1, index);
      for (let open; (open = /:(?:is|not|where)\((?:[^()]|\([^()]*\))*$/.exec(before));) before = before.slice(0, open.index);
      if (PAGE.test(before)) found.push(file.slice(src.length + 1) + ": " + text.slice(index - 60, index + 50).replace(/\s+/g, " "));
    }
  }
  assert.deepEqual(found, []);
});
