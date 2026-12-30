// Core 4.0.0 (his 3.5.0 tour, item 16: "Animation for card expanding is poor, seems laggy"; his log: the same menu at about
// 115 frames a second elsewhere, 44 on Stremio, 6 with the Control Center over it). Pins the redraw rule and the still
// trailer in the code, where they can be checked without a TV. Run with: node --test src/eternal/streams/stremioSpeed.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const tab = read("../../views/StreamingTab.tsx");
const extras = read("../../views/CinemaExtras.tsx");
const rows = read("./FitRows.tsx");
const css = read("./fit-rows.css");
const between = (text, start, end) => text.slice(text.indexOf(start), text.indexOf(end, text.indexOf(start)));

test("a row takes no `active`: the Control Center opening over the page draws no row and no card again", () => {
  const shelf = between(tab, "const CinemaShelf = memo(function CinemaShelf(", "const TopTenShelf = memo(");
  assert.doesNotMatch(shelf.split("\n")[0], /\bactive\b/);
  assert.match(shelf, /focused=\{id === focusedId\}/);
  const top = between(tab, "const TopTenShelf = memo(function TopTenShelf(", "const useHomeHero = ");
  assert.doesNotMatch(top.split("\n")[0], /\bactive\b/);
  // Every row's focus is rowFocus(active, …): "" unless he's in it and the page takes input.
  assert.match(tab, /focusedId=\{rowFocus\(active, focused, group, homeRailId\)\}/);
  assert.equal((tab.match(/rowFocus\(active, focused, group, homeRailId\)/g) ?? []).length, 2);
  assert.doesNotMatch(tab, /focusedId=\{homeRailId\(focused\) === group \? focused : ""\}/);
});

test("the mouse preview is one callback that never changes, so a card's props stay the same when the page's state does", () => {
  assert.match(tab, /const previewHome = useCallback\(\(item: CinemaItem\) => \{ if \(cardActions\.current\.preview\) setHoveredHomeItem\(item\); \}, \[\]\);/);
  assert.doesNotMatch(tab, /onPreview=\{active && scene === "home" \? setHoveredHomeItem : undefined\}/);
  assert.equal((tab.match(/onPreview=\{previewHome\}/g) ?? []).length, 2);
});

test("only the two cards that change are drawn on a move: the cards and the new rows are memoised", () => {
  assert.match(tab, /const CinemaCard = memo\(function CinemaCard\(/);
  assert.match(rows, /const FitCard = memo\(function FitCard\(/);
  assert.match(rows, /export const TimeFitRow = memo\(function TimeFitRow\(/);
  assert.match(tab, /const openCard = useCallback<OpenCard>\(\(item, video\) => cardActions\.current\.openItem\(item, video\), \[\]\);/);
  assert.match(tab, /const focusCard = useCallback\(\(id: string\) => cardActions\.current\.remember\(id\), \[\]\);/);
});

test("the hero's details arrive in their own store: the page itself isn't drawn again in the middle of a card opening", () => {
  assert.doesNotMatch(tab, /useState<Hero>\(/);
  assert.match(tab, /const useHomeHero = create<\{ hero\?: Hero \}>\(\(\) => \(\{\}\)\);/);
  assert.match(tab, /const HomeHeroBackdrop = memo\(function HomeHeroBackdrop\(/);
  assert.match(tab, /const HomeHeroTitle = memo\(function HomeHeroTitle\(/);
  assert.match(tab, /if \(live\) setHomeHero\(\{ key: homeMetaKey, details \}\);/);
});

test("the trailer holds still while he moves: paused the moment the focus leaves its title, taken down only when idle", () => {
  assert.match(extras, /const leaving = !!mounted && wanted !== mounted && !priming && !showcase;/);
  const effect = between(extras, "  useEffect(() => {\n    if (!leaving) return;", "}, [leaving]);");
  assert.match(effect, /tell\("pauseVideo"\)/);
  assert.match(effect, /setPlaying\(undefined\)/);
  assert.match(effect, /held\.current = true/);
  assert.match(effect, /if \(!over\.current && wantedNow\.current && wantedNow\.current === mountedNow\.current\) tell\("playVideo"\)/);
  assert.match(extras, /idle = window\.requestIdleCallback\(drop, \{ timeout: 1200 \}\)/);
  // N1096: letting go of the Control Center never restarts a finished trailer.
  assert.match(extras, /held\.current = false;\n\s+if \(over\.current\) return;\n\s+tell\("playVideo"\);/);
});

test("rows below the screen wait (content-visibility), all but the time row whose chips draw outside it", () => {
  assert.match(css, /\.cinema-scroll \.cinema-shelf:not\(\.core-fit\) \{ content-visibility: auto; contain-intrinsic-size: auto 25rem; \}/);
});

test("the refill motion is the board's: leave 160 ms after 100 ms, arrive 400 ms, 70 ms apart; transform and opacity only", () => {
  assert.match(css, /animation: core-fit-leave 160ms var\(--core-ease-in, cubic-bezier\(\.4, 0, 1, 1\)\) 100ms both;/);
  assert.match(css, /animation: core-fit-arrive 400ms var\(--core-ease-out, cubic-bezier\(\.16, 1, \.3, 1\)\) calc\(min\(var\(--i, 0\), 8\) \* 70ms\) both;/);
  assert.match(css, /@keyframes core-fit-leave \{ to \{ opacity: 0; transform: translate3d\(0, -1\.625rem, 0\); \} \}/);
  assert.match(css, /@keyframes core-fit-arrive \{ from \{ opacity: 0; transform: translate3d\(0, 2\.75rem, 0\); \} \}/);
  for (const [, body] of css.matchAll(/@keyframes [\w-]+ \{(.*)\}/g)) {
    const properties = [...body.matchAll(/([a-z-]+):/g)].map((match) => match[1]);
    assert.deepEqual([...new Set(properties)].filter((name) => name !== "transform" && name !== "opacity"), [], body);
  }
  assert.match(rows, /\{ duration: 360, easing: "cubic-bezier\(\.16, 1, \.3, 1\)" \}/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /:root\[data-animations-off\]/);
  assert.doesNotMatch(css, /:has\(/);
});

test("the screen after the credits comes only for a film or a show's last episode, past the credits; B goes home", () => {
  const close = between(tab, "  const closePlayer = () => {", "  const torrent = ");
  assert.match(close, /finishedAt\(progress\.position, progress\.duration\)/);
  assert.match(close, /if \(afterCredits\(current\.meta\.type, finale\)\) \{/);
  assert.match(tab, /onHome=\{\(\) => \{ setDonePanel\(null\); go\(null\); setSection\("home"\); \}\}/);
  assert.match(rows, /back: \(\) => onHome\(\),/);
});

test("the new rows sit under Continue watching, only in Core's look, and stay away when there's nothing to show", () => {
  const home = between(tab, '{viewing.length > 0 && rail(c("Continue watching")', "{homeRows.map(");
  assert.match(home, /\{core && fitItems\.length > 0 && <TimeFitRow /);
  assert.match(home, /\{core && baseTitle && likeItems\.length > 0 && rail\(likeHeading\(baseTitle\.name\), LIKE_ROW/);
});
