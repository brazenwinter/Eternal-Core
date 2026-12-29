import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { isTauri } from "./api";
import { errorText } from "./i18n";
import { toast } from "./store";

/** Settings › Video: whether Aster may draw inside games. The answer is always Aster's own side's: where Windows
 *  refuses, the switch goes back by itself. */
export function useInGame(active: boolean) {
  const [on, setOn] = useState<boolean>();
  const [out, setOut] = useState<readonly string[]>([]);
  // Only the latest question counts: an answer that was on its way says nothing about a change made meanwhile.
  const asked = useRef(0);
  const ask = async (command: string, args?: Record<string, unknown>) => {
    const mine = ++asked.current;
    const next = await invoke<{ on: boolean; out: string[] }>(command, args);
    if (mine === asked.current) { setOn(next.on); setOut(next.out); }
  };
  useEffect(() => {
    if (active && isTauri) void ask("in_game_status").catch(() => {});
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    on,
    /** The games left alone after a crash. */
    out,
    again: (id: string) => ask("in_game_again", { id }),
    refresh: () => ask("in_game_status").catch(() => {}),
    set: async (next: boolean) => {
      setOn(next);
      try { await ask("in_game_set", { on: next }); }
      catch (error) {
        toast(errorText(error), "warn");
        await ask("in_game_status").catch(() => {});
      }
    },
  };
}
