// Core 3.2.0 (V1, V2): what a way to watch is. Run with: node --test src/eternal/streams/wayRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { failedItem, groupOf, hdrTagOf, identityOf, pickWords, releaseGroupOf, serviceOf, titleRuntime, uniqueWays, wayFacts } from "./wayRules.ts";

test("V2: a debrid link it still has to fetch is never ready; a cached one is, for any service", () => {
  const https = { direct: true, torrent: false };
  assert.equal(wayFacts({ text: "[RD+] Torrentio\n1080p", ...https }).readiness, "ready");
  assert.equal(wayFacts({ text: "[RD download] Torrentio\n1080p", ...https }).readiness, "download");
  assert.equal(wayFacts({ text: "AIOStreams ⏳ TB 1080p", ...https }).readiness, "download");
  assert.equal(wayFacts({ text: "AIOStreams ⚡ PM 2160p", ...https }).readiness, "ready");
  assert.equal(wayFacts({ text: "[TB+] Comet", ...https }).service, "TorBox");
  assert.equal(wayFacts({ text: "Uncached · AllDebrid", ...https }).readiness, "download");
  // A debrid link with no mark at all: not promised as ready, nor as downloading (3.3.0: "Not checked").
  assert.equal(wayFacts({ text: "Real-Debrid 1080p", ...https }).readiness, "unchecked");
  // A plain link from an add-on with no debrid service plays at once.
  assert.equal(wayFacts({ text: "Some HTTP add-on 720p", ...https }).readiness, "ready");
  // People sharing a torrent: it downloads as it plays.
  assert.equal(wayFacts({ text: "Torrentio 👤 120", direct: false, torrent: true }).readiness, "download");
  assert.equal(serviceOf("[AD+] x"), "AllDebrid");
  assert.equal(serviceOf("Mira RDX Release"), undefined);
});

test("V1: groups, release groups and identical files", () => {
  assert.deepEqual([2160, 1440, 1080, 720, 480, undefined].map(groupOf), ["4k", "1080p", "1080p", "720p", "smaller", "smaller"]);
  assert.equal(releaseGroupOf("The.Long.Signal.S02E04.1080p.WEB.H264-ORCHID.mkv"), "ORCHID");
  assert.equal(releaseGroupOf("[SubsPlease] Show - 04 (1080p).mkv"), "SubsPlease");
  assert.equal(releaseGroupOf(undefined), undefined);
  const ids = [identityOf({ infoHash: "ABC", fileIdx: 1 }), identityOf({ infoHash: "abc", fileIdx: 1 }), identityOf({ infoHash: "abc", fileIdx: 2 }),
    identityOf({ url: "https://x/1" }), identityOf({ url: "https://x/1" }), identityOf({})];
  assert.deepEqual(uniqueWays(ids), [0, 2, 3, 5]);
});

test("V2: each pick is named in the log", () => {
  assert.equal(pickWords({ quality: "1080p", provider: "AIOStreams", service: "Real-Debrid", readiness: "download", uncachedMarked: true }),
    "1080p · AIOStreams · Real-Debrid · uncached");
  assert.equal(pickWords({ quality: "4K", readiness: "ready", uncachedMarked: false }), "4K · add-on · no debrid · cached");
});

test("V3: the starting screen names the step it waits on", async () => {
  const { startingSteps, startingFill, waysBelow } = await import("./wayRules.ts");
  const debrid = { service: "Real-Debrid", readiness: "ready", torrent: false, nextAfter: true };
  const opening = startingSteps(debrid, "opening");
  assert.deepEqual(opening.labels, ["Add-ons", "Real-Debrid", "Buffering"]);
  assert.equal(opening.at, 1);
  assert.equal(opening.message, "{service} is getting it ready");
  assert.equal(startingSteps({ ...debrid, readiness: "download" }, "opening").message, "{service} is downloading it first");
  assert.equal(startingSteps(debrid, "buffering").message, "Buffering a few seconds");
  assert.equal(startingSteps({ readiness: "download", torrent: true, nextAfter: false }, "opening").labels[1], "People sharing it");
  assert.equal(startingSteps(null, "opening").message, "Opening the link");
  assert.equal(startingFill(1), 0.5);
  assert.equal(waysBelow(12, 0), 8);
  assert.equal(waysBelow(12, 6), 5);
  assert.equal(waysBelow(3, 0), 0);
});

test("HDR tag: Dolby Vision wins, bare HDR is HDR10, HDRip is not HDR", () => {
  assert.equal(hdrTagOf("The.Long.Signal.2160p.DV.HDR.x265-ORCHID.mkv"), "Dolby Vision");
  assert.equal(hdrTagOf("4K · Dolby Vision · Atmos"), "Dolby Vision");
  assert.equal(hdrTagOf("Show.S02E04.2160p.DoVi.mkv"), "Dolby Vision");
  assert.equal(hdrTagOf("dolby.vision 2160p"), "Dolby Vision");
  assert.equal(hdrTagOf("[DV] 2160p"), "Dolby Vision");
  assert.equal(hdrTagOf("Movie.2160p.HDR10+.mkv"), "HDR10");
  assert.equal(hdrTagOf("Movie 2160p HDR10Plus"), "HDR10");
  assert.equal(hdrTagOf("Movie.2160p.HDR10.HEVC"), "HDR10");
  assert.equal(hdrTagOf("Movie_HDR_2160p"), "HDR10");
  assert.equal(hdrTagOf("4K HDR | 12.1 GB"), "HDR10");
  // Inside other words, or a rip's name: no tag.
  for (const text of ["Movie.720p.HDRip.x264", "Movie HDR-Rip", "Movie.DVDRip.XviD", "DV-Rip", "UHDR", "ADV 1080p", "SDR 1080p WEB", "1080p WEB-DL"]) {
    assert.equal(hdrTagOf(text), undefined, text);
  }
});

test("3.3.0 V1: every AIOStreams formatter's marks, TorBox included", async () => {
  const { cacheMarkOf, marksOf, marksLine } = await import("./wayRules.ts");
  const https = { direct: true, torrent: false };
  const read = (text) => wayFacts({ text, name: text.split("\n")[0], ...https });
  // torrentio, gdrive / lightgdrive, torbox, minimalisticgdrive, prism, tamtaro, and the plain [TB] ⚡ form.
  for (const text of ["[TB+] AIOStreams 1080p", "[TB⚡] AIOStreams 1080p", "AIOStreams (Instant TB) (1080p)", "🧿1080p 🎫 AIOStreams",
    "🚀 FHD\n⚡Ready (TB) 🔍AIOStreams", "   1080P\u200d ⚡\n[TB] AIOStreams", "[TB] ⚡ AIOStreams"]) assert.equal(read(text).readiness, "ready", text);
  for (const text of ["[TB download] AIOStreams 1080p", "[TB⏳] AIOStreams 1080p", "🧿1080p 🎟️ AIOStreams", "🚀 FHD\n❌ Not Ready (TB) 🔍AIOStreams",
    "1080P \u200d⏳\u200d\u200b\n[TB] AIOStreams", "[TB] ⏳ AIOStreams"]) assert.equal(read(text).readiness, "download", text);
  // The service didn't say: a bare [TB], or torbox's "(TB)" with no "Instant" before it.
  for (const text of ["[TB] AIOStreams 1080p", "AIOStreams (TB) (1080p)"]) {
    const facts = read(text);
    assert.equal(facts.readiness, "unchecked", text);
    assert.equal(facts.service, "TorBox", text);
    assert.equal(facts.uncachedMarked, false, text);
  }
  // The mark in the name line wins over a stray sign further down.
  assert.equal(read("⚡️ [RD] 4K\nRelease notes: ⏳ seeding").readiness, "ready");
  assert.equal(cacheMarkOf("[RD+] x\n⏳", "[RD+] x"), "cached");
  // A ⬇ alone is a download count or a button, not a mark; beside a service code it is.
  assert.equal(read("Show ⬇️ 1080p").readiness, "ready");
  assert.equal(read("[TB] ⬇ 1080p").readiness, "download");
  // The new codes.
  assert.equal(serviceOf("[SDR+] x"), "Seedr");
  assert.equal(serviceOf("[DR] x"), "Debrider");
  assert.equal(serviceOf("Audio (en) 1080p"), undefined);
  // The log gets the marks only: symbols and codes, never a title.
  assert.deepEqual(marksOf("[TB download] AIOStreams The Long Signal 1080p"), ["[TB download]"]);
  assert.deepEqual(marksOf("AIOStreams (Instant TB) (1080p)"), ["(Instant TB)"]);
  assert.deepEqual(marksOf("🚀 FHD\n⚡Ready (TB) 🔍AIOStreams"), ["(TB)", "⚡Ready"]);
  assert.equal(marksLine([["[TB]"], ["[TB]"], ["(Instant TB)"], []]), '"[TB]" ×2, "(Instant TB)" ×1, none ×1');
  assert.equal(pickWords({ quality: "1080p", provider: "AIOStreams", service: "TorBox", readiness: "unchecked", uncachedMarked: false }),
    "1080p · AIOStreams · TorBox · not checked");
});

test("3.3.0 V3: an add-on's error clip is a failed way, never the episode's end", async () => {
  const { failedItem, runtimeSeconds, stillFailed, FAILED_FOR_MS, identityHash } = await import("./wayRules.ts");
  // His 5:44 PM clip: 30 s long, the next episode began. Now it's a failed way, title runtime known or not.
  assert.equal(failedItem({ duration: 30, position: 4, ended: false, runtime: 45 * 60 }), "clip");
  assert.equal(failedItem({ duration: 30, position: 4, ended: false }), "clip");
  // A short item on a long title, and an early end of a long one.
  assert.equal(failedItem({ duration: 200, position: 10, ended: false, runtime: 45 * 60 }), "clip");
  assert.equal(failedItem({ duration: 0, position: 90, ended: true, runtime: 45 * 60 }), "early end");
  // Real episodes and films, and short titles, are left alone.
  assert.equal(failedItem({ duration: 44 * 60, position: 10, ended: false, runtime: 45 * 60 }), null);
  assert.equal(failedItem({ duration: 200, position: 10, ended: false }), null);
  assert.equal(failedItem({ duration: 90, position: 10, ended: false, runtime: 8 * 60 }), null);
  assert.equal(failedItem({ duration: 0, position: 0, ended: false }), null);
  assert.equal(runtimeSeconds("45 min"), 2700);
  assert.equal(runtimeSeconds("1h 32m"), 5520);
  assert.equal(runtimeSeconds("2 h"), 7200);
  assert.equal(runtimeSeconds("92"), 5520);
  assert.equal(runtimeSeconds(48), 2880);
  assert.equal(runtimeSeconds("soon"), undefined);
  assert.equal(runtimeSeconds(undefined), undefined);
  // Dimmed for a day, then forgotten; only a hash of the way is kept (a link can hold a debrid key).
  const now = 1_000_000_000;
  assert.deepEqual(Object.keys(stillFailed({ a: now - 1000, b: now - FAILED_FOR_MS - 1, c: Number.NaN }, now)), ["a"]);
  const hash = identityHash("u:https://example.invalid/secret/abc");
  assert.equal(hash, identityHash("u:https://example.invalid/secret/abc"));
  assert.ok(!hash.includes("secret") && hash.length < 14, hash);
  assert.notEqual(hash, identityHash("u:https://example.invalid/secret/abd"));
});

test("3.3.0 review: a special without its own length isn't judged by the show's", () => {
  assert.equal(titleRuntime({ season: 2 }, "45 min"), 2700);
  assert.equal(titleRuntime({ season: 2, runtime: 12 }, "45 min"), 720);
  assert.equal(titleRuntime({ season: 0 }, "45 min"), undefined);
  assert.equal(titleRuntime(undefined, "92 min"), 5520);
  assert.equal(failedItem({ duration: 180, position: 4, ended: false, runtime: titleRuntime({ season: 0 }, "45 min") }), null, "a real 3-minute extra plays");
  assert.equal(failedItem({ duration: 30, position: 4, ended: false, runtime: titleRuntime({ season: 0 }, "45 min") }), "clip");
});

test("3.3.0 review: an error clip's place never reaches Continue watching, and its end starts nothing", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.ok(read("../../views/StreamingTab.tsx").includes("if (!nextUp.progress(playing.url, position, duration)) record(playing, position, duration);"));
  const hook = read("./useNextEpisode.ts");
  const failed = hook.slice(hook.indexOf("done.failed = true;"));
  assert.ok(failed.indexOf("clips.current.add(url)") < failed.indexOf("tryNext(true)"));
  assert.match(hook, /errorClip\(duration: number\) \{\n\s*if \(clips\.current\.has\(playingUrl\.current\)\) return true;/);
});

test("3.4.0 (N0549): [EN] and [TR] alone are language tags, not Easynews or Torrin", () => {
  assert.equal(serviceOf("Some.Film.2024.1080p [EN]"), undefined);
  assert.equal(serviceOf("Some Film (TR) 720p"), undefined);
  assert.equal(serviceOf("[EN+] Some.Film.2024"), "Easynews");
  assert.equal(serviceOf("(Instant TR) Some Film"), "Torrin");
  assert.equal(serviceOf("[RD+] Some.Film [EN]"), "Real-Debrid");
});
