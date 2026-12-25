// Core 3.3.0: does Core Control run this game's controllers? Asked by the pages that would otherwise offer a second virtual pad.
import { useEffect, useState } from "react";
import { useStore } from "../../store";
import type { Game } from "../../types";
import { controlGame } from "./api";

/** True: the game gets Core Control's virtual pad. Undefined until Core has said, or while `on` is off. */
export function useCoreControlled(game: Game, on: boolean): boolean | undefined {
  const chosen = useStore((state) => state.settings?.aster?.eternal?.controlGames?.[game.id]);
  const showAll = useStore((state) => state.settings?.aster?.eternal?.controlShowAll);
  const [answer, setAnswer] = useState<{ id: string; core: boolean }>();
  useEffect(() => {
    if (!on) return;
    let live = true;
    const say = (core: boolean) => { if (live) setAnswer({ id: game.id, core }); };
    void controlGame(game).then((mode) => say(mode.mode === "core"), () => say(false));
    return () => { live = false; };
  }, [game.id, on, chosen, showAll]); // eslint-disable-line react-hooks/exhaustive-deps
  return on && answer?.id === game.id ? answer.core : undefined;
}
