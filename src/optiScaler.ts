import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { api, isTauri } from "./api";
import { errorText } from "./i18n";
import { toast } from "./store";

/** `on`: the game starts with OptiScaler, because it was chosen for it or because the automatic choice covers it. */
export type OptiScalerGame = { id: string; name: string; on: boolean };
/** `reading`: the games' folders are being read, more may come. `downloading`: the automatic waits for the release. */
export type OptiScalerOverview = { auto: boolean; reading: boolean; downloading: boolean; games: OptiScalerGame[] };

/** Settings › Video and its list of games. The answer is always Aster's own side's: a refused change goes back by
 *  itself. */
export function useOptiScaler(active: boolean) {
  const [overview, setOverview] = useState<OptiScalerOverview>();
  const [issue, setIssue] = useState("");
  // Only the latest question counts: an answer that was on its way says nothing about a change made meanwhile.
  const asked = useRef(0);
  const changing = useRef(0);
  const asking = useRef(false);
  const again = useRef(false);
  const ask = async () => {
    // What the player just switched stays as shown until the last change is answered.
    if (changing.current) return;
    // One question at a time: what is found meanwhile is asked for once more afterwards.
    if (asking.current) { again.current = true; return; }
    asking.current = true;
    const mine = ++asked.current;
    try {
      const next = await invoke<OptiScalerOverview>("optiscaler_overview");
      if (mine === asked.current) { setOverview(next); setIssue(""); }
    } catch (error) { if (mine === asked.current) setIssue(errorText(error)); }
    asking.current = false;
    if (again.current) { again.current = false; void ask(); }
  };
  useEffect(() => {
    if (!active || !isTauri) return;
    void ask();
    const off = api.on("aster-optiscaler-list", () => void ask());
    return () => { ++asked.current; off(); };
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  const change = async (command: string, args: Record<string, unknown>, now: (state: OptiScalerOverview) => OptiScalerOverview) => {
    if (!overview) return;
    ++asked.current;
    ++changing.current;
    setOverview((state) => state && now(state));
    try { await invoke(command, args); } catch (error) { toast(errorText(error), "warn"); }
    --changing.current;
    await ask();
  };
  return {
    overview, issue,
    /** On once the release is on this PC, the first time after its download. */
    setAuto: (on: boolean) => change("optiscaler_auto", { on }, (state) => on ? { ...state, downloading: true } : { ...state, auto: false, downloading: false }),
    allow: (id: string, on: boolean) => change("optiscaler_allow", { id, on },
      (state) => ({ ...state, games: state.games.map((game) => game.id === id ? { ...game, on } : game) })),
  };
}
