// Core 3.2.0 (V1, V2): what a way to watch is. Run with: node --test src/eternal/streams/wayRules.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { clockHasRun, groupOf, hdrTagOf, identityOf, pickWords, releaseGroupOf, serviceOf, uniqueWays, wayFacts } from "./wayRules.ts";

test("V2: a debrid link it still has to fetch is never ready; a cached one is, for any service", () => {
  const https = { direct: true, torrent: false };
  assert.equal(wayFacts({ text: "[RD+] Torrentio\n1080p", ...https }).readiness, "ready");
  assert.equal(wayFacts({ text: "[RD download] Torrentio\n1080p", ...https }).readiness, "download");
  assert.equal(wayFacts({ text: "AIOStreams ⏳ TB 1080p", ...https }).readiness, "download");
  assert.equal(wayFacts({ text: "AIOStreams ⚡ PM 2160p", ...https }).readiness, "ready");
  assert.equal(wayFacts({ text: "[TB+] Comet", ...https }).service, "TorBox");
  assert.equal(wayFacts({ text: "Uncached · AllDebrid", ...https }).readiness, "download");
  // A debrid link with no mark at all: not promised as ready.
  assert.equal(wayFacts({ text: "Real-Debrid 1080p", ...https }).readiness, "download");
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

test("V2: each pick is named in the log; a clock that has run 1.5 s counts as started", () => {
  assert.equal(pickWords({ quality: "1080p", provider: "AIOStreams", service: "Real-Debrid", readiness: "download", uncachedMarked: true }),
    "1080p · AIOStreams · Real-Debrid · uncached");
  assert.equal(pickWords({ quality: "4K", readiness: "ready", uncachedMarked: false }), "4K · add-on · no debrid · cached");
  assert.equal(clockHasRun(undefined, 9), false);
  assert.equal(clockHasRun(3, 4.4), false);
  assert.equal(clockHasRun(3, 4.5), true);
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
