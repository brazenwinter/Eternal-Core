// Core 2.4.0: a show's own autoplay and preferred source (X's Options on the show).
import assert from "node:assert/strict";
import test from "node:test";
import { keepShows, nextSource, orderWithShow, showAutoplay } from "./showRules.ts";

test("the show's add-on goes first, the rest keep their order", () => {
  assert.deepEqual(orderWithShow(["Torrentio", "Comet", "MediaFusion"], "mediafusion"), ["mediafusion", "Torrentio", "Comet"]);
  assert.deepEqual(orderWithShow(["Torrentio"], undefined), ["Torrentio"]);
});

test("the show's autoplay wins over Settings', unset follows Settings", () => {
  assert.equal(showAutoplay({ autoplay: false }, true), false);
  assert.equal(showAutoplay(undefined, true), true);
  assert.equal(showAutoplay({}, false), false);
});

test("Preferred source turns through the add-ons and back to none", () => {
  assert.equal(nextSource(["A", "B"], undefined), "A");
  assert.equal(nextSource(["A", "B"], "A"), "B");
  assert.equal(nextSource(["A", "B"], "B"), undefined);
});

test("kept choices drop an emptied show and stay capped", () => {
  assert.deepEqual(keepShows({ a: { autoplay: false } }, "a", { autoplay: undefined }), {});
  const many = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`s${i}`, { source: "X" }]));
  assert.deepEqual(Object.keys(keepShows(many, "new", { autoplay: true }, 3)), ["s3", "s4", "new"]);
});
