// Run with: node --test src/eternal/voice/commands.test.mjs
// Core 2.5.0, voice item 6: the words Core does on its own (commands.ts).
import assert from "node:assert/strict";
import test from "node:test";
import { COMMAND_LABELS, findGame, matchCommand, nameScore, nameTokens, numberWords, volumeAfter } from "./commands.ts";

const games = [
  { id: "steam:2161700", name: "Persona 3 Reload", installed: true, lastPlayed: 100 },
  { id: "steam:1687950", name: "Persona 5 Royal", installed: true, lastPlayed: 300 },
  { id: "steam:1113000", name: "Persona 4 Golden", installed: false },
  { id: "steam:1145360", name: "Hades", installed: true },
  { id: "steam:1145350", name: "Hades II", installed: true },
  { id: "steam:1462040", name: "FINAL FANTASY VII REMAKE INTERGRADE", installed: true },
  { id: "steam:1091500", name: "Cyberpunk 2077", installed: true },
  { id: "steam:550", name: "Left 4 Dead 2", installed: false },
  { id: "steam:271590", name: "Grand Theft Auto V", installed: true },
  { id: "steam:1817070", name: "Marvel’s Spider-Man Remastered", installed: true },
  { id: "app:spotify", name: "Spotify", installed: true, app: true },
];
const library = { games, suspended: [{ id: "steam:1687950", title: "Persona 5 Royal" }], running: ["steam:1145360"] };

test("number words and digits meet both ways", () => {
  assert.deepEqual(numberWords(["persona", "three", "reload"]), ["persona", "3", "reload"]);
  assert.deepEqual(numberWords(["fifa", "twenty", "three"]), ["fifa", "23"]);
  assert.deepEqual(numberWords(["cyberpunk", "twenty", "seventy", "seven"]), ["cyberpunk", "2077"]);
  assert.deepEqual(numberWords(["nineteen", "eighty", "four"]), ["1984"]);
  assert.deepEqual(numberWords(["one", "hundred"]), ["100"]);
  assert.deepEqual(numberWords(["left", "4", "dead", "two"]), ["left", "4", "dead", "2"]);
  // Roman numerals: II to XX and V become digits; a lone I or X stays a letter (Mega Man X).
  assert.deepEqual(nameTokens("Final Fantasy VII"), ["final", "fantasy", "7"]);
  assert.deepEqual(nameTokens("Hades II"), ["hades", "2"]);
  assert.deepEqual(nameTokens("Mega Man X"), ["mega", "man", "x"]);
  assert.deepEqual(nameTokens("Marvel’s Spider-Man"), ["marvels", "spider", "man"]);
});

test("\"open Persona three\" finds Persona 3 Reload", () => {
  assert.deepEqual(matchCommand("Open Persona three", library), { kind: "openGame", id: "steam:2161700", name: "Persona 3 Reload", app: false });
  assert.deepEqual(matchCommand("open persona three reload", library), { kind: "openGame", id: "steam:2161700", name: "Persona 3 Reload", app: false });
  assert.equal(matchCommand("play Persona 3", library)?.id, "steam:2161700");
  assert.equal(matchCommand("launch persona four golden", library)?.id, "steam:1113000");
  assert.ok(nameScore("persona three", "Persona 3 Reload") > nameScore("persona three", "Persona 5 Royal"));
});

test("Roman numerals, years and spaced names", () => {
  assert.equal(matchCommand("open final fantasy seven remake", library)?.id, "steam:1462040");
  assert.equal(matchCommand("start hades two", library)?.id, "steam:1145350");
  assert.equal(matchCommand("start hades", library)?.id, "steam:1145360");
  assert.equal(matchCommand("play cyberpunk twenty seventy seven", library)?.id, "steam:1091500");
  assert.equal(matchCommand("play grand theft auto five", library)?.id, "steam:271590");
  assert.equal(matchCommand("open spiderman remastered", library)?.id, "steam:1817070");
  assert.deepEqual(matchCommand("open spotify", library), { kind: "openGame", id: "app:spotify", name: "Spotify", app: true });
});

test("nothing by that name goes to home", () => {
  assert.equal(matchCommand("open the pod bay doors", library)?.kind ?? null, "refused"); // a door: never by voice
  assert.equal(matchCommand("play some jazz", library), null);
  assert.equal(matchCommand("what's the weather like", library), null);
  assert.equal(matchCommand("open the", library), null);
  assert.equal(findGame("zelda", games), null);
});

test("pause, play, next song, previous", () => {
  assert.deepEqual(matchCommand("pause", library), { kind: "music", action: "pause" });
  assert.deepEqual(matchCommand("Pause the music.", library), { kind: "music", action: "pause" });
  assert.deepEqual(matchCommand("play", library), { kind: "music", action: "play" });
  assert.deepEqual(matchCommand("resume the music", library), { kind: "music", action: "play" });
  assert.deepEqual(matchCommand("next song", library), { kind: "music", action: "next" });
  assert.deepEqual(matchCommand("Jarvis, skip this song please", library), { kind: "music", action: "next" });
  assert.deepEqual(matchCommand("previous song", library), { kind: "music", action: "previous" });
});

test("volume thirty, up and down", () => {
  assert.deepEqual(matchCommand("volume thirty", library), { kind: "volume", level: 30, step: 0 });
  assert.deepEqual(matchCommand("set the volume to 45 percent", library), { kind: "volume", level: 45, step: 0 });
  assert.deepEqual(matchCommand("volume one hundred", library), { kind: "volume", level: 100, step: 0 });
  assert.deepEqual(matchCommand("volume up", library), { kind: "volume", level: null, step: 10 });
  assert.deepEqual(matchCommand("turn it down", library), { kind: "volume", level: null, step: -10 });
  assert.equal(matchCommand("volume two hundred", library), null);
  assert.equal(volumeAfter({ kind: "volume", level: null, step: 10 }, 95), 100);
  assert.equal(volumeAfter({ kind: "volume", level: null, step: -10 }, 32), 22);
  assert.equal(volumeAfter({ kind: "volume", level: 30, step: 0 }, 80), 30);
});

test("resume and switch to use Quick Resume", () => {
  assert.deepEqual(matchCommand("switch to persona five", library), { kind: "resumeGame", id: "steam:1687950", name: "Persona 5 Royal" });
  assert.deepEqual(matchCommand("resume persona 5 royal", library), { kind: "resumeGame", id: "steam:1687950", name: "Persona 5 Royal" });
  // Not waiting in Quick Resume: opened instead.
  assert.equal(matchCommand("switch to persona 3 reload", library)?.kind, "openGame");
});

test("closing a game only asks (A confirms)", () => {
  assert.deepEqual(matchCommand("close hades", library), { kind: "closeGame", id: "steam:1145360", name: "Hades" });
  assert.deepEqual(matchCommand("close the game", library), { kind: "closeGame", id: "steam:1145360", name: "Hades" });
  assert.deepEqual(matchCommand("quit persona five", library), { kind: "closeGame", id: "steam:1687950", name: "Persona 5 Royal" });
  // Not running: nothing to close, said plainly by the panel (id null).
  assert.deepEqual(matchCommand("close cyberpunk", library), { kind: "closeGame", id: null, name: "Cyberpunk 2077" });
  assert.deepEqual(matchCommand("close the game", { games, running: [] }), { kind: "closeGame", id: null, name: null });
});

test("locks, doors, the garage and the alarm are refused", () => {
  for (const words of ["open the garage", "unlock the front door", "disarm the alarm", "lock the house", "close the garage door", "arm the system"])
    assert.deepEqual(matchCommand(words, library), { kind: "refused" }, words);
});

test("mute me, a screenshot, search, Settings pages", () => {
  assert.deepEqual(matchCommand("mute me", library), { kind: "mic", mute: true });
  assert.deepEqual(matchCommand("unmute my mic", library), { kind: "mic", mute: false });
  assert.deepEqual(matchCommand("take a screenshot", library), { kind: "screenshot" });
  assert.deepEqual(matchCommand("search for Hades", library), { kind: "search", words: "hades" });
  assert.deepEqual(matchCommand("open display settings", library), { kind: "settings", page: "video", label: "display settings" });
  assert.deepEqual(matchCommand("open the sound settings", library), { kind: "settings", page: "audio", label: "sound settings" });
  assert.deepEqual(matchCommand("open settings", library), { kind: "settings", page: null, label: "settings" });
  assert.deepEqual(matchCommand("go to controller settings", library), { kind: "settings", page: "controllers", label: "controller settings" });
  assert.equal(matchCommand("open banana settings", library), null);
});

test("every kind has a log label, and the labels hold no words", () => {
  for (const label of Object.values(COMMAND_LABELS)) assert.match(label, /^[a-z ()]+$/);
});
