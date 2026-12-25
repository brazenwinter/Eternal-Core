// Run with: node --test src/eternal/media/pip25.test.mjs
// Core 2.5.0 (his 2.4.0 tour, signed off 22 Dec): picture in picture, Stremio and the FPS overlay. The pure rules, and
// checks that read source text.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { carriableSubtitle, carrySubtitles, firstSubtitleIn, subScaleFor } from "./pipTracks.ts";
import { episodesFrom, reachable } from "./pipEpisodes.ts";
import { nextCardFill, nextCardLine, PRESS_COUNTDOWN_SECONDS } from "../streams/nextUpRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n"); // Windows checkouts have CRLF

test("subtitles from the local streaming server go along; other schemes stay out", () => {
  assert.equal(carriableSubtitle("https://subs.example/a.srt"), true);
  assert.equal(carriableSubtitle("http://127.0.0.1:11470/subtitles.vtt?from=x"), true);
  assert.equal(carriableSubtitle("http://localhost:11470/a.vtt"), true);
  assert.equal(carriableSubtitle("http://[::1]:11470/a.vtt"), true);
  assert.equal(carriableSubtitle("http://asset.localhost/a.vtt"), true);
  assert.equal(carriableSubtitle("http://subs.example/a.srt"), false, "a plain address elsewhere stays out");
  assert.equal(carriableSubtitle("file:///C:/a.srt"), false);
  assert.equal(carriableSubtitle("memory://x"), false);
  assert.equal(carriableSubtitle(undefined), false);
  const carried = carrySubtitles([
    { type: "sub", external: true, lang: "eng", "external-filename": "http://127.0.0.1:11470/subtitles.vtt?from=a" },
    { type: "sub", external: true, lang: "spa", "external-filename": "https://subs.example/b.srt" },
    { type: "sub", external: true, lang: "fre", "external-filename": "file:///C:/c.srt" },
    { type: "sub", external: false, lang: "eng" },
    { type: "audio", lang: "eng" },
  ]);
  assert.equal(carried.total, 3);
  assert.equal(carried.kept.length, 2);
  assert.deepEqual(carried.dropped, ["file"]);
});

test("with no exact track, the first one in the wished language is picked", () => {
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const tracks = [{ id: 1, type: "sub", lang: "spa" }, { id: 2, type: "sub", lang: "eng" }, { id: 3, type: "sub", lang: "eng" }];
  assert.equal(firstSubtitleIn(tracks, "eng", same)?.id, 2);
  assert.equal(firstSubtitleIn(tracks, "ger", same), undefined);
  assert.equal(firstSubtitleIn(tracks, undefined, same), undefined);
});

test("subtitles stay readable in a small window and scale with a big one", () => {
  assert.ok(subScaleFor(191, 1080) > 1.4, "a 340 px corner window at 1080p gets a larger scale");
  assert.equal(subScaleFor(574, 2160), 1, "the same window at 4K is big enough already");
  assert.equal(subScaleFor(1080, 1080), 1, "a big window needs none");
  assert.equal(subScaleFor(0), 1);
});

test("the Player's Up next: the next five episodes, and only later ones can be chosen", () => {
  const videos = Array.from({ length: 12 }, (_, at) => ({ id: `s22e${at + 1}`, season: 22, episode: at + 1 }));
  const list = episodesFrom(videos, videos[5], 5);
  assert.deepEqual(list.map((video) => video.id), ["s22e6", "s22e7", "s22e8", "s22e9", "s22e10"]);
  assert.equal(episodesFrom(videos, videos[10], 5).length, 2);
  assert.equal(reachable(videos, "s22e5", "s22e9")?.id, "s22e9");
  assert.equal(reachable(videos, "s22e5", "s22e3"), undefined, "never one already behind");
});

test("Next counts down 5 s and never says it is finding the next episode", () => {
  assert.equal(PRESS_COUNTDOWN_SECONDS, 5);
  assert.equal(nextCardLine({ code: "S22 · E6", left: 5, total: 5, starting: false, pressed: true }), "S22 · E6 · Playing in 5 s");
  assert.equal(nextCardLine({ code: "S22 · E6", left: 0, total: 5, starting: true, pressed: true }), "S22 · E6 · Starting");
  assert.equal(nextCardLine({ code: "S1 · E2", left: 25, starting: false }), "Plays when this one ends");
  assert.equal(nextCardLine({ code: "", left: 3, starting: false }), "Playing in 3 s");
  assert.equal(nextCardFill({ left: 5, total: 5, starting: false }), 0);
  assert.equal(nextCardFill({ left: 0, total: 5, starting: true }), 1);
  const window = read("./PipWindow.tsx");
  assert.ok(!window.includes("Finding a way to watch it"), "the Next card has no \"Finding\" line");
  const player = read("./pipPlayer.ts");
  assert.ok(player.includes("Core pip: next by press, ${PRESS_COUNTDOWN_SECONDS} s countdown"));
  assert.ok(player.includes("Core pip: sources ready in"));
  assert.match(player, /case "next": if \(active\?\.series && currentUp\(\)\) startPressCountdown\("Player"\); return;/);
  assert.match(player, /if \(cancelPressCountdown\(\)\) return; \/\/ 2\.5\.0: B cancels/);
  assert.ok(player.includes("export function pipTakesNextTrack()"));
});

test("PiP keeps every subtitle it can and logs how many", () => {
  const player = read("./pipPlayer.ts");
  assert.ok(!player.includes("httpsOnly"), "the https-only filter is gone");
  assert.ok(player.includes("[core:pip] subtitles carried ${carried.kept.length} of ${carried.total} from Streaming's mpv"));
  const window = read("./PipWindow.tsx");
  assert.match(window, /"sub-scale-by-window": "yes"/);
});

test("the big view ignores the Control Center for 600 ms after it opens", () => {
  const player = read("./pipPlayer.ts");
  assert.match(player, /const BIG_KEEP_MS = 600;/);
  assert.ok(player.includes("Core pip: big view kept (overlay change ignored)"));
});

test("PiP from Stremio opens Home and the Control Center together, on the Player card", () => {
  const home = read("../streams/pipHome.ts");
  assert.match(home, /requestWidgetFocus\("music"\);\n\s+useStore\.setState\(\{ view: "home", overlay: "menu" \}\);/);
  assert.match(read("../../components/QuickMenu.tsx"), /const id = takeWidgetFocus\(\);/);
  assert.ok(read("../controlCenter/player.tsx").includes("Core pip: up next list") === false, "the list is logged where it's made");
  assert.ok(read("./pipPlayer.ts").includes("Core pip: up next list n=${list.length}"));
});

test("Stremio: the episode's Options sheet is complete, and the loading screen has no words", () => {
  const sheet = read("../streams/TitleSheet.tsx");
  const episode = sheet.slice(sheet.indexOf("const episodeSections"), sheet.indexOf("const summary"));
  for (const id of ["ep-play", "ep-start", "ep-download", "ep-versions", "ep-subs", "ep-watched", "ep-autoplay", "ep-source", "whole"]) {
    assert.ok(episode.includes(`id: "${id}"`), `${id} is on the episode's sheet`);
  }
  assert.ok(sheet.includes("lead={episodeLead}"), "its picture, title and summary lead the sheet");
  // 3.2.0 (V3): Core's look draws no searching animation at all: Ways to watch opens in its final layout (WaysHero loading).
  assert.match(read("../../views/StreamingTab.tsx"), /sourcesLoading && !core && <AsterSearching key="sources"/);
});

test("the FPS overlay hides the way it was shown, and Off closes it", () => {
  const rust = read("../../../src-tauri/src/eternal/perf_overlay.rs");
  assert.ok(rust.includes("ShowWindow(hwnd.0, SW_HIDE)"), "hidden with Win32, as it is shown");
  assert.ok(rust.includes("overlay hidden: visible={visible}"), "the log line reads Windows after the hide");
  assert.ok(rust.includes("if why == Hide::Off { let _ = window.destroy(); }"), "Off closes the window");
  assert.ok(!rust.includes("let _ = window.hide(); }\n    });"), "tao's no-op hide is gone");
  // 3.3.0 (his 3.2.0 tour I1, "FPS overlay too low"): the top spots keep only a TV's edge, no longer the clock bar's drop.
  assert.ok(rust.includes("fn tv_edge(") && !rust.includes("clock_bar_drop"), "the top spots sit at the TV's edge");
});
