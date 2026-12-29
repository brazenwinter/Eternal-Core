// Core 3.4.0 ("Cover sizes stay still", his 26 Dec ask: "Psp in library is changing game art size on scroll"). Before, a
// tile learnt its picture's real shape only when the picture loaded as it scrolled into view (boxArt.tsx coreNoteArtRatio),
// and every shape noted re-laid the whole grid, so covers changed size under him. Now every emulation cover's shape is
// measured here, in the background after a scan (and once after start), before its page opens; the grid takes the shapes
// only when a page opens or changes (boxArt.tsx coreSettleArtShapes), and each console page keeps one tile height.
// All consoles, not only PSP. Small pictures, three at a time, paused while a game runs or a scan works.
import { coverPreloadSrc } from "../../components/Cover";
import { gamesRunning, useStore } from "../../store";
import type { Game } from "../../types";
import { coreArtRatioKnown, coreCleanArtFor, coreNoteArtRatio, coreSettleArtShapes } from "../game/boxArt";
import { useRommLibrary } from "../romm/rommLibrary";
import { coreLog } from "../downloads/log";

/** How big a picture is asked for: enough to read its shape, small enough to cost nothing. */
const EDGE = 160;
const AT_ONCE = 3;
/** A picture that doesn't answer in this long is left for the tile to measure when it shows. */
const WAIT_MS = 8000;

const busy = () => { const state = useStore.getState(); return state.scanning || gamesRunning(state).length > 0; };
const tried = new Set<string>();

/** The emulation games whose cover shape isn't known yet, his own and RomM's, each once per run. */
export function unmeasured<T extends Pick<Game, "id" | "emulationPlatform" | "hidden">>(games: readonly T[], known: (id: string) => boolean, seen: ReadonlySet<string>): T[] {
  return games.filter((game) => !!game.emulationPlatform && !game.hidden && !known(game.id) && !seen.has(game.id));
}

function shapeOf(src: string): Promise<number | null> {
  return new Promise((resolve) => {
    const image = new Image();
    const timer = window.setTimeout(() => { image.src = ""; resolve(null); }, WAIT_MS);
    image.decoding = "async";
    image.onload = () => { window.clearTimeout(timer); resolve(image.naturalHeight ? image.naturalWidth / image.naturalHeight : null); };
    image.onerror = () => { window.clearTimeout(timer); resolve(null); };
    image.src = src;
  });
}

let working = false;
async function work() {
  if (working || busy()) return;
  working = true;
  let measured = 0;
  try {
    const list = unmeasured([...useStore.getState().games, ...useRommLibrary.getState().tiles], coreArtRatioKnown, tried);
    for (let at = 0; at < list.length && !busy(); at += AT_ONCE) {
      await Promise.all(list.slice(at, at + AT_ONCE).map(async (game) => {
        tried.add(game.id);
        const src = coreCleanArtFor(game) ?? coverPreloadSrc(game as Game, false, EDGE);
        if (!src) return;
        const ratio = await shapeOf(src);
        if (ratio) { coreNoteArtRatio(game.id, ratio); measured++; }
      }));
    }
  } finally {
    working = false;
    if (measured) {
      coreLog("info", `[core:covers] ${measured} cover shapes measured ahead of time`);
      // Taken now only when no grid is on screen; otherwise the next page that opens takes them.
      if (!gridOnScreen) coreSettleArtShapes();
    }
  }
}

let gridOnScreen = false;
/** Library: whether a grid of emulation games is on screen (shapes are then left for the next page that opens). */
export function coreCoverGridShown(shown: boolean) { gridOnScreen = shown; }

let started = false;
/** Started with the pre-scrape (prescrape.ts): after each scan, after a game ends, and once after start. */
export function watchCoverShapes() {
  if (started) return;
  started = true;
  let timer = 0;
  const later = (ms = 6000) => { window.clearTimeout(timer); timer = window.setTimeout(() => void work(), ms); };
  useStore.subscribe((state, previous) => {
    const scanEnded = previous.scanning && !state.scanning;
    const gameEnded = previous.running.length > 0 && state.running.length === 0;
    if (scanEnded || gameEnded || (state.games !== previous.games && !state.scanning)) later();
  });
  useRommLibrary.subscribe((state, previous) => { if (state.tiles !== previous.tiles) later(); });
  later(10_000);
}
