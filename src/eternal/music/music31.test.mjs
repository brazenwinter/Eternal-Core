// Core 3.1.0 (the 3.0.0 tour's Music items U1 to U4): the song's sheet, lyrics that follow the song, and the pieces of the
// full player that hold them. Run with: node --test src/eternal/music/music31.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { SONG_ROW_ORDER, nextSleep, shareAddress, sleepMinutes, songRowPlan } from "./songRows.ts";
import { lineAt, sweepAt, wordSpans } from "./lyricsTiming.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const ytmSong = { source: "ytm", kind: "song", upload: false, videoId: "aaaaaaaaaaa", albumId: "MPREb_1", artistId: "UC1", album: "Northern Static",
  artist: "The Lowlight Choir", extras: { state: "ready", liked: true, disliked: false, saved: true, canSave: true }, pinned: false, sleep: "Off", stage: true };

test("U2: every song has the same 13 rows in three groups, with their values", () => {
  const rows = songRowPlan(ytmSong);
  assert.deepEqual(rows.map((row) => row.id), SONG_ROW_ORDER);
  assert.equal(rows.length, 13);
  assert.deepEqual([...new Set(rows.map((row) => row.group))], ["This song", "Go to", "More"]);
  const by = Object.fromEntries(rows.map((row) => [row.id, row]));
  assert.equal(by.like.value, "Liked");
  assert.equal(by.save.value, "In your library");
  assert.equal(by.album.value, "Northern Static");
  assert.equal(by.artist.value, "The Lowlight Choir");
  assert.equal(by.share.value, "QR code");
  assert.equal(by.sleep.value, "Off");
  assert.ok(rows.every((row) => !row.disabled), "nothing dimmed for an ordinary YouTube Music song");
});

test("U2: rows that can't work stay, dimmed, with the reason, never hidden", () => {
  const file = songRowPlan({ ...ytmSong, source: "file", videoId: null, albumId: null, artistId: null, extras: null });
  assert.equal(file.length, 13);
  const dimmed = file.filter((row) => row.disabled);
  assert.ok(dimmed.length >= 8);
  assert.ok(dimmed.every((row) => row.sub && row.sub.length > 5), "each dimmed row says why");
  assert.equal(file.find((row) => row.id === "sleep").disabled, undefined);
  assert.equal(file.find((row) => row.id === "lyrics").disabled, false);
  const upload = Object.fromEntries(songRowPlan({ ...ytmSong, upload: true }).map((row) => [row.id, row]));
  assert.deepEqual([upload.radio.disabled, upload.share.disabled, upload.credits.disabled], [true, true, true]);
  assert.match(upload.share.sub, /private/);
  const noIds = Object.fromEntries(songRowPlan({ ...ytmSong, albumId: null, artistId: null }).map((row) => [row.id, row]));
  assert.deepEqual([noIds.album.disabled, noIds.artist.disabled], [true, true]);
  const failed = Object.fromEntries(songRowPlan({ ...ytmSong, extras: { ...ytmSong.extras, state: "error" } }).map((row) => [row.id, row]));
  assert.deepEqual([failed.like.disabled, failed.save.disabled, failed.playlist.disabled], [true, true, false]);
});

test("U2: the sleep timer steps Off, End of song, 15, 30, 60 min; Share to phone opens YouTube Music's own page", () => {
  assert.deepEqual(["Off", "End of song", "15 min", "30 min", "60 min"].map(nextSleep), ["End of song", "15 min", "30 min", "60 min", "Off"]);
  assert.deepEqual(["Off", "End of song", "30 min"].map(sleepMinutes), [null, null, 30]);
  assert.equal(shareAddress({ kind: "song", id: "aaaaaaaaaaa" }), "https://music.youtube.com/watch?v=aaaaaaaaaaa");
  assert.equal(shareAddress({ kind: "playlist", id: "x", browseId: "VLPL123" }), "https://music.youtube.com/playlist?list=PL123");
  assert.equal(shareAddress({ kind: "album", id: "MPREb_1" }), "https://music.youtube.com/browse/MPREb_1");
  assert.equal(shareAddress({ kind: "song", id: "aaaaaaaaaaa", isUpload: true }), null);
  assert.equal(shareAddress({ kind: "album", id: "../x" }), null);
});

test("U2: the sheet keeps its rows while it is open (the page under it isn't active then)", () => {
  const options = read("./screenOptions.ts");
  assert.doesNotMatch(options, /if \(!active && current\?\.owner === owner\) current = null/);
  const music = read("./CoreMusic.tsx");
  assert.match(music, /songSections\(subject/);
  assert.match(music, /\[core:music\] options: /);
  assert.match(music, /queueSection\(subject\)/);
  assert.match(music, /collectionSections\(focusedItem/);
  // The full player adds only Up next's own rows; the song's come from the Music tab.
  assert.match(read("./FullPlayer.tsx"), /useScreenSheetRows\("player", extra, active\)/);
  // The song playing carries its album and artist ids.
  assert.match(read("./playerEngine.ts"), /albumId: now\.albumId \?\? base\.albumId/);
});

test("U3: the lit line is the last one started; the sweep runs across its length, a long gap counts at most eight seconds", () => {
  const lines = [{ text: "a", startMs: 1000, endMs: 3000 }, { text: "b c", startMs: 3000, endMs: 40_000 }, { text: "d", startMs: 40_000, endMs: 42_000 }];
  assert.deepEqual([0, 999, 1000, 2999, 3000, 39_999, 50_000].map((ms) => lineAt(lines, ms)), [-1, -1, 0, 0, 1, 1, 2]);
  // 3.2.0 (M3): the sweep runs over the time the words take to sing, so it finishes and holds through a long gap.
  assert.ok(sweepAt(lines[0], 1000) > 0 && sweepAt(lines[0], 1000) < 0.5, "starts a breath before the line");
  assert.equal(sweepAt(lines[1], 3000 + 8000), 1);
  assert.equal(sweepAt(lines[1], 3000 + 2000), 1, "two short words are sung long before the next line");
  assert.equal(sweepAt(undefined, 10), 0);
  const words = wordSpans("Paper wings across");
  assert.deepEqual(words.filter((word) => word.word.trim()).map((word) => word.word), ["Paper", "wings", "across"]);
  assert.equal(words[0].from, 0);
  assert.ok(Math.abs(words.at(-1).to - 1) < 1e-9);
  assert.ok(words[2].from > words[0].from);
});

test("U3: LRCLIB first, YouTube Music's plain lyrics where LRCLIB has no times; only transform and opacity move", () => {
  const source = read("./lyricsSource.ts");
  assert.match(source, /music_lyrics_timed/);
  assert.ok(source.indexOf("mine?.synced") < source.indexOf("ytmPlain.state === \"ready\""), "timed lines win over plain");
  assert.doesNotMatch(source, /phone|ANDROID|IOS_MUSIC/i, "no YouTube Music phone-app request");
  const css = read("./core-music31.css");
  for (const [, props] of css.matchAll(/transition:\s*([^;]+);/g)) {
    const parts = [];
    let depth = 0, from = 0;
    [...props].forEach((ch, i) => { if (ch === "(") depth++; else if (ch === ")") depth--; else if (ch === "," && !depth) { parts.push(props.slice(from, i)); from = i + 1; } });
    parts.push(props.slice(from));
    for (const part of parts) assert.match(part.trim(), /^(transform|opacity|none)\b/, `only transform or opacity: ${part}`);
  }
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /data-animations-off/);
  assert.match(read("./TimedLyrics.tsx"), /useMotionStill/);
});

test("U4: Up next marks where the radio takes over", () => {
  const player = read("./FullPlayer.tsx");
  assert.match(player, /Radio continues/);
  assert.match(player, /radioStarts=\{!!song\.radio && !shown\[index - 1\]\?\.radio\}/);
  assert.match(read("./playerEngine.ts"), /entry\.radio \? \{ radio: true \}/);
});

test("3.2.0 (M3): syllables share the sweep, stamped words light on time, plain lyrics scroll with the song", async () => {
  const { syllables, sweepAt: sweep, wordSpans: spans, plainScrollAt, sungSpan } = await import("./lyricsTiming.ts");
  assert.deepEqual(["a", "paper", "beautiful", "time", "2017", "!!"].map(syllables), [1, 2, 3, 1, 4, 0]);
  const parts = spans("I remember").filter((part) => part.word.trim());
  assert.ok(parts[1].to - parts[1].from > parts[0].to - parts[0].from, "a three-syllable word takes longer");
  const long = { text: "one two three four five six seven eight nine ten", startMs: 0, endMs: 60_000 };
  assert.ok(sungSpan(long) < 6000, "a long gap doesn't stretch the sweep");
  const stamped = { text: "Hello bright world", startMs: 10_000, endMs: 13_000,
    words: [{ text: "Hello", startMs: 10_000 }, { text: "bright", startMs: 10_800 }, { text: "world", startMs: 11_500 }] };
  const words = spans(stamped.text).filter((part) => part.word.trim());
  assert.equal(sweep(stamped, 9_990), 0);
  assert.ok(sweep(stamped, 10_900) >= words[1].from && sweep(stamped, 10_900) < words[2].from, "the second word, not the third");
  assert.equal(sweep(stamped, 11_600), 1);
  assert.equal(plainScrollAt(0, 200), 0);
  assert.equal(plainScrollAt(200, 200), 1);
  const middle = plainScrollAt(100, 200);
  assert.ok(middle > 0.4 && middle < 0.6);
  assert.equal(plainScrollAt(50, 0), 0);
  // Plain lyrics scroll on both lyrics screens, and say they aren't timed.
  const player = read("./FullPlayer.tsx");
  assert.match(player, /usePlainScroll\(fullBox/);
  assert.match(player, /usePlainScroll\(lyricsBox/);
  assert.match(player, /Not timed/);
});
