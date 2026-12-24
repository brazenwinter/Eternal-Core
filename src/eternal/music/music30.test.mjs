// Core 3.0.0 (L10, 2.5.0 tour, board Tour25MusicPlayer): the full player's Up next and Lyrics in a side menu, Continue
// listening's cards with the episode row's options, and music picture in picture showing its window at once.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the full player's side menu: R2 and the Up next button open it, B or R2 close it, L1/R1 switch its tabs", () => {
  const player = read("./FullPlayer.tsx");
  assert.match(player, /playerSeek: \(side\) => \{\n\s+if \(side < 0\) return "silent";/, "L2 has nothing here; R2 toggles");
  assert.match(player, /openPanel\(!panel\);/);
  assert.match(player, /back: \(\) => \{ if \(panel\) openPanel\(false\); else back\(\); \}/);
  assert.match(player, /if \(panel && hasLyrics\) \{/, "L1/R1 are the menu's tabs while it's open");
  assert.match(player, /\{ id: "panel", label: t\("Up next"\), icon: <QueueIcon \/>, on: panel, run: \(\) => openPanel\(!panel\) \}/);
  assert.match(player, /if \(open\) \{ if \(shownTab === "upnext" && queue\.length\) focus\("fp:q:0"\); \}/, "focus goes to the next song");
  assert.match(player, /disabled=\{!panel\}/, "closed, its songs can't take focus");
  assert.match(player, /let lastTab: "upnext" \| "lyrics" = "upnext";/, "the tab he left on is remembered");
  assert.match(player, /\["rt", "Up next and Lyrics"\]/);
  assert.match(player, /\["b", "Close"\]/);
});

test("the side menu is 36rem (30% of the screen), slides with transform only, and stands still with Reduce Motion", () => {
  const css = read("./core-music24.css");
  assert.match(css, /--fp-panel: 36rem/);
  assert.match(css, /\.cm-fp-panel \{[^}]*transform: translateX\(104%\); visibility: hidden;/);
  assert.match(css, /\.cm-fp\.is-open \.cm-fp-now \{ transform: translateX\(-15%\) scale\(\.913\); \}/);
  assert.match(css, /\.cm-fp-cover \{ width: 28\.75rem;/, "460 px cover");
  assert.match(css, /\.cm-fp-now h1 \{[^}]*font-size: 3rem;/, "48 px title");
  assert.match(css, /prefers-reduced-motion: reduce\) \{\n[^}]*\.cm-fp-panel, \.cm-fp\.is-open \.cm-fp-panel \{ transition: none; \}/);
  const block = css.slice(css.indexOf("/* ---- The full player."), css.indexOf(".cm-fp.is-empty"));
  assert.doesNotMatch(block, /transition:[^;]*\b(width|height|left|right|top)\b/, "no layout transitions");
});

test("Continue listening's cards carry the episode row's options", () => {
  const pods = read("./Podcasts.tsx");
  assert.match(pods, /if \(video\) videoEpisodes\.set\(id, \{ episode: video, showTitle: show \|\| null \}\);/);
  assert.match(pods, /if \(key\.startsWith\("continue:"\)\) return key\.slice\(9\) \|\| null;/);
  assert.match(pods, /const id = episodeMarkOf\(key\);/);
  const music = read("./CoreMusic.tsx");
  assert.match(music, /episodeMarkOf\(focused\) \? \[\{ id: "played"/); // 3.1.0: in its own section of the sheet
  assert.match(music, /episodeMarkOf\(focused\) \? "Play" : "Select"/);
});

test("music picture in picture: the window first with the art, the address after; looked up ahead and kept 5 minutes", () => {
  const episode = read("./ytmEpisode.ts");
  const watch = episode.slice(episode.indexOf("export async function watchEpisodeInPip"), episode.indexOf("// ---- 3.0.0 (L10): video addresses"));
  assert.ok(watch.indexOf('openInPip({ kind: "waiting"') < watch.indexOf("const found = await lookup;"), "the window opens before the address is awaited");
  assert.match(watch, /fillPip\(source\)/);
  assert.match(episode, /const EPISODE_VIDEO_KEEP_MS = 5 \* 60_000;/);
  const pods = read("./Podcasts.tsx");
  assert.match(pods, /window\.setTimeout\(\(\) => prefetchEpisodeVideo\(found\.episode\.id\), 700\)/);
  assert.match(pods, /const next = nextVideoEpisode\(key\);\n\s+if \(next\) prefetchEpisodeVideo\(next\.episode\.id\);/);
  const pip = read("../media/pipPlayer.ts");
  assert.match(pip, /export function fillPip\(source: Exclude<PipSource, \{ kind: "waiting" \}>\): "filled" \| "gone"/);
  const win = read("../media/PipWindow.tsx");
  assert.match(win, /source\.kind === "waiting" && <div className="core-pip-waiting"/);
});
