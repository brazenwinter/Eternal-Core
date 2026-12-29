// Live TV's data (Core 1.2.0): the channel list and the guide, read by Core's backend
// (src-tauri/src/eternal/livetv.rs) from the M3U and XMLTV addresses Vonn enters in Settings, which
// are kept as Core secrets and never come back to the interface. Favourites live in Core's settings.
import { create } from "zustand";
import { isTauri } from "../../api";
import { errorText } from "../../i18n";
import { api } from "../../api";
import { core } from "../coreApi";
import { eternalSettings, setEternal } from "../settings";
import { notify } from "../../notifications";
import { t } from "../../i18n";
import { groupKey, hideChannel as hideKey, showChannel, UNDO_MS, withoutHidden } from "./hideRules";

export type LiveChannel = { key: string; number: number; name: string; logo?: string | null; group?: string | null; url: string;
  /** Core 2.0.0: the playlist's tvg-id (guide and Sports matching) and which provider (1 to 6) the channel comes from. */
  tvgId?: string; provider?: number };
export type Programme = { start: number; stop: number; title: string; desc?: string; category?: string;
  /** Core 1.2.0 Sports: the guide's sub-title and its further categories (livetv/parse.rs). */
  subtitle?: string; tags?: string[] };
export type LiveStatus = { configured: boolean; guide: boolean; guideLoading: boolean; guideUpdated: number | null; guideError: string | null;
  channels: LiveChannel[]; error: string | null;
  /** Core 2.0.0: providers whose list couldn't be read (the rest still show). Core 3.4.0: `stale`, its channels from the
   *  last good read still show. */
  providerErrors?: { provider: number; error: string; stale?: boolean }[];
  /** Core 3.4.0 (tour 31): the list is read again behind the scenes; when the one shown was read (Unix seconds). */
  listLoading?: boolean; listUpdated?: number | null;
  /** Core 3.4.0 (M34Groups): every group of the whole list with its count ("<provider>|<group>"), and the whole list's size;
   *  `channels` holds the ones he keeps. */
  groups?: { key: string; provider: number; name: string; count: number }[]; total?: number;
  /** Moves on each time a new guide is kept. */
  guideRevision?: number };
type Status = LiveStatus;

export const useLiveTv = create<{ status: Status | null; loading: boolean; programmes: Record<string, Programme[]>; revision: number }>(
  () => ({ status: null, loading: false, programmes: {}, revision: 0 }));

let loading: Promise<void> | undefined;
/** Code check N0435: a refresh asked for while a load runs is run once that load ends. */
let again = false;
let polling: number | undefined;

/** Core 3.4.0 (M34Groups): the groups he turned off and his favourites (which always stay), told to Core's backend before it
 *  answers, so the list and the guide hold only what he keeps. */
export function keepArgs() {
  const prefs = eternalSettings();
  return { off: prefs.liveTvGroupsOff, keep: prefs.liveTvFavourites };
}

/** The status as Live TV shows it: the channels he hid taken out (the backend's list is left as it is). */
function shown(status: Status): Status {
  const hidden = eternalSettings().liveTvHidden;
  return Object.keys(hidden).length ? { ...status, channels: withoutHidden(status.channels, hidden) } : status;
}

/** What a failed load leaves on screen (N0433): the last good status with the error on it, else an error screen (never
 *  "Add your channel list", which would be wrong when one is set up). Pure, for the tests. */
export function failedStatus(previous: Status | null, error: string): Status {
  if (previous) return { ...previous, error, guideLoading: false, listLoading: false };
  return { configured: true, guide: false, guideLoading: false, guideUpdated: null, guideError: null, channels: [], error };
}

/** Reads the channels (and, in the background, the guide when it's a few hours old). */
export function loadLiveTv(refresh = false): Promise<void> {
  if (!isTauri) return Promise.resolve();
  if (loading) { if (refresh) again = true; return loading; }
  useLiveTv.setState({ loading: true });
  loading = core("livetv_keep", keepArgs()).catch(() => undefined).then(() => core<Status>("livetv_load", { refresh })).then((read) => {
    // Core 3.5.0 (tour 26): the channels he hid leave the list everywhere (guide, Sports, game notices).
    const status = shown(read);
    const previous = useLiveTv.getState().status;
    const guideChanged = previous?.guideUpdated !== status.guideUpdated || previous?.guideRevision !== status.guideRevision;
    useLiveTv.setState((state) => ({ status, programmes: guideChanged ? {} : state.programmes, revision: state.revision + (guideChanged ? 1 : 0) }));
    // While the guide or the list is being read, look again every few seconds.
    window.clearTimeout(polling);
    if (status.guideLoading || status.listLoading) polling = window.setTimeout(() => void loadLiveTv(), 4000);
  }).catch((error) => {
    const text = errorText(error);
    api.log("warn", `[core:livetv] load failed: ${text.slice(0, 160)}`);
    useLiveTv.setState((state) => ({ status: failedStatus(state.status, text) }));
  }).finally(() => {
    loading = undefined;
    useLiveTv.setState({ loading: false });
    if (again) { again = false; void loadLiveTv(true); }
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

// ——— Core 3.5.0 (tour 26, drawing 60): hiding a channel or a group from X, with a slip easy to undo ———

/** The last hide while its notice is up: X brings it back (the guide and Sports read it). */
export const useLiveUndo = create<{ until: number; undo: (() => void) | null }>(() => ({ until: 0, undo: null }));

/** Runs the undo if its notice is still up; true when it did. */
export function undoLast(now = Date.now()): boolean {
  const { until, undo } = useLiveUndo.getState();
  if (!undo || now > until) return false;
  useLiveUndo.setState({ until: 0, undo: null });
  undo();
  return true;
}

/** Offers X to bring back what was just hidden, with a notice that says so. */
export function offerUndo(text: string, undo: () => void) {
  useLiveUndo.setState({ until: Date.now() + UNDO_MS, undo });
  notify(text, "info", "system", false, { detail: t("X brings it back"), duration: UNDO_MS });
}

/** Leaves the list as it is now, without these channels, until the next read (that applies the same filter). */
function dropNow(keep: (channel: LiveChannel) => boolean) {
  useLiveTv.setState((state) => state.status ? { status: { ...state.status, channels: state.status.channels.filter(keep) } } : {});
}

/** Hides one channel (by key, with its name for Settings › Hidden channels). Favourite channels lose the star too. */
export async function hideLiveChannel(channel: Pick<LiveChannel, "key" | "name">) {
  const prefs = eternalSettings();
  const wasFavourite = prefs.liveTvFavourites.includes(channel.key);
  await setEternal({ liveTvHidden: hideKey(prefs.liveTvHidden, channel.key, channel.name),
    liveTvFavourites: prefs.liveTvFavourites.filter((key) => key !== channel.key) });
  api.log("info", "[core:livetv] hid a channel");
  dropNow((entry) => entry.key !== channel.key);
  // 3.5.0 review: X while the notice is up undoes the whole slip, the star included.
  offerUndo(t("{name} is hidden", { name: channel.name }), () => void bringBackChannel(channel.key, wasFavourite));
}

/** Brings a hidden channel back (`favourite`: with the star it had when X hid it). */
export async function bringBackChannel(key: string, favourite = false) {
  const prefs = eternalSettings();
  await setEternal({ liveTvHidden: showChannel(prefs.liveTvHidden, key),
    ...(favourite && !prefs.liveTvFavourites.includes(key) ? { liveTvFavourites: [...prefs.liveTvFavourites, key] } : {}) });
  api.log("info", "[core:livetv] brought a channel back");
  void loadLiveTv(true);
}

/** Turns a channel's whole group off (Channels you keep, the same switch). Favourites in it stay. */
export async function hideLiveGroup(channel: Pick<LiveChannel, "provider" | "group">) {
  const key = groupKey(channel);
  const off = eternalSettings().liveTvGroupsOff;
  await setEternal({ liveTvGroupsOff: [...new Set([...off, key])] });
  api.log("info", "[core:livetv] turned a group off");
  const favourites = new Set(eternalSettings().liveTvFavourites);
  dropNow((entry) => favourites.has(entry.key) || groupKey(entry) !== key);
  void loadLiveTv(true);
  const name = channel.group?.trim() || t("No group");
  offerUndo(t("{name} is hidden", { name }), () => {
    void setEternal({ liveTvGroupsOff: eternalSettings().liveTvGroupsOff.filter((entry) => entry !== key) }).then(() => loadLiveTv(true));
  });
}
