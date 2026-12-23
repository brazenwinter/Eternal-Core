// Core 2.5.0 (2.4.0 tour): "search bar should always match Jarvis color"; "Lossless scaling always first in recently played".
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the field, the mic, the voice bars and Jarvis's card are cyan, focused or not", () => {
  const css = read("./core-search.css");
  const tail = css.slice(css.indexOf("/* 2.5.0"));
  assert.match(tail, /--core-s-cyan: var\(--core-jarvis-cyan, #3FD0E0\)/);
  for (const rule of [".core-s-bar .core-s-field .setup-input-field {", ".core-s-bar .core-s-field.is-focused .setup-input-field {", ".core-s-mic {",
    ".core-s-mic.is-focused {", ".core-s-mic.is-live {", ".core-s-wave i {", ".core-s-jarvis {", ".core-s-jarvis.is-focused {"]) {
    const at = tail.indexOf(rule);
    assert.ok(at >= 0, rule);
    assert.match(tail.slice(at, tail.indexOf("}", at)), /--core-s-cyan/, rule);
  }
});

test("tools (Lossless Scaling, launchers, Steam's applications) are never Recently played", () => {
  const search = read("../search.tsx");
  assert.match(search, /!isTool\(game\) && !!game\.lastPlayed/);
  assert.match(read("./jarvis.ts"), /!isTool\(entry\) && !!entry\.lastPlayed/);
  assert.match(read("../utilities.ts"), /lossless scaling/, "Lossless Scaling is a tool by name too");
});

// 3.0.0 (2.5.0 tour, review L5): the inner text box draws no grey border, corners or crimson ring of its own.
test("the search bar is one cyan field: the text box inside draws nothing of its own", () => {
  const css = read("./core-search.css");
  const tail = css.slice(css.indexOf("/* 3.0.0"));
  assert.match(tail, /\.core-s-field input\.prompt-input\.is-focused \{/);
  const rule = tail.slice(tail.indexOf("{"), tail.indexOf("}"));
  for (const part of ["border: 0", "outline: none", "box-shadow: none !important", "border-radius: inherit", "background: transparent"]) assert.ok(rule.includes(part), part);
  assert.match(tail, /\.core-search\.is-typing \.core-s-bar \.core-s-field \.setup-input-field \{ box-shadow: 0 0 0 3px var\(--core-s-cyan\)/, "the outer field shows focus while typing");
});
