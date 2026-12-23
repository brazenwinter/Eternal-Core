// Core 2.0.0 (owner's notes after watching shows, 20 Dec): "settings should allow you to pick a preferred source.
// Flixstreams is almost never better as that is added for IPTV mostly". The order of Stremio's add-ons, by name, as
// set in Settings › Stremio › Preferred source. The first is tried first: it leads the Ways to watch list, gives the
// Best match and is where Play next episode looks first. Nothing set: every add-on is equal, FlixStreams last.
// Only names are kept or logged here; an add-on's address can hold a key, so it never leaves stremio.ts.
import { useMemo } from "react";
import { create } from "zustand";
import { stremioAddons } from "../../asterApi";
import { useStore } from "../../store";
import { getManifest, type Manifest } from "../../stremio";
import { eternalSettings } from "../settings";
import { useShowPrefs } from "./showPrefs";
import { orderWithShow } from "./showRules";

/** FlixStreams came in for Live TV (IPTV); for films and shows it goes last unless the owner moves it. */
export const isIptvFirstAddon = (name: string | undefined) => !!name && /\bflix\s*streams?\b/i.test(name);

const key = (name: string | undefined) => (name ?? "").trim().toLocaleLowerCase();

/** A rank per add-on name: lower is tried first. Listed names in their order, then the unlisted, then FlixStreams
 *  (when the list doesn't place it). */
export function sourceRanker(order: string[]): (provider: string | undefined) => number {
  const places = new Map(order.map((name, index) => [key(name), index]));
  return (provider) => {
    const place = places.get(key(provider));
    if (place !== undefined) return place;
    return isIptvFirstAddon(provider) ? order.length + 1 : order.length;
  };
}

export function preferredSourceOrder(): string[] {
  return eternalSettings().streamSourceOrder;
}

/** The saved order, for components (re-renders when Settings changes it). 2.4.0: `show`, a show's own preferred add-on
 *  (X's Options on the show, showPrefs.ts) goes first. */
export function useSourceRanker(show?: string) {
  const order = useStore((s) => (s.settings?.aster?.eternal as { streamSourceOrder?: string[] } | undefined)?.streamSourceOrder) ?? EMPTY;
  const own = useShowPrefs(show)?.source;
  return useMemo(() => sourceRanker(orderWithShow(order, own)), [order, own]);
}
const EMPTY: string[] = [];

/** Names in the preferred order (stable for equal ranks). */
export function sortByPreference(names: string[], rank: (name: string) => number): string[] {
  return names.map((name, index) => ({ name, index })).sort((a, b) => rank(a.name) - rank(b.name) || a.index - b.index).map(({ name }) => name);
}

const givesStreams = (manifest: Manifest) => (manifest.resources ?? []).some((item) =>
  item === "stream" || (!!item && typeof item === "object" && (item as { name?: unknown }).name === "stream"))
  && (!manifest.types || manifest.types.some((type) => type === "movie" || type === "series"));

/** The installed add-ons that give films and shows a way to watch, by name, as Settings lists them. */
export const useStreamAddons = create<{ names: string[]; loading: boolean; loaded: boolean }>(() => ({ names: [], loading: false, loaded: false }));

export async function loadStreamAddons() {
  if (useStreamAddons.getState().loading) return;
  useStreamAddons.setState({ loading: true });
  const local = useStore.getState().settings?.aster?.streamingAddons ?? [];
  const account = await stremioAddons().catch(() => []);
  const handles = [...new Set([...account.map((item) => item.id), ...local])];
  const read = await Promise.allSettled(handles.map((handle) => getManifest(handle)));
  const names: string[] = [];
  for (const result of read) {
    if (result.status !== "fulfilled" || !givesStreams(result.value)) continue;
    const name = result.value.name.trim();
    if (name && !names.some((entry) => key(entry) === key(name))) names.push(name);
  }
  useStreamAddons.setState({ names, loading: false, loaded: true });
}

/** The list as Settings shows it: the saved order first (names no longer installed drop out), then the rest by rank. */
export function arrangedAddons(names: string[], order: string[]): string[] {
  const rank = sourceRanker(order);
  return sortByPreference(names, rank);
}
