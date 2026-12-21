// Home's Recently played rail, Core 2.0.0 (the 1.4.0 tour, board T15Library): downloads from RomM and from My sources
// join the rail too, at its head, as tiles that fill with a ring and their percent (the ring itself is the game slice's,
// game/DownloadRing.tsx, drawn by Cover.tsx). A My sources file has no game behind it yet: its tile opens the Activities
// page (store.ts openGameDetails asks isCoreRailDownload first).
import { useMemo } from "react";
import { useRommLibrary } from "../romm/rommLibrary";
import { useSources } from "../emulation/sources";
import { useStore } from "../../store";
import { continueOrderWithRunning } from "./continueOrder"; // Core 2.2.0: played games first, most recent at the head
import type { Game, InstallProgress } from "../../types";

const PREFIX = "core-dl:";
const ACTIVE = new Set(["queued", "downloading", "checking", "unpacking", "placing", "sending"]);

/** A tile that stands for a My sources download (no game page). */
export const isCoreRailDownload = (game: Pick<Game, "id"> | null | undefined) => !!game?.id.startsWith(PREFIX);

function sourceTile(id: string, name: string, console: string): Game {
  return {
    id: `${PREFIX}${id}`, name, source: "custom", sourceId: id, installed: false, hidden: false, favorite: false,
    playtimeMinutes: 0, lastPlayed: null, emulationPlatform: console || undefined,
    art: { cover: [], hero: [], logo: [], icon: [] },
  } as unknown as Game;
}

/** The rail with every RomM and My sources download that's on its way put first (each once). */
export function useCoreRailDownloads(list: Game[]): Game[] {
  const rommIds = useRommLibrary((state) => Object.values(state.installs).filter((install) => install.state === "queued" || install.state === "downloading")
    .map((install) => install.id).join());
  const tiles = useRommLibrary((state) => state.tiles);
  const jobsKey = useSources((state) => Object.values(state.jobs).filter((job) => ACTIVE.has(job.state)).map((job) => `${job.id}\u0001${job.name}\u0001${job.console}`).join("\u0002"));
  // Games playing right now rank by their live session in shelf(); this keeps them where shelf() put them.
  const runningKey = useStore((state) => state.running.map((entry) => entry.id).join("\u0001"));
  return useMemo(() => {
    const extra: Game[] = [];
    for (const rom of rommIds ? rommIds.split(",") : []) {
      const tile = tiles.find((game) => game.id === `romm:${rom}`);
      if (tile) extra.push(tile);
    }
    for (const entry of jobsKey ? jobsKey.split("\u0002") : []) {
      const [id, name, console] = entry.split("\u0001");
      extra.push(sourceTile(id, name, console));
    }
    const merged = !extra.length ? list : (() => {
      const seen = new Set(list.map((game) => game.id));
      return [...extra.filter((game) => !seen.has(game.id)), ...list];
    })();
    return continueOrderWithRunning(merged, new Set(runningKey ? runningKey.split("\u0001") : []));
  }, [list, rommIds, tiles, jobsKey, runningKey]);
}

/** A My sources download's progress, as an install, for its tile's ring. */
export function useSourceInstall(id: string | null | undefined): InstallProgress | undefined {
  const job = useSources((state) => id?.startsWith(PREFIX) ? state.jobs[id.slice(PREFIX.length)] : undefined);
  const percent = job?.total ? Math.floor(Math.min(100, job.received * 100 / job.total)) : 0;
  const state = job && ACTIVE.has(job.state) ? job.state : undefined;
  return useMemo(() => state && job ? { id: id!, state: state === "queued" ? "pending" : state === "downloading" ? "downloading" : "installing",
    percent, downloaded: job.received, total: job.total ?? 0 } : undefined,
  [id, state, percent]); // eslint-disable-line react-hooks/exhaustive-deps
}
