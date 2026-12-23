// Core 3.0.0 (2.5.0 tour, review L6): update rows show real art (or the store's icon), never a blank dark square, and a
// long title or "Steam scheduled it for …" wraps to a second line before it's cut.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { updateArtSources } from "./updateArt.ts";

test("the library game's art first, then the update's cover, then Steam's own art for the app", () => {
  const game = { art: { squareCover: ["C:/covers/sq.png"], cover: ["C:/covers/p.png"] } };
  assert.deepEqual(updateArtSources({ id: "steam:440", source: "steam", coverUrl: "C:/covers/sq.png" }, game), [
    "C:/covers/sq.png", "C:/covers/p.png",
    "https://cdn.cloudflare.steamstatic.com/steam/apps/440/library_600x900.jpg",
    "https://cdn.cloudflare.steamstatic.com/steam/apps/440/header.jpg"]);
});

test("a Steam app that isn't a library game still gets Steam's art; another store with nothing gets its icon (empty list)", () => {
  assert.equal(updateArtSources({ id: "steam:228980", source: "steam" }, undefined).length, 2);
  assert.deepEqual(updateArtSources({ id: "gog:1", source: "gog" }, undefined), []);
});

test("the row draws through Core's picture loader with the store icon as fallback, and wraps before it cuts", () => {
  const model = readFileSync(new URL("./model.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(model, /srcs=\{art\} fallback=\{storeIcon\}/);
  assert.doesNotMatch(model, /<img className="activity-art-image" src=\{game\.coverUrl\}/);
  const css = readFileSync(new URL("../shell/core-activities.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(css, /\.core-update-info \.activity-title\[data-still\], \.core-update-info > \.activity-row-detail \{[^}]*-webkit-line-clamp: 2/);
  assert.match(css, /\.core-drophead-canon \{/);
  assert.match(readFileSync(new URL("./ClockHeader.tsx", import.meta.url), "utf8"), /<div className="core-drophead-canon"><CanonCountdownLine \/><\/div>/);
});
