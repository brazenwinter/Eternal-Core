// Core 4.0.0 (his 3.5.0 tour 19, drawing 72): picture in picture keeps a place per game, a new game starts with the
// place used last, and one line decides which is louder (three zones: the film, both as they are, the game).
// Run with: node --test src/eternal/media/pipGames.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { BALANCE_DEFAULT, balanceFor, balanceLevels, balanceLine, balanceZone, clampBalance, keepPlace, LAST, placeFor, placeWords } from "./pipGames.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const fallback = { corner: "bottom-right", size: "medium" };

test("the place is kept per game, and a new game starts with the place used last", () => {
  let places = null;
  assert.deepEqual(placeFor("ember", places, fallback), { ...fallback, kept: false });
  places = keepPlace(places, "ember", { corner: "top-left", size: "small" });
  assert.deepEqual(placeFor("ember", places, fallback), { corner: "top-left", size: "small", kept: true });
  // A new game: the place used last, not yet its own.
  assert.deepEqual(placeFor("harbor", places, fallback), { corner: "top-left", size: "small", kept: false });
  places = keepPlace(places, "harbor", { corner: "bottom-right", size: "large" });
  assert.deepEqual(placeFor("ember", places, fallback), { corner: "top-left", size: "small", kept: true }, "each game keeps its own");
  assert.deepEqual(places[LAST], { corner: "bottom-right", size: "large" });
  assert.deepEqual(placeFor("ember", { ember: { corner: "nowhere", size: "small" } }, fallback), { ...fallback, kept: false });
  assert.deepEqual(placeWords({ corner: "top-left", size: "small" }, true, "Ember Reach"), { title: "Kept for Ember Reach", value: "Top left, small" });
  assert.equal(placeWords({ corner: "top-left", size: "small" }, true, null).title, "Kept for this game", "an adult game is never named");
});

test("which is louder: three zones, the middle plays both as they are", () => {
  assert.equal(balanceZone(0), "film");
  assert.equal(balanceZone(40), "film");
  assert.equal(balanceZone(45), "both");
  assert.equal(balanceZone(50), "both");
  assert.equal(balanceZone(55), "both");
  assert.equal(balanceZone(60), "game");
  assert.deepEqual(balanceLevels(50), { film: 1, game: 1 });
  // Toward the film the game gets quieter, toward the game the film does.
  const film = balanceLevels(20);
  assert.equal(film.film, 1);
  assert.ok(film.game < balanceLevels(35).game && film.game > 0, JSON.stringify(film));
  const game = balanceLevels(80);
  assert.equal(game.game, 1);
  assert.ok(game.film < 1);
  assert.ok(balanceLevels(0).game >= 0.02, "never fully silent");
  assert.equal(balanceLine(35), "The film, a little");
  assert.equal(balanceLine(50), "Both as they are");
  assert.equal(balanceLine(90), "The game");
  assert.equal(balanceFor("ember", null), BALANCE_DEFAULT);
  assert.equal(balanceFor("ember", { ember: 72 }), 70);
  assert.equal(clampBalance(140), 100);
  assert.equal(clampBalance("x"), BALANCE_DEFAULT);
});

test("the player keeps them per game and the card shows them", () => {
  const pip = read("./pipPlayer.ts");
  assert.match(pip, /placeFor\(game\.id, eternalSettings\(\)\.pipPlaces/);
  assert.match(pip, /setEternal\(\{ pipPlaces: keepPlace\(/);
  assert.match(pip, /core\("pip_game_share", \{ share: levels\.game \}\)/);
  assert.match(pip, /cmd: "balance", film: levels\.film/);
  const card = read("../controlCenter/player.tsx");
  assert.match(card, /<BalanceRow value=\{balance\}/);
  assert.match(card, /sendPipBalance\(balance \+/);
  assert.match(read("./PipWindow.tsx"), /payload\.cmd === "balance"/);
  assert.match(read("../../../src-tauri/src/eternal/pip.rs"), /pub\(crate\) async fn pip_game_share\(share: f32\)/);
});
