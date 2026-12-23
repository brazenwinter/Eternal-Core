import { useEffect, useMemo, useState } from "react";
import { api } from "./api";
import { useStore } from "./store";
import { coreTileAspect } from "./eternal/game/boxArt";

/** Until a console's covers are measured: the usual portrait case. */
export const PORTRAIT_ASPECT = 2 / 3;

let measured: Record<string, number> = {};
let measuredFor = "";
let pending: { signature: string; request: Promise<Record<string, number>> } | undefined;

function measureBoxAspects(signature: string) {
  if (pending?.signature === signature) return pending.request;
  const request = api.emulationCoverAspects().finally(() => {
    if (pending?.request === request) pending = undefined;
  });
  pending = { signature, request };
  return request;
}

/**
 * Width to height of each console's boxes, as LaunchBox scanned them (Andrea, 9 Dec: the PS3's are
 * shorter, the 3DS's almost square). Measured by Aster on the covers it saved, again when they change.
 */
export function useEmulationCoverAspects(enabled: boolean) {
  const games = useStore((state) => state.games);
  const signature = useMemo(() => {
    if (!enabled) return "";
    const covers: [string, string][] = [];
    for (const game of games) {
      const cover = game.art.cover[0];
      if (game.emulationPlatform && cover) covers.push([game.emulationPlatform, cover]);
    }
    return JSON.stringify(covers);
  }, [enabled, games]);
  const [aspects, setAspects] = useState(measured);
  useEffect(() => {
    if (!signature) return;
    if (pending?.signature !== signature) pending = undefined;
    if (signature === measuredFor) { setAspects(measured); return; }
    let current = true;
    void measureBoxAspects(signature).then((found) => {
      if (!current) return;
      measured = found;
      measuredFor = signature;
      setAspects(found);
    }, () => {});
    return () => { current = false; };
  }, [signature]);
  return aspects;
}

/** The box shape of a console, or the usual portrait one while it isn't known. */
export function consoleAspect(aspects: Record<string, number>, console?: string | null) {
  // Core 2.4.0: no longer forced portrait for every tile; a tile showing clean art is portrait through tileAspect.
  const value = console ? aspects[console] : undefined;
  return value && value >= .4 && value <= 2.5 ? value : PORTRAIT_ASPECT;
}

/** Core 2.4.0 (2.3.0 tour): a tile takes the shape of the art it shows: portrait where clean art is shown
 * (src/eternal/game/boxArt.tsx), otherwise its console's own box shape, so a square DS scan never floats in a tall tile. */
export function tileAspect(aspects: Record<string, number>, game: { id: string; name: string; emulationPlatform?: string | null }) {
  return coreTileAspect(game, consoleAspect(aspects, game.emulationPlatform));
}
