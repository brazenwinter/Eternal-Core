// Live TV's data (Core 1.2.0): the channel list and the guide, read by Core's backend
// (src-tauri/src/eternal/livetv.rs) from the M3U and XMLTV addresses Vonn enters in Settings, which
// are kept as Core secrets and never come back to the interface. Favourites live in Core's settings.
import { create } from "zustand";
import { isTauri } from "../../api";
import { core } from "../coreApi";
import { eternalSettings, setEternal } from "../settings";

export type LiveChannel = { key: string; number: number; name: string; logo?: string | null; group?: string | null; url: string;
  /** Core 2.0.0: the playlist's tvg-id (guide and Sports matching) and which provider (1 to 6) the channel comes from. */
  tvgId?: string; provider?: number };
export type Programme = { start: number; stop: number; title: string; desc?: string; category?: string;
  /** Core 1.2.0 Sports: the guide's sub-title and its further categories (livetv/parse.rs). */
  subtitle?: string; tags?: string[] };
type Status = { configured: boolean; guide: boolean; guideLoading: boolean; guideUpdated: number | null; guideError: string | null;
  channels: LiveChannel[]; error: string | null;
  /** Core 2.0.0: providers whose list couldn't be read (the rest still show). */
  providerErrors?: { provider: number; error: string }[] };

export const useLiveTv = create<{ status: Status | null; loading: boolean; programmes: Record<string, Programme[]>; revision: number }>(
  () => ({ status: null, loading: false, programmes: {}, revision: 0 }));

let loading: Promise<void> | undefined;
let polling: number | undefined;

/** Reads the channels (and, in the background, the guide when it's a few hours old). */
export function loadLiveTv(refresh = false): Promise<void> {
  if (!isTauri) return Promise.resolve();
  if (loading) return loading;
  useLiveTv.setState({ loading: true });
  loading = core<Status>("livetv_load", { refresh }).then((status) => {
    const previous = useLiveTv.getState().status;
    const guideChanged = previous?.guideUpdated !== status.guideUpdated;
    useLiveTv.setState((state) => ({ status, programmes: guideChanged ? {} : state.programmes, revision: state.revision + (guideChanged ? 1 : 0) }));
    // While the guide is being read, look again every few seconds.
    window.clearTimeout(polling);
    if (status.guideLoading) polling = window.setTimeout(() => void loadLiveTv(), 4000);
  }).catch(() => {
    useLiveTv.setState({ status: { configured: false, guide: false, guideLoading: false, guideUpdated: null, guideError: null, channels: [], error: null } });
  }).finally(() => {
    loading = undefined;
    useLiveTv.setState({ loading: false });
  });
  return loading;
}

const asked = new Set<string>();
/** The guide for these channels around `from..to` (Unix seconds), asked once per channel and span. */
export async function wantProgrammes(keys: string[], from: number, to: number) {
  const span = Math.floor(from / 7200) + ":" + Math.ceil(to / 7200) + ":" + useLiveTv.getState().revision;
  const missing = keys.filter((key) => !asked.has(key + "|" + span));
  if (!missing.length || !isTauri) return;
  missing.forEach((key) => asked.add(key + "|" + span));
  const found = await core<Record<string, Programme[]>>("livetv_programmes", { keys: missing, from: from - 3 * 3600, to: to + 3 * 3600 }).catch(() => null);
  if (!found) { missing.forEach((key) => asked.delete(key + "|" + span)); return; }
  useLiveTv.setState((state) => {
    const programmes = { ...state.programmes };
    for (const key of missing) {
      const merged = new Map((programmes[key] ?? []).map((programme) => [programme.start, programme]));
      for (const programme of found[key] ?? []) merged.set(programme.start, programme);
      programmes[key] = [...merged.values()].sort((a, b) => a.start - b.start);
    }
    return { programmes };
  });
}

/** What's on a channel at `at` (Unix seconds), and what follows it. */
export function onNow(list: Programme[] | undefined, at: number) {
  const index = list?.findIndex((programme) => programme.start <= at && programme.stop > at) ?? -1;
  return { now: index >= 0 ? list![index] : undefined, next: index >= 0 ? list![index + 1] : list?.find((programme) => programme.start > at) };
}

export const isFavourite = (key: string, favourites: readonly string[]) => favourites.includes(key);
export function toggleFavourite(key: string) {
  const current = eternalSettings().liveTvFavourites;
  return setEternal({ liveTvFavourites: current.includes(key) ? current.filter((entry) => entry !== key) : [...current, key] });
}

/** The channels in guide order: favourites first, then the list's own order. */
export function guideOrder(channels: LiveChannel[], favourites: readonly string[]) {
  if (!favourites.length) return channels;
  const set = new Set(favourites);
  return [...channels.filter((channel) => set.has(channel.key)), ...channels.filter((channel) => !set.has(channel.key))];
}
