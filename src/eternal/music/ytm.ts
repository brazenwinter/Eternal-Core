// What Core asks of its own signed-in YouTube Music page (Core 2.0.0, review "Music"; src-tauri/src/eternal/ytm_page.rs):
// YouTube Music's own Speed dial shelf and your YouTube Music podcasts. The page makes the requests with its own
// sign-in; only titles, artwork, ids and lengths come back. Kept here for the session, and the last good Speed
// dial in this PC's page storage (no account data), so the dial never shows empty after a bad moment.
import { create } from "zustand";
import { core } from "../coreApi";
import { useServiceLinks } from "../../serviceLinks";
import { useEffect } from "react";
import { HOME_SAVED, homeSettled, homeToSave, usableSavedHome } from "./homeFirst";

export type DialKind = "track" | "album" | "playlist" | "station" | "artist" | "podcast" | "episode";
export type DialItem = { kind: DialKind; id: string; title: string; subtitle?: string | null; art?: string | null; path: string;
  videoId?: string | null; playlistId?: string | null;
  /** 2.1.0: YouTube Music says this song is one of your uploads; its length in seconds where a list shows one. */
  upload?: boolean; seconds?: number };
type DialAnswer = { signedIn: boolean; source: "speed_dial" | "history" | ""; items: DialItem[] };

/** `start`: 2.3.0, where you stopped (seconds, 0 for the start); `video`: a video podcast's episode (it can be watched). */
export type YtmEpisode = { id: string; title: string; date?: string | null; seconds?: number; played?: number; summary?: string | null;
  art?: string | null; show?: string | null; showId?: string | null; start?: number; video?: boolean };
export type YtmShow = { id: string; title: string; author?: string | null; art?: string | null };
type PodcastAnswer = { signedIn: boolean; shows: YtmShow[]; later: YtmEpisode[]; fresh: YtmEpisode[] };
export type YtmShowPage = YtmShow & { description?: string | null; episodes: YtmEpisode[] };

const LAST_GOOD = "core.music.speedDial.youtube";
const DIAL_KEEP = 30 * 60_000;
const PODCASTS_KEEP = 10 * 60_000;

function lastGood(): DialItem[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LAST_GOOD) ?? "null");
    return Array.isArray(raw?.items) ? raw.items.filter((item: DialItem) => item && typeof item.title === "string" && typeof item.path === "string") : [];
  } catch { return []; }
}

/** `error`: 2.1.0, the last read failed (the page's short reason; the Music tab says it couldn't reach YouTube Music). */
export const useYouTubeDial = create<{ items: DialItem[]; source: string; at: number; loading: boolean; error?: string }>(() => ({
  items: lastGood(), source: "cached", at: 0, loading: false,
}));

/** YouTube Music's Speed dial (its own shelf, else your listening history, else the last good one). */
/** 3.4.0 (code check N1240): which account the answers are for; signing out moves it on, so a late answer is dropped. */
let account = 0;
export async function loadYouTubeDial(force = false) {
  const state = useYouTubeDial.getState();
  if (state.loading || (!force && Date.now() - state.at < DIAL_KEEP)) return;
  useYouTubeDial.setState({ loading: true });
  const mine = account;
  try {
    const answer = await core<DialAnswer | null>("ytm_speed_dial");
    if (mine !== account) return;
    if (answer && !answer.signedIn) { useYouTubeDial.setState({ items: [], source: "", at: Date.now(), error: undefined }); return; }
    const items = (answer?.items ?? []).slice(0, 27);
    if (items.length) {
      useYouTubeDial.setState({ items, source: answer!.source, at: Date.now(), error: undefined });
      try { localStorage.setItem(LAST_GOOD, JSON.stringify({ items, source: answer!.source })); } catch { /* the session keeps it */ }
    } else useYouTubeDial.setState({ at: Date.now(), error: undefined }); // keep the last good dial
  } catch (error) { if (mine === account) useYouTubeDial.setState({ at: Date.now() - DIAL_KEEP + 60_000, error: String(error ?? "failed") }); } // try again in a minute
  finally { useYouTubeDial.setState({ loading: false }); }
}

/** Keeps YouTube Music's Speed dial fresh while `active` and signed in. */
export function useYouTubeDialItems(active: boolean) {
  const linked = useServiceLinks((links) => links.youtubeMusic);
  useEffect(() => { if (active && linked) void loadYouTubeDial(); }, [active, linked]);
  const items = useYouTubeDial((state) => state.items);
  return linked ? items : [];
}

export const useYouTubePodcasts = create<{ shows: YtmShow[]; later: YtmEpisode[]; fresh: YtmEpisode[]; at: number; loading: boolean; signedIn: boolean; error?: string }>(() => ({
  shows: [], later: [], fresh: [], at: 0, loading: false, signedIn: false,
}));

/** Your YouTube Music podcasts: shows in your library, Episodes for later and New episodes. */
export async function loadYouTubePodcasts(force = false) {
  const state = useYouTubePodcasts.getState();
  if (state.loading || (!force && Date.now() - state.at < PODCASTS_KEEP)) return;
  useYouTubePodcasts.setState({ loading: true });
  const mine = account;
  try {
    const answer = await core<PodcastAnswer | null>("ytm_podcasts");
    if (mine !== account) return;
    if (answer) useYouTubePodcasts.setState({ shows: answer.shows ?? [], later: answer.later ?? [], fresh: answer.fresh ?? [], signedIn: answer.signedIn, at: Date.now(), error: undefined });
  } catch (error) { if (mine === account) useYouTubePodcasts.setState({ at: Date.now() - PODCASTS_KEEP + 60_000, error: String(error ?? "failed") }); }
  finally { useYouTubePodcasts.setState({ loading: false }); }
}

const shows = new Map<string, { at: number; page: Promise<YtmShowPage | null> }>();
/** One YouTube Music show and its episodes, asked once every ten minutes at most. */
export function youTubeShow(id: string): Promise<YtmShowPage | null> {
  const kept = shows.get(id);
  if (kept && Date.now() - kept.at < PODCASTS_KEEP) return kept.page;
  const page = core<YtmShowPage | null>("ytm_podcast_show", { id });
  shows.set(id, { at: Date.now(), page });
  page.catch(() => shows.delete(id));
  return page;
}

/** A station's songs (a mix or radio from Speed dial). */
export const youTubeStation = (playlistId: string, videoId?: string | null) =>
  core<{ playlistId: string; tracks: import("../../youtubeMusic").YouTubeMusicItem[] }>("ytm_station", { playlistId, videoId: videoId ?? null });

// ---- Home, as YouTube Music lays it out (2.1.0, T20Music) ----
export type YtmChip = { title: string; params: string | null; selected: boolean };
export type YtmShelf = { title: string; strapline?: string | null; layout: "dial" | "list" | "tiles"; items: DialItem[] };
type HomeAnswer = { signedIn: boolean; chips: YtmChip[]; shelves: YtmShelf[] };
const HOME_KEEP = 20 * 60_000;

/** YouTube Music's home for the chip chosen (`params`, null for everything): its chips and shelves. `error` when the
 *  last read failed; the last good home stays shown. */
/** 3.3.0 (M1): the last good Home from this PC's page storage, shown at once (`fromDisk`) until the fresh one lands. */
function savedHome() {
  try { return usableSavedHome<YtmChip, YtmShelf>(JSON.parse(localStorage.getItem(HOME_SAVED) ?? "null"), Date.now()); } catch { return null; }
}
const saved = savedHome();
export const useYouTubeHome = create<{ chips: YtmChip[]; shelves: YtmShelf[]; params: string | null; at: number; loading: boolean; signedIn: boolean; error?: string;
  /** 3.3.0 (M1): what shows is the copy kept from last time; the fresh one is on its way. */
  fromDisk?: boolean }>(() => ({
  chips: saved?.chips ?? [], shelves: saved?.shelves ?? [], params: null, at: 0, loading: false, signedIn: true, fromDisk: !!saved,
}));
let homeAsk = 0;
const homeLog = (line: string) => { void import("../../api").then(({ api }) => api.log("info", `[core:music] home: ${line}`)).catch(() => {}); };
/** `why`: 3.3.0 (M1), for the timing line: the Music tab opened, or the warm-up a little after start. */
/** 3.4.0 (code check N1241): the read under way, so a screen that opens during the warm-up waits for it. */
let homeRunning: Promise<void> | undefined;
export function loadYouTubeHome(params: string | null = useYouTubeHome.getState().params, force = false, why: "open" | "warm" = "open"): Promise<void> {
  const state = useYouTubeHome.getState();
  if (!force && params === state.params && state.loading && homeRunning) return homeRunning;
  if (!force && params === state.params && (state.loading || Date.now() - state.at < HOME_KEEP)) return Promise.resolve();
  const run = readYouTubeHome(params, why);
  homeRunning = run;
  return run.finally(() => { if (homeRunning === run) homeRunning = undefined; });
}

async function readYouTubeHome(params: string | null, why: "open" | "warm") {
  const state = useYouTubeHome.getState();
  const ask = ++homeAsk;
  const began = performance.now();
  useYouTubeHome.setState({ loading: true, params });
  try {
    const answer = await core<HomeAnswer | null>("ytm_home", { params });
    if (ask !== homeAsk) return;
    // The home's own Speed dial shelf is the dial too (no second request for it).
    const dial = !params ? answer?.shelves?.find((shelf) => shelf.layout === "dial")?.items ?? [] : [];
    if (dial.length) {
      useYouTubeDial.setState({ items: dial.slice(0, 27), source: "speed_dial", at: Date.now(), error: undefined });
      try { localStorage.setItem(LAST_GOOD, JSON.stringify({ items: dial.slice(0, 27), source: "speed_dial" })); } catch { /* the session keeps it */ }
    }
    const chips = answer?.chips?.length ? answer.chips : state.chips;
    const shelves = answer?.shelves ?? [];
    useYouTubeHome.setState({ chips, shelves, signedIn: answer?.signedIn ?? true, at: Date.now(), error: undefined, fromDisk: false });
    if (!params && shelves.length && answer?.signedIn !== false) {
      try { localStorage.setItem(HOME_SAVED, JSON.stringify(homeToSave(chips, shelves, Date.now()))); } catch { /* the session keeps it */ }
    }
    homeLog(`answer in ${Math.round(performance.now() - began)} ms (${why}), ${shelves.length} shelves, ${state.fromDisk && state.shelves.length ? "the copy from last time showed meanwhile" : state.shelves.length ? "the last answer showed meanwhile" : "nothing to show meanwhile"}`);
  } catch (error) {
    if (ask !== homeAsk) return;
    homeLog(`didn't answer after ${Math.round(performance.now() - began)} ms (${why}): ${String(error ?? "failed").slice(0, 120)}`);
    useYouTubeHome.setState({ at: Date.now() - HOME_KEEP + 60_000, error: String(error ?? "failed") });
  } finally {
    if (ask === homeAsk) useYouTubeHome.setState({ loading: false });
    homeSettled();
  }
}

/** 3.3.0: signing out forgets the Home and the Speed dial kept from last time, on screen and on this PC, so the next
 *  account never starts on the last one's. An answer still on its way is dropped. */
export function forgetYouTubeHome() {
  homeAsk++;
  account++;
  // N1240: the last account's podcasts and the pages read for it go too.
  useYouTubePodcasts.setState({ shows: [], later: [], fresh: [], at: 0, loading: false, signedIn: true, error: undefined });
  explored.clear();
  try { localStorage.removeItem(HOME_SAVED); localStorage.removeItem(LAST_GOOD); } catch { /* nothing was kept */ }
  useYouTubeHome.setState({ chips: [], shelves: [], params: null, at: 0, loading: false, signedIn: true, error: undefined, fromDisk: false });
  useYouTubeDial.setState({ items: [], source: "", at: 0, error: undefined });
}

// ---- Explore (2.3.0, 2.2.0 tour "Explore buttons search instead of opening") ----
/** A mood or genre from YouTube Music's Moods and genres: its name, its colour and the params that open its page. */
export type YtmMood = { title: string; params: string; color: string | null };
export type YtmExplorePage = { signedIn: boolean; title: string; shelves: YtmShelf[]; moods: { title: string; items: YtmMood[] }[] };
export type ExploreId = "FEmusic_new_releases" | "FEmusic_charts" | "FEmusic_moods_and_genres" | "FEmusic_moods_and_genres_category";
const EXPLORE_KEEP = 15 * 60_000;
const explored = new Map<string, { at: number; page: Promise<YtmExplorePage | null> }>();

/** One of YouTube Music's Explore pages (a mood's page with its `params`), asked once every fifteen minutes at most. */
export function youTubeExplore(browseId: ExploreId, params?: string | null): Promise<YtmExplorePage | null> {
  const key = `${browseId}:${params ?? ""}`;
  const kept = explored.get(key);
  if (kept && Date.now() - kept.at < EXPLORE_KEEP) return kept.page;
  const page = core<YtmExplorePage | null>("ytm_explore", { browseId, params: params ?? null });
  explored.set(key, { at: Date.now(), page });
  page.catch(() => explored.delete(key));
  return page;
}

/** The moods for Search's Moods and genres row: every mood YouTube Music lists, its own sections in its order. */
export const moodsOf = (page: YtmExplorePage | null | undefined): YtmMood[] => {
  const seen = new Set<string>();
  return (page?.moods ?? []).flatMap((section) => section.items).filter((mood) => !seen.has(mood.params) && !!seen.add(mood.params));
};
