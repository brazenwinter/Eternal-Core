// Core 2.1.0 (2.0.0 tour: "All metadata should be pre scraped no matter its install condition"): every game Aster's scan
// finds among your own ROMs gets its page put together in the background, after the scan and never while a game runs,
// one at a time. Aster keeps each page it puts together (cache.json), so a game's page opens with its description,
// genres, screenshots, background and logo already there. A RomM server game's page comes from the catalog kept on
// this PC, installed or not (romm/rommLibrary.ts). Games already done are remembered, so a start doesn't redo them.
import { isTauri } from "../../api";
import { cachedGameInfo, fetchGameInfo } from "../../gameInfo";
import { gamesRunning, useStore } from "../../store";
import type { Game } from "../../types";
import { watchCoverShapes } from "./coverShapes"; // Core 3.4.0: cover shapes measured ahead of time

const KEY = "core.prescraped.v1";
const LIMIT = 5000;
const PAUSE_MS = 1500;

function load(): Set<string> {
  try { return new Set((JSON.parse(localStorage.getItem(KEY) ?? "[]") as string[]).slice(-LIMIT)); } catch { return new Set(); }
}
const done = load();
let saveTimer = 0;
function persist() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify([...done].slice(-LIMIT))); } catch { /* full: the pages are asked again next time */ }
  }, 3000);
}

const wanted = (game: Game) => !!game.emulationPlatform && game.installed && !game.hidden && !game.id.startsWith("romm:")
  && !done.has(game.id) && cachedGameInfo(game.id) === undefined;
const busy = () => { const state = useStore.getState(); return state.scanning || gamesRunning(state).length > 0; };

let working = false;
async function work() {
  if (working) return;
  working = true;
  let count = 0;
  try {
    while (!busy()) {
      const next = useStore.getState().games.find(wanted);
      if (!next) break;
      done.add(next.id);
      persist();
      await fetchGameInfo(next.id).catch(() => null);
      count++;
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    }
  } finally {
    working = false;
    if (count) console.info(`[core] emulation: ${count} game pages put together ahead of time`);
  }
}

let started = false;
export function watchPrescrape() {
  if (started || !isTauri || new URLSearchParams(location.search).get("overlay")) return;
  started = true;
  watchCoverShapes(); // 3.4.0 ("Cover sizes stay still")
  let timer = 0;
  const later = () => { window.clearTimeout(timer); timer = window.setTimeout(() => void work(), 8000); };
  useStore.subscribe((state, previous) => {
    const scanEnded = previous.scanning && !state.scanning;
    const gameEnded = previous.running.length > 0 && state.running.length === 0;
    if (scanEnded || gameEnded || (state.games !== previous.games && !state.scanning)) later();
  });
  later();
}
