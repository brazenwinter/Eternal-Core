// Run with: node --test src/eternal/voice/speakRules.test.mjs
// Core 3.2.0 (board M32Speak): the Speak key's rules (speakRules.ts) and its place in Aster's keyboard.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { insertAt, speakAllowed, withSpeakKey, withWords } from "./speakRules.ts";

test("never on a password, a code or a sign-in", () => {
  assert.equal(speakAllowed({ type: "text", placeholder: "Search music" }), true);
  assert.equal(speakAllowed({ type: "password" }), false);
  assert.equal(speakAllowed({ type: "email" }), false);
  assert.equal(speakAllowed({ type: "text", autocomplete: "one-time-code" }), false);
  assert.equal(speakAllowed({ type: "text", autocomplete: "username" }), false);
  assert.equal(speakAllowed({ type: "text", inputMode: "numeric" }), false);
  assert.equal(speakAllowed({ type: "text", name: "pin_code" }), false);
  assert.equal(speakAllowed({ type: "text", label: "API key" }), false);
  assert.equal(speakAllowed({ type: "text", around: "RomM username Kept in Windows' Credential Manager." }), false);
  assert.equal(speakAllowed({ type: "text", around: "Pair a device The four digits Moonlight shows on the other screen." }), false);
  assert.equal(speakAllowed({ type: "text", around: "Sign in to YouTube Music" }), false);
  assert.equal(speakAllowed({ type: "text", secret: true }), false);
  assert.equal(speakAllowed({ type: "text", around: "Your club name As the club's leaderboard shows it." }), true);
  assert.equal(speakAllowed({ type: "text", label: "Keyboard" }), true, "a word that only starts with key");
});

test("the key sits by Space and the row keeps ten columns", () => {
  const single = [{ id: "shift", label: "Uppercase", width: 2 }, { id: "symbols", label: "Symbols", width: 1 }, { id: "space", label: "Space", width: 3 },
    { id: "back", label: "Delete", width: 2 }, { id: "done", label: "Enter", width: 2 }];
  const row = withSpeakKey(single, true);
  assert.deepEqual(row.map((key) => key.id), ["shift", "symbols", "speak", "space", "back", "done"]);
  assert.equal(row.reduce((sum, key) => sum + key.width, 0), 10);
  assert.equal(withSpeakKey(single, false), single, "no key: the row exactly as it was");
  const multi = [{ id: "shift", label: "Uppercase", width: 2 }, { id: "symbols", label: "Symbols", width: 1 }, { id: "space", label: "Space", width: 2 },
    { id: "back", label: "Delete", width: 2 }, { id: "newline", label: "New line", width: 1 }, { id: "done", label: "Done", width: 2 }];
  const rows = withSpeakKey(multi, true);
  assert.equal(rows.reduce((sum, key) => sum + key.width, 0), 10);
  assert.ok(rows.findIndex((key) => key.id === "speak") === rows.findIndex((key) => key.id === "space") - 1);
});

test("words go in at the cursor, replacing the last words, within the length", () => {
  const at = insertAt("tide", 4);
  assert.deepEqual(at, { before: "tide", spacer: " ", after: "" });
  assert.deepEqual(withWords(at, "and"), { value: "tide and", caret: 8 });
  assert.deepEqual(withWords(at, "and timber"), { value: "tide and timber", caret: 15 }, "the words so far replace the last ones");
  assert.deepEqual(withWords(insertAt("", 0), "hello"), { value: "hello", caret: 5 });
  assert.deepEqual(withWords(insertAt("ab cd", 3), "x"), { value: "ab x cd", caret: 4 });
  assert.deepEqual(withWords(insertAt("abc", null), "defgh", 6), { value: "abc de", caret: 6 });
});

test("Aster's keyboard only gains a small hook (UPSTREAM.md lists it)", () => {
  const source = readFileSync(new URL("../../components/Keyboard.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.ok(source.includes("useSpeakKey({ field, value, onChange, maxLength, external: !!external })"));
  assert.ok(source.includes("withSpeakKey"));
  const speak = readFileSync(new URL("./SpeakKey.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  // His words go into the field only: the log carries events, never the words.
  for (const call of speak.match(/\blog\(([^;]*)\);/g) ?? []) {
    assert.ok(!/heard\.text|\$\{words|\$\{heard\.text|\(words\)|\(next/.test(call), call);
  }
});
