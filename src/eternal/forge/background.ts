// Forge's quiet work in the main window (src/eternal/index.ts loads this once, main window only):
// - downloads and installs mirrored into Activities like game downloads, with a notice when each lands;
// - updates checked when Core starts and every 6 hours, never installed by themselves: one notice per game
//   ("3 mod updates"), A opens the game;
// - each game session reported to Forge (last known good after 10 minutes; the offer to go back after a quick close);
// - changes kept while a game ran placed when it closes.
import { create } from "zustand";
import { activityProgress, trackActivityTransfer } from "../../activityTransfers";
import { isTauri } from "../../api";
import { t } from "../../i18n";
import { notify } from "../../notifications";
import { toast, useStore } from "../../store";
import { forge, refreshOverview, useForgeTiles, type Job } from "./api";
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed

const tracked = new Map<string, ReturnType<typeof trackActivityTransfer>>();
const settled = new Set<string>();
let polling = false;

/** The jobs the Forge page shows (FOMOD waits, Nexus pages), refreshed while any is moving. */
export const useForgeJobs = create<{ jobs: Job[] }>(() => ({ jobs: [] }));

const STEP: Record<string, string> = {
  queued: "Waiting its turn…", resolving: "Finding the file…", "nexus-page": "Waiting for you on the Nexus page",
  downloading: "Downloading…", unpacking: "Unpacking…", choosing: "Waiting for your picks", placing: "Placing it…",
};

const DONE_LINES = ["{name} is in.", "{name}: done.", "Forged: {name}."];
let doneLine = 0;

export function watchJobs() {
  if (polling || !isTauri) return;
  polling = true;
  const tick = async () => {
    let jobs: Job[] = [];
    try { jobs = await forge.jobs(); } catch { /* nothing running */ }
    useForgeJobs.setState({ jobs });
    for (const job of jobs) {
      const finished = ["done", "error", "canceled", "waiting"].includes(job.state);
      if (!finished && !tracked.has(job.id)) {
        tracked.set(job.id, trackActivityTransfer({
          id: `core:forge:${job.id}`, kind: "install", state: "queued", title: job.name, gameId: job.gameId, icon: "install-start",
          secondary: t(STEP[job.state] ?? "Working…"), open: () => useStore.setState({ overlay: null }),
          action: { kind: "cancel", run: () => void forge.cancel(job.id).catch(quiet("forge", "a Forge job wasn't cancelled")) },
        }));
      }
      if (!finished) {
        tracked.get(job.id)?.update({
          state: job.state === "downloading" ? "running" : job.state === "queued" ? "queued" : "processing",
          secondary: `${job.gameName} · ${t(STEP[job.state] ?? "Working…")}`,
          progress: job.state === "downloading" ? activityProgress(job.received, job.total, "bytes") : undefined,
        });
        continue;
      }
      tracked.get(job.id)?.finish();
      tracked.delete(job.id);
      if (settled.has(job.id)) continue;
      settled.add(job.id);
      if (job.state === "done" || job.state === "waiting") {
        notify(job.note ?? t(DONE_LINES[doneLine++ % DONE_LINES.length], { name: job.name }), "good", "installs", false,
          { gameId: job.gameId, detail: t("Forge"), brand: "forge" });
      } else if (job.state === "error") {
        // Core 3.0.0 (M6): never a vague line with no cause; the notice line itself reaches aster.log (notices/log.ts).
        notify(job.error ? t("{name} didn't go in: {error}", { name: job.name, error: job.error }) : t("{name} didn't go in. Forge didn't say why; Core's log has the details.", { name: job.name }), "warn", "installs", false,
          { gameId: job.gameId, detail: t("Forge"), brand: "forge" });
      }
      void refreshOverview();
    }
    if (jobs.some((job) => !["done", "error", "canceled", "waiting"].includes(job.state))) window.setTimeout(() => void tick(), 1000);
    else polling = false;
  };
  void tick();
}

// ——— Updates ———

const NOTICED_KEY = "core.forgeUpdatesNoticed";

async function checkUpdates() {
  if (!isTauri) return;
  let found: Record<string, number> = {};
  try { found = await forge.checkUpdates(); } catch { return; }
  await refreshOverview();
  let noticed: Record<string, number> = {};
  try { noticed = JSON.parse(localStorage.getItem(NOTICED_KEY) ?? "{}"); } catch { /* fresh */ }
  const games = useStore.getState().games;
  for (const [gameId, count] of Object.entries(found)) {
    if (!count || noticed[gameId] === count) continue;
    const name = games.find((game) => game.id === gameId)?.name ?? t("A game");
    notify(count === 1 ? t("{name}: 1 mod update", { name }) : t("{name}: {n} mod updates", { name, n: count }), "info", "system", false,
      { gameId, detail: t("Forge"), brand: "forge" });
    noticed[gameId] = count;
  }
  for (const gameId of Object.keys(noticed)) if (!found[gameId]) delete noticed[gameId];
  localStorage.setItem(NOTICED_KEY, JSON.stringify(noticed));
}

// ——— Sessions ———

/** A game that closed within a minute of starting, with changes since the last mods that worked. */
export const useForgeQuickClose = create<{ gameId: string | null }>(() => ({ gameId: null }));

function watchSessions() {
  let previous = new Map<string, number>(useStore.getState().running.map((entry) => [entry.id, entry.startedAt]));
  useStore.subscribe((state) => {
    const now = new Map<string, number>(state.running.map((entry) => [entry.id, entry.startedAt]));
    const known = useForgeTiles.getState().byId;
    for (const [id] of now) if (!previous.has(id) && known[id]?.summary) void forge.session(id, "start").catch(quiet("forge", "Forge's game session didn't start"));
    for (const [id, startedAt] of previous) {
      if (now.has(id) || !known[id]?.summary) continue;
      const seconds = Math.max(0, Math.round(Date.now() / 1000 - startedAt));
      void forge.session(id, "end", seconds, true).then((ended) => {
        if (ended.offerLastGood) useForgeQuickClose.setState({ gameId: id });
        if (ended.placedWaiting) toast(t("The mod changes you made while playing are in now."), "good");
        if (ended.savedLastGood || ended.placedWaiting) void refreshOverview();
      }).catch(() => {});
    }
    previous = now;
  });
}

let started = false;
export function watchForge() {
  if (started || !isTauri || new URLSearchParams(location.search).get("overlay")) return;
  started = true;
  void refreshOverview();
  watchSessions();
  watchJobs();
  // Updates: once Core has settled after starting, then every 6 hours.
  window.setTimeout(() => void checkUpdates(), 90_000);
  window.setInterval(() => void checkUpdates(), 6 * 3600 * 1000);
}
