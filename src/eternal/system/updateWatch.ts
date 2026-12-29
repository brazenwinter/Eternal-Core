// Core 3.4.0 (Core's own update notice): Core looks for a new version at start, again after the PC wakes (once the
// network is back) and every few hours. One notice for each version, never one per look; while a game runs the notice
// waits and shows when the game closes. Nothing installs by itself: the notice opens Settings › System's updates row.
import { announceAsterUpdate, checkAsterUpdate } from "../../asterUpdate";
import { isTauri } from "../../api";
import { gamesRunning, useStore } from "../../store";
import { coreLog } from "../downloads/log";
import { AFTER_WAKE_MS, CHECK_EVERY_MS, noticePlan, sleptBetween } from "./updateRules";

const TOLD_KEY = "core.update.toldFor";
let started = false;
let held: string | null = null;

function toldFor(): string | null { try { return localStorage.getItem(TOLD_KEY); } catch { return null; } }
function rememberTold(version: string) { try { localStorage.setItem(TOLD_KEY, version); } catch { /* page storage off: told again next start */ } }
const gameRunning = () => gamesRunning(useStore.getState()).length > 0;

async function look(why: string) {
  const release = await checkAsterUpdate();
  const version = release?.version ?? null;
  const plan = noticePlan({ version, toldFor: toldFor(), gameRunning: gameRunning() });
  if (plan === "none") return;
  if (plan === "hold") {
    if (held !== version) coreLog("info", `[core:update] Core ${version} is out (${why}); the notice waits until the game closes`);
    held = version;
    return;
  }
  held = null;
  rememberTold(version!);
  coreLog("info", `[core:update] Core ${version} is out (${why}); one notice`);
  await announceAsterUpdate();
}

/** Once, at start (store.ts, where the single look 6 s after start was). */
export function startUpdateWatch() {
  if (started || (!isTauri && !new URLSearchParams(location.search).has("asterUpdate"))) return;
  started = true;
  setTimeout(() => void look("at start"), 6_000);
  setInterval(() => void look("the look every few hours"), CHECK_EVERY_MS);
  // A wake: a one-minute timer that fires late means the PC slept. Look once the network is back.
  let last = Date.now();
  setInterval(() => {
    const now = Date.now();
    const slept = sleptBetween(last, now);
    last = now;
    if (!slept) return;
    const go = () => setTimeout(() => void look("after the PC woke"), AFTER_WAKE_MS);
    if (navigator.onLine) go(); else window.addEventListener("online", go, { once: true });
  }, 60_000);
  // A notice held during a game shows when the game closes.
  useStore.subscribe((state, before) => {
    if (!held || state.running === before.running || gameRunning()) return;
    void look("the game closed");
  });
}
