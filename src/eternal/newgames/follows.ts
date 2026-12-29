// Core 3.4.0 (drawings 1 to 9): his choices about new games, kept on this PC (localStorage, read before anything writes):
// games he follows or said "Not for me" to, countdowns and preload watches he asked for, the launch day he turned off with
// X, series switched off, sequel news already told, games whose first launch already played, how each ROM with a PC port
// plays, and VR or TV for games that do both.
import { create } from "zustand";
import type { SeriesNews } from "./rules";

const KEY = "core.newgames.v1";

export type NewGameChoices = {
  followed: number[];
  notForMe: string[];
  countdowns: string[];
  preloadWatch: number[];
  /** Launch day turned off with X: game id and the day (yyyy-mm-dd). */
  notToday: { id: string; day: string }[];
  seriesOff: string[];
  seriesTold: Record<string, SeriesNews[]>;
  firstSeen: string[];
  /** ROM game id → port id or "emulator". */
  portChoice: Record<string, string>;
  /** Game id → "vr" or "tv", for games that do both. */
  vrChoice: Record<string, "vr" | "tv">;
  /** Preloads already told about (app ids). */
  preloadTold: number[];
};

const EMPTY: NewGameChoices = { followed: [], notForMe: [], countdowns: [], preloadWatch: [], notToday: [], seriesOff: [], seriesTold: {},
  firstSeen: [], portChoice: {}, vrChoice: {}, preloadTold: [] };

function load(): NewGameChoices {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<NewGameChoices> | null;
    if (saved && typeof saved === "object") return { ...EMPTY, ...saved };
  } catch { /* a broken copy starts empty, and is only overwritten by his next choice */ }
  return { ...EMPTY };
}

export const useNewGames = create<NewGameChoices>(() => load());

/** Changes his choices and keeps them (lists are capped so the copy stays small). */
export function changeNewGames(change: (now: NewGameChoices) => Partial<NewGameChoices>) {
  const next = { ...useNewGames.getState(), ...change(useNewGames.getState()) };
  next.firstSeen = next.firstSeen.slice(-2000);
  next.preloadTold = next.preloadTold.slice(-500);
  next.notToday = next.notToday.slice(-50);
  useNewGames.setState(next, true);
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* kept for this run */ }
}

export const toggleIn = <T,>(list: readonly T[], value: T, on: boolean): T[] => on ? (list.includes(value) ? [...list] : [...list, value]) : list.filter((entry) => entry !== value);

export const localDay = (time = Date.now()) => {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
