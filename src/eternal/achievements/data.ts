// Achievements across Vonn's games, for the Achievements page and widget. Built only from what Aster already
// reads: each game's summary (Game.achievements) for 100% and closest-to-100%, and the full lists of the
// games played most recently (gameInfo.readAchievementList: Steam, Xbox and RetroAchievements through
// Aster's own sign-ins) for unlocks, rarity and progress. Lists are kept on this PC for six hours, so the
// page and the widget open at once; an unlock announced by Aster marks that game's list for a new read.
import { isAdult } from "../adult/adult"; // Core 3.5.0 (drawing 61)
import { useMemo } from "react";
import { create } from "zustand";
import { api, isTauri } from "../../api";
import { locale, t } from "../../i18n";
import { canLoadAchievements, emulatedAchievements, readAchievementList } from "../../gameInfo";
import { isGame, useStore } from "../../store";
import type { Achievement, Game } from "../../types";
import { tierOf, type Tier } from "./rarity";

type Slim = Pick<Achievement, "name" | "description" | "icon" | "unlocked" | "unlockedAt" | "rarity" | "progress" | "secret">;
type Kept = { at: number; list: Slim[] };

const KEY = "core.achievements.v1";
const KEEP_MS = 6 * 3600_000;
const GAMES = 16;
const GAP_MS = 350;

function loadKept(): Record<string, Kept> {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, Kept>;
    return value && typeof value === "object" ? value : {};
  } catch { return {}; }
}

export const useAchievementLists = create<{ lists: Record<string, Kept>; loading: boolean }>(() => ({ lists: loadKept(), loading: false }));

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(useAchievementLists.getState().lists)); } catch { /* full: kept in memory only */ }
}

export type AchievementSource = "steam" | "xbox" | "retro" | "other";
export function sourceOf(game: Game): AchievementSource {
  if (emulatedAchievements(game)) return "retro";
  if (game.source === "steam") return "steam";
  if (game.source === "xbox") return "xbox";
  return "other";
}
export const SOURCE_LABEL: Record<AchievementSource, string> = { steam: "Steam", xbox: "Xbox", retro: "RetroAchievements", other: "Other" };

/** The games whose full lists are read: those with achievements, played most recently. */
function candidates(games: Game[]) {
  return games.filter((game) => isGame(game) && !game.hidden && canLoadAchievements(game)
    && (!!game.achievements?.unlocked || !!game.achievements?.total || emulatedAchievements(game)) && !!game.lastPlayed)
    .sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0)).slice(0, GAMES);
}

let reading = false;
/** Reads the lists that are missing or older than six hours, one game at a time. */
/** `force` reads every list again, however new (the widget's "Read the lists again"). */
export async function refreshAchievements(force = false) {
  if (reading || !isTauri) return;
  reading = true;
  useAchievementLists.setState({ loading: true });
  try {
    for (const game of candidates(useStore.getState().games)) {
      const kept = useAchievementLists.getState().lists[game.id];
      if (!force && kept && Date.now() - kept.at < KEEP_MS) continue;
      const read = await readAchievementList(game.id, game.source, false, force).catch(() => null);
      if (read?.list) {
        const list = read.list.map(({ name, description, icon, unlocked, unlockedAt, rarity, progress, secret }) =>
          ({ name, description, icon, unlocked, unlockedAt, rarity, progress, secret }));
        useAchievementLists.setState((state) => ({ lists: { ...state.lists, [game.id]: { at: Date.now(), list } } }));
        save();
      }
      await new Promise((resolve) => window.setTimeout(resolve, GAP_MS));
    }
  } finally {
    reading = false;
    useAchievementLists.setState({ loading: false });
  }
}

// An unlock Aster announces: that game's list is read again next time.
if (isTauri) {
  api.on("game-achievement-unlocked", (payload) => {
    const id = (payload as { gameId?: unknown } | null)?.gameId;
    if (typeof id !== "string") return;
    useAchievementLists.setState((state) => {
      const kept = state.lists[id];
      return kept ? { lists: { ...state.lists, [id]: { ...kept, at: 0 } } } : state;
    });
  });
}

export type Unlock = Slim & { game: Game; source: AchievementSource; tier: Tier };
export type InProgress = Slim & { game: Game; source: AchievementSource; ratio: number };
export type GameProgress = { game: Game; source: AchievementSource; unlocked: number; total: number; percent: number };

export type AchievementSummary = {
  recent: Unlock[];
  rarest: Unlock[];
  progress: InProgress[];
  closest: GameProgress[];
  mastered: GameProgress[];
  counts: Record<Tier, number>;
  thisYear: number;
  sources: AchievementSource[];
};

/** Everything the page and the widget show, for one source or all. */
export function useAchievementSummary(source: AchievementSource | "all" = "all"): AchievementSummary {
  const games = useStore((state) => state.games);
  const lists = useAchievementLists((state) => state.lists);
  return useMemo(() => {
    const byId = new Map(games.map((game) => [game.id, game]));
    const wanted = (game: Game) => source === "all" || sourceOf(game) === source;
    const recent: Unlock[] = [];
    const progress: InProgress[] = [];
    const sources = new Set<AchievementSource>();
    for (const [id, kept] of Object.entries(lists)) {
      const game = byId.get(id);
      if (!game || game.hidden || isAdult(game)) continue; // 3.5.0: recent achievements leave an adult game out
      sources.add(sourceOf(game));
      if (!wanted(game)) continue;
      for (const item of kept.list) {
        if (item.unlocked) recent.push({ ...item, game, source: sourceOf(game), tier: tierOf(item) });
        else if (item.progress && item.progress.target > 0 && item.progress.current > 0 && !item.secret)
          progress.push({ ...item, game, source: sourceOf(game), ratio: Math.min(1, item.progress.current / item.progress.target) });
      }
    }
    const withSummary: GameProgress[] = games.filter((game) => isGame(game) && !game.hidden && game.achievements && game.achievements.total > 0)
      .map((game) => {
        const summary = game.achievements!;
        sources.add(sourceOf(game));
        return { game, source: sourceOf(game), unlocked: summary.unlocked, total: summary.total,
          percent: summary.percent || Math.round(100 * summary.unlocked / summary.total) };
      }).filter((entry) => wanted(entry.game));
    recent.sort((a, b) => (b.unlockedAt ?? 0) - (a.unlockedAt ?? 0));
    const rarest = recent.filter((item) => item.rarity != null).sort((a, b) => (a.rarity ?? 100) - (b.rarity ?? 100));
    progress.sort((a, b) => b.ratio - a.ratio);
    const mastered = withSummary.filter((entry) => entry.unlocked >= entry.total).sort((a, b) => (b.game.lastPlayed ?? 0) - (a.game.lastPlayed ?? 0));
    const closest = withSummary.filter((entry) => entry.unlocked > 0 && entry.unlocked < entry.total).sort((a, b) => b.percent - a.percent || b.unlocked - a.unlocked);
    const counts: Record<Tier, number> = { progress: progress.length, standard: 0, rare: 0, ultra: 0, mastery: mastered.length };
    for (const item of recent) if (item.tier !== "progress" && item.tier !== "mastery") counts[item.tier] += 1;
    const year = new Date().getFullYear();
    const thisYear = recent.filter((item) => item.unlockedAt && new Date(item.unlockedAt * 1000).getFullYear() === year).length;
    const order: AchievementSource[] = ["steam", "xbox", "retro", "other"];
    return { recent, rarest, progress, closest, mastered, counts, thisYear, sources: order.filter((entry) => sources.has(entry)) };
  }, [games, lists, source]);
}

/** "8 min ago", "yesterday", "Dec 16", from an unlock time in seconds. */
export function whenText(seconds: number | null | undefined) {
  if (!seconds) return "";
  const ms = seconds * 1000;
  const ago = Date.now() - ms;
  const day = () => new Intl.DateTimeFormat(locale(), { month: "short", day: "numeric" }).format(ms);
  if (ago < 0) return day();
  if (ago < 3_600_000) return t("{n} min ago", { n: Math.max(1, Math.round(ago / 60_000)) });
  const today = new Date(); today.setHours(0, 0, 0, 0);
  if (ms >= today.getTime()) return t("{n} h ago", { n: Math.round(ago / 3_600_000) });
  if (ms >= today.getTime() - 86_400_000) return t("yesterday");
  return day();
}
