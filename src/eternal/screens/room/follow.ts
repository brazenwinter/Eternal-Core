// Core 4.0.0 (room slice, board M40Follow): the main window's side of "the monitor follows you". The Library, the Store and
// Stremio each call useFollowFocus with what's highlighted (one line each); this waits until he stops (80 ms after the last
// move), gathers what Core already knows about it and leaves the rest out, and hands the lines to the feeder. Nothing is
// followed beside a game, without the monitor, or for an adult game.
import { useEffect } from "react";
import { create } from "zustand";
import type { Meta } from "../../../stremio";
import { gamesRunning, useStore } from "../../../store";
import type { Game } from "../../../types";
import { isAdult } from "../../adult/adult";
import { useAchievementLists } from "../../achievements/data";
import { forgeable, refreshTile, useForgeTiles } from "../../forge/api";
import { hltbCached, hltbFor } from "../../hltb";
import { cheapest, loadPrices, priceAmount, useStorePrices } from "../../storefront/data";
import { secondPresent } from "../second";
import { SETTLE_MS, followData, type Focused } from "./followRules.ts";
import { useRoom } from "./state.ts";

export type FollowFocus =
  | { kind: "game"; game: Game }
  | { kind: "store"; game: Game }
  | { kind: "film"; meta: Meta; stopped?: { position: number; duration: number; updated: number } | null };

const keyOf = (focus: FollowFocus | null) => !focus ? null
  : focus.kind === "film" ? `film:${focus.meta.type}:${focus.meta.id}` : `${focus.kind}:${focus.game.id}`;

const useFocus = create<{ focus: FollowFocus | null; key: string | null; at: number }>(() => ({ focus: null, key: null, at: 0 }));

const hour12 = () => !/^h2[34]$/.test(new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hourCycle ?? "h12");
const dayText = (at: number) => new Date(at).toLocaleDateString(undefined, { month: "long", day: "numeric" });

/** "Friday" within a week, "December 3" within a month; null for anything older or unknown. */
function outSince(release: string | null | undefined, now: number): string | null {
  const at = release ? Date.parse(release) : NaN;
  if (!Number.isFinite(at) || at > now) return null;
  const days = (now - at) / 86_400_000;
  if (days < 7) return new Date(at).toLocaleDateString(undefined, { weekday: "long" });
  return days < 31 ? dayText(at) : null;
}

/** 4.0.0 review: the games HowLongToBeat was asked about in this run. A read that failed caches nothing, so asking again
 *  on every rebuild looped (rebuild, ask, rebuild...) for as long as the site couldn't be read; it's asked once now. */
const askedHltb = new Set<string>();

function hours(game: Game): number | null {
  const times = hltbCached(game);
  if (times === undefined) {
    if (!askedHltb.has(game.id)) { askedHltb.add(game.id); void hltbFor(game).then(() => rebuild()); }
    return null;
  }
  return times && times.main > 0 ? times.main : null;
}

function facts(focus: FollowFocus, now: number): Focused {
  if (focus.kind === "game") {
    const { game } = focus;
    const list = useAchievementLists.getState().lists[game.id]?.list ?? [];
    const last = list.filter((entry) => entry.unlocked && entry.unlockedAt).sort((a, b) => (b.unlockedAt ?? 0) - (a.unlockedAt ?? 0))[0];
    const tile = useForgeTiles.getState().byId[game.id];
    if (!tile && forgeable(game)) void refreshTile(game);
    const ach = game.achievements;
    return { kind: "game", facts: {
      key: `game:${game.id}`, title: game.name, tint: game.color ?? null, adult: isAdult(game), playedMinutes: game.playtimeMinutes ?? 0,
      hltbHours: hours(game),
      achievements: ach && ach.total > 0 ? { unlocked: ach.unlocked, total: ach.total, last: last?.name ?? null } : null,
      save: null, // Core keeps no "last saved" time for every game yet: the line is left out (store_saves covers only some)
      mods: tile?.summary ? { on: tile.summary.modsOn, updates: tile.summary.updates } : null,
    } };
  }
  if (focus.kind === "store") {
    const { game } = focus;
    const library = useStore.getState().games;
    const prices = game.steamAppId ? useStorePrices.getState().prices[game.steamAppId] : undefined;
    if (game.steamAppId && !prices) void loadPrices(game);
    const best = cheapest(prices);
    const lowest = priceAmount(prices?.lowest);
    const fallback = game.price && game.price !== "Free" ? { price: game.price, shop: game.source === "xbox" ? "Xbox" : "Steam" } : null;
    const owned = library.length ? library.some((mine) => mine.id === game.id || (!!game.steamAppId && mine.steamAppId === game.steamAppId)) : null;
    return { kind: "store", facts: {
      key: `store:${game.id}`, title: game.name, tint: game.color ?? null, adult: isAdult(game),
      outSince: outSince(game.releaseDate, now), hltbHours: hours(game),
      best: best ? { price: best.price, shop: best.shop } : fallback,
      lowestSoFar: !!best && best.amount != null && lowest != null && best.amount <= lowest,
      owned, friend: null, // friends' playtime this week isn't something Core reads yet: left out
    } };
  }
  const runtime = focus.meta.runtime ? parseInt(focus.meta.runtime, 10) : NaN;
  const stopped = focus.stopped && focus.stopped.position > 60 && focus.stopped.position < focus.stopped.duration - 60
    ? { minutes: focus.stopped.position / 60, day: dayText(focus.stopped.updated) } : null;
  return { kind: "film", facts: {
    key: `film:${focus.meta.type}:${focus.meta.id}`, title: focus.meta.name,
    runtimeMinutes: focus.meta.type === "movie" && Number.isFinite(runtime) && runtime > 0 ? runtime : null, stopped,
  } };
}

let timer: ReturnType<typeof setTimeout> | null = null;
/** Builds the lines for what he rests on now, once he has rested SETTLE_MS (and again when late data arrives). */
function rebuild() {
  const { focus } = useFocus.getState();
  const state = useStore.getState();
  if (!focus || !secondPresent() || gamesRunning(state).length) {
    if (useRoom.getState().follow) useRoom.setState({ follow: null });
    return;
  }
  // An adult game gets nothing on the monitor (followData leaves it out); 4.0.0 review: nor is anything looked up for it.
  if (focus.kind !== "film" && isAdult(focus.game)) {
    if (useRoom.getState().follow) useRoom.setState({ follow: null });
    return;
  }
  useRoom.setState({ follow: followData(facts(focus, Date.now()), new Date(), hour12()) });
}

function setFocus(focus: FollowFocus | null) {
  const key = keyOf(focus);
  if (useFocus.getState().key === key) return;
  useFocus.setState({ focus, key, at: Date.now() });
  if (timer) clearTimeout(timer);
  // Fast scrolling changes nothing below: the page keeps the last thing he rested on until he rests again.
  timer = setTimeout(() => { timer = null; rebuild(); }, focus ? SETTLE_MS : 0);
}

/** One line in the Library, the Store and Stremio: what's highlighted there now (null: nothing, or not that page). */
export function useFollowFocus(focus: FollowFocus | null) {
  const key = keyOf(focus);
  useEffect(() => { setFocus(focus); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (useFocus.getState().key === key) setFocus(null); }, [key]);
}

/** Once, from RoomLayer: late facts (prices, Forge, achievements) and games starting or ending redraw the lines. */
export function watchFollowFacts(): () => void {
  const stops = [
    useStorePrices.subscribe(() => { if (useFocus.getState().focus?.kind === "store") rebuild(); }),
    useForgeTiles.subscribe(() => { if (useFocus.getState().focus?.kind === "game") rebuild(); }),
    useAchievementLists.subscribe(() => { if (useFocus.getState().focus?.kind === "game") rebuild(); }),
    useStore.subscribe((state, before) => { if (state.running !== before.running) rebuild(); }),
  ];
  return () => stops.forEach((stop) => stop());
}
