// Core 3.4.0 (drawings 1, 2 and 4): where Coming up, Launch night and Series you love get their games.
//
// Coming up's list: his Steam wishlist, the games he follows, the next games in series he plays, and Steam's own Coming
// soon shelf (big names). Steam gives each game's date, as precisely as it knows it, its price, art and franchises; the
// exact moment comes from Steam's store (new_games.rs). Nothing has a source for Epic's own games or Game Pass, so they're
// never here. Everything is read when Coming up opens and once an hour in the background, never more often.
//
// Launch night: once an hour Core looks in Steam's own local cache for owned games that can now be preloaded, without
// asking Steam (Steam never comes forward), and tells him once, with Preload (A in Activities) starting it silently.
// Series you love: once a day, the series he has played for hours are looked up on Steam's store; a sequel's page, its date
// and its release day are each told once by Jarvis, and any series can be switched off.
import { create } from "zustand";
import { api } from "../../api";
import { notify } from "../../notifications";
import { steamLanguage, t } from "../../i18n";
import { useStore } from "../../store";
import type { Game } from "../../types";
import { steamWishlist } from "../coreApi";
import { coreLog } from "../downloads/log";
import { PRELOAD_EVENT } from "../storefront/afterBuy";
import { comingDetails, releaseStates, seriesSearch, storeGames, type ComingDetail } from "./api";
import { changeNewGames, useNewGames } from "./follows";
import {
  comingList, countdownTarget, PRELOAD_LOOK_MS, PRELOAD_STATES, releaseOf, seriesFromPlay, seriesKey, seriesNewsDue,
  type Release, type Upcoming, type Why,
} from "./rules";

export type ComingGame = Upcoming & { game: Game; detail?: ComingDetail; series?: string };

type ComingState = {
  games: ComingGame[];
  /** Franchises of the games he has played, by app id (read once a day). */
  playedFranchises: Record<number, string[]>;
  series: { name: string; minutes: number; games: number }[];
  loadedAt: number;
  loading: boolean;
};

export const useComing = create<ComingState>(() => ({ games: [], playedFranchises: {}, series: [], loadedAt: 0, loading: false }));

const REFRESH_MS = 60 * 60_000;
const SERIES_MS = 24 * 60 * 60_000;
const comingTag = (game: Game) => game.tags?.find((tag) => tag.startsWith("coming:"))?.slice(7) ?? null;

/** The release of a store game, with Steam's exact moment when its date is a full day. */
export function releaseFor(game: Game, detail?: ComingDetail): Release {
  const exact = detail && detail.display === "date_full" ? detail.releaseAt : null;
  const label = comingTag(game) ?? (detail?.coming === false ? null : game.releaseDate ?? null);
  return releaseOf(label, exact);
}

const ownedAppIds = () => new Set(useStore.getState().games.flatMap((game) => game.source === "steam" && game.steamAppId ? [game.steamAppId] : []));

/** Library Steam games whose own release date is still ahead (bought before release). */
function ownedComing(): Game[] {
  const today = new Date().toISOString().slice(0, 10);
  return useStore.getState().games.filter((game) => game.source === "steam" && game.steamAppId && game.releaseDate && game.releaseDate.length === 10 && game.releaseDate >= today);
}

let loadingNow: Promise<void> | null = null;
let seriesIds: { id: number; series: string }[] = [];

/** Reads Coming up's games again (at most once an hour unless `force`). */
export function refreshComing(force = false): Promise<void> {
  const state = useComing.getState();
  if (!force && state.loadedAt && Date.now() - state.loadedAt < REFRESH_MS) return Promise.resolve();
  if (loadingNow) return loadingNow;
  useComing.setState({ loading: true });
  loadingNow = (async () => {
    const language = steamLanguage();
    const wish = await steamWishlist().catch((error) => { coreLog("info", "[core:newgames] wishlist not read", error); return [] as Game[]; });
    const soon = useStore.getState().steamStore?.shelves.find((shelf) => shelf.id === "soon")?.games ?? [];
    const followedIds = useNewGames.getState().followed;
    const known = new Set([...wish, ...soon].flatMap((game) => game.steamAppId ? [game.steamAppId] : []));
    const extraIds = [...new Set([...followedIds, ...seriesIds.map((entry) => entry.id)])].filter((id) => !known.has(id));
    const extra = await storeGames(extraIds, language).catch(() => [] as Game[]);
    const owned = ownedComing();
    const byId = new Map<number, { game: Game; why: Why; series?: string }>();
    const add = (game: Game, why: Why, series?: string) => {
      if (!game.steamAppId || byId.has(game.steamAppId)) return;
      byId.set(game.steamAppId, { game, why, series });
    };
    for (const game of wish) add(game, "wishlist");
    for (const game of owned) add(game, "followed");
    for (const game of extra.filter((entry) => entry.steamAppId && followedIds.includes(entry.steamAppId))) add(game, "followed");
    for (const entry of seriesIds) { const game = extra.find((found) => found.steamAppId === entry.id); if (game) add(game, "series", entry.series); }
    for (const game of soon) add(game, "big");
    const details = await comingDetails([...byId.keys()]).catch((error) => { coreLog("info", "[core:newgames] release details not read", error); return [] as ComingDetail[]; });
    const detailOf = new Map(details.map((detail) => [detail.appid, detail]));
    const mine = ownedAppIds();
    const games: ComingGame[] = [...byId.values()].map(({ game, why, series }) => {
      const detail = detailOf.get(game.steamAppId!);
      return { id: game.id, appid: game.steamAppId ?? undefined, name: game.name, why, release: releaseFor(game, detail), owned: mine.has(game.steamAppId!), game, detail, series };
    });
    // The store pages keep these games, so A opens the game's page (with its trailer) like any store tile.
    useStore.setState((s) => ({ storeGames: { ...s.storeGames, ...Object.fromEntries(games.filter((entry) => !s.games.some((own) => own.id === entry.id)).map((entry) => [entry.id, entry.game])) } }));
    useComing.setState({ games, loadedAt: Date.now(), loading: false });
    api.log("info", `[core:newgames] coming up: ${games.length} games (wishlist ${wish.length}, series ${seriesIds.length}, big ${soon.length}, followed ${followedIds.length})`);
  })().catch((error) => { coreLog("warn", "[core:newgames] coming up not read", error); useComing.setState({ loading: false }); })
    .finally(() => { loadingNow = null; });
  return loadingNow;
}

/** The page's lists: dated games on the line, the rest in "No day yet". */
export function useComingLists() {
  const games = useComing((state) => state.games);
  const notForMe = useNewGames((state) => state.notForMe);
  return comingList(games, new Set(notForMe), Date.now());
}

// ---- Launch night: preloads ------------------------------------------------------------------------------------------------

function dayName(at: number) { return new Date(at).toLocaleDateString(undefined, { weekday: "long" }); }
function timeText(at: number) { return new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }); }

/** Owned Steam games not installed yet that may open for preloading: those on Coming up, and those he asked Core to watch. */
async function lookForPreloads() {
  const library = useStore.getState().games;
  const watch = new Set(useNewGames.getState().preloadWatch);
  const candidates = library.filter((game) => game.source === "steam" && game.steamAppId && !game.installed
    && (watch.has(game.steamAppId) || useComing.getState().games.some((entry) => entry.appid === game.steamAppId)));
  if (!candidates.length) return;
  const states = await releaseStates(candidates.map((game) => game.steamAppId!)).catch(() => ({} as Record<string, string>));
  const told = new Set(useNewGames.getState().preloadTold);
  for (const game of candidates) {
    const state = states[String(game.steamAppId)];
    if (!state || !PRELOAD_STATES.has(state) || told.has(game.steamAppId!)) continue;
    const coming = useComing.getState().games.find((entry) => entry.appid === game.steamAppId);
    const target = coming ? countdownTarget(coming.release) : null;
    const ready = target == null ? t("Ready when it comes out")
      : coming?.release.exact ? t("Ready for {day} at {time}", { day: dayName(target), time: timeText(target) }) : t("Ready for {day}", { day: dayName(target) });
    notify(t("You can preload {name}", { name: game.name }), "info", "installs", false, { detail: ready, eventId: `${PRELOAD_EVENT}${game.id}`, gameId: game.id });
    api.log("info", `[core:newgames] preload open: ${game.name} (steam ${game.steamAppId}), told once`);
    changeNewGames((now) => ({ preloadTold: [...now.preloadTold, game.steamAppId!] }));
  }
}

// ---- Series you love -------------------------------------------------------------------------------------------------------

/** The franchises of the games he has played for hours, read once a day, and the series that come of them. */
export async function readSeries() {
  const played = useStore.getState().games.filter((game) => game.source === "steam" && game.steamAppId && game.playtimeMinutes >= 120)
    .sort((a, b) => b.playtimeMinutes - a.playtimeMinutes).slice(0, 200);
  if (!played.length) return;
  const details = await comingDetails(played.map((game) => game.steamAppId!)).catch(() => [] as ComingDetail[]);
  const franchises = Object.fromEntries(details.map((detail) => [detail.appid, detail.franchises]));
  const off = new Set(useNewGames.getState().seriesOff);
  // Every series he plays goes to Settings (switched-off ones too, so they can come back); only the ones on are followed.
  const series = seriesFromPlay(played.map((game) => ({ id: game.id, name: game.name, minutes: game.playtimeMinutes, franchises: franchises[game.steamAppId!] ?? [] })), new Set());
  useComing.setState({ playedFranchises: franchises, series });
  // The next games of each series: Steam's store search for its name, kept when Steam names the same franchise.
  const mine = ownedAppIds();
  const found: { id: number; series: string }[] = [];
  for (const entry of series) {
    if (off.has(seriesKey(entry.name))) continue;
    const ids = (await seriesSearch(entry.name).catch(() => [] as number[])).filter((id) => !mine.has(id));
    if (!ids.length) continue;
    const of = await comingDetails(ids).catch(() => [] as ComingDetail[]);
    for (const detail of of) {
      if (!detail.coming && !(detail.releaseAt && detail.releaseAt * 1000 > Date.now() - 3 * 86_400_000)) continue;
      if (detail.franchises.some((name) => seriesKey(name) === seriesKey(entry.name))) found.push({ id: detail.appid, series: entry.name });
    }
  }
  seriesIds = found;
  api.log("info", `[core:newgames] series: ${series.length} series, ${found.length} coming games found`);
  await refreshComing(true);
  tellSeriesNews();
}

/** Jarvis's three lines for a sequel: its page, its date, release day. Each said once, never in a game or film. */
function tellSeriesNews() {
  const told = useNewGames.getState().seriesTold;
  const off = new Set(useNewGames.getState().seriesOff);
  const now = Date.now();
  const updates: Record<string, typeof told[string]> = {};
  for (const entry of useComing.getState().games) {
    if (entry.why !== "series" || !entry.series || off.has(seriesKey(entry.series))) continue;
    const news = seriesNewsDue(entry.release, now, told[entry.id] ?? []);
    if (!news) continue;
    const target = countdownTarget(entry.release);
    const line = news === "out" ? t("{name} is out. The next {series} is here.", { name: entry.name, series: entry.series })
      : news === "date" && target ? t("{name} has a date: {day}.", { name: entry.name, day: new Date(target).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }) })
      : t("{name} has a Steam page. Another {series}, it seems.", { name: entry.name, series: entry.series });
    notify(line, "info", "system", false, { detail: t("Jarvis · Series you play"), gameId: entry.id });
    api.log("info", `[core:newgames] series news (${news}): ${entry.name}`);
    updates[entry.id] = [...(told[entry.id] ?? []), news];
  }
  if (Object.keys(updates).length) changeNewGames((state) => ({ seriesTold: { ...state.seriesTold, ...updates } }));
}

let started = false;
/** Starts the background looks once (Coming up hourly, preloads hourly, series daily). Quiet while a game or film is in front. */
export function watchNewGames() {
  if (started) return;
  started = true;
  const busy = () => useStore.getState().running.some((entry) => entry.detected) || document.hidden;
  window.setTimeout(() => void refreshComing().then(lookForPreloads), 45_000);
  window.setInterval(() => { if (!busy()) void refreshComing().then(lookForPreloads); }, PRELOAD_LOOK_MS);
  let seriesAt = 0;
  const series = () => { if (busy() || Date.now() - seriesAt < SERIES_MS) return; seriesAt = Date.now(); void readSeries(); };
  window.setTimeout(series, 3 * 60_000);
  window.setInterval(series, 60 * 60_000);
}
