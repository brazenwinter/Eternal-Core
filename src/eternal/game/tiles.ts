// Core 2.1.0: the game page is back to 1.4.0's small icon buttons (GameTiles.tsx); only openForge and openControlFor are
// used now, and the tile components below are no longer drawn. 2.0.0's contract, kept for those slices:
// Core 2.0.0: the game page's Forge and Controller tiles come from their own slices of Mark II:
//   src/eternal/forge/tile.tsx    exports ForgeTile({ game, focused }) and openForge(game)
//   src/eternal/control/tile.tsx  exports ControllerTile({ game, focused }) and openControlFor(game)
// Contract: the game page draws each tile's frame (the button, its size, the dark tile, Core's crimson ring and short
// white line, see tiles.css); ForgeTile / ControllerTile draw what's inside it, using the same parts the other tiles
// do: `.core-gtile-icon` (the 46 px icon square), `.core-gtile-label`, `.core-gtile-sub`. The Mods profile row in the
// game's Options is Forge's own forgeOptionItems(game) (options.tsx imports it directly).
// Both files are loaded lazily through import.meta.glob, so this branch builds without them; while one is missing the
// tile is a quiet "Coming in Mark II" placeholder.
import { useEffect, useState, type ComponentType } from "react";
import type { Game } from "../../types";

export type TileProps = { game: Game; focused: boolean };

export type ForgeModule = {
  ForgeTile?: ComponentType<TileProps>;
  openForge?: (game: Game) => void;
};
export type ControlModule = {
  ControllerTile?: ComponentType<TileProps>;
  openControlFor?: (game: Game) => void;
};

const forgeFiles = import.meta.glob<ForgeModule>("../forge/tile.tsx");
const controlFiles = import.meta.glob<ControlModule>("../control/tile.tsx");

function loader<M>(files: Record<string, () => Promise<M>>) {
  const load = Object.values(files)[0];
  let module: M | null = null;
  let pending: Promise<M | null> | null = null;
  return {
    get: () => module,
    load: (): Promise<M | null> => {
      if (module || !load) return Promise.resolve(module);
      pending ??= load().then((value) => (module = value), (error) => {
        console.warn("[core] game page tile", error);
        pending = null;
        return null;
      });
      return pending;
    },
  };
}

export const forge = loader(forgeFiles);
export const control = loader(controlFiles);

/** True when this build has the slice at all (the file exists). */
export const hasForge = Object.keys(forgeFiles).length > 0;
export const hasControl = Object.keys(controlFiles).length > 0;

/** Both slices' modules once loaded (null while loading or when the file isn't in this build). */
export function useTileModules(): { forge: ForgeModule | null; control: ControlModule | null } {
  const [, redraw] = useState(0);
  useEffect(() => {
    let live = true;
    if (!forge.get() && hasForge) void forge.load().then((m) => { if (live && m) redraw((n) => n + 1); });
    if (!control.get() && hasControl) void control.load().then((m) => { if (live && m) redraw((n) => n + 1); });
    return () => { live = false; };
  }, []);
  return { forge: forge.get(), control: control.get() };
}
