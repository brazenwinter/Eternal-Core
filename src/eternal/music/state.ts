// What the Music tab remembers (Core 1.4.0): recently played, recent searches, and podcasts (shows followed, how
// far each episode got, what was finished, the speed). Kept in the page's own storage on this PC; nothing here is
// an account or a sign-in. Speed dial is one list with the Control Center's, in Core's settings (speedDial.ts).
import { create } from "zustand";
import type { Track } from "../../asterApi";
import { isPinned as pinnedOnDial, pinOf, toggleSpeedDial } from "./speedDial";

export type MusicSource = "pc" | "up" | "yt";
export type MusicKind = "song" | "album" | "artist" | "playlist" | "station";

/** Something that can be played again later: a pin, a recently played item. */
export type MusicRef = {
  key: string;
  kind: MusicKind;
  source: MusicSource;
  title: string;
  subtitle?: string;
  art?: string | null;
  /** YouTube Music path (/watch?v=…, /playlist?list=…, /browse/…). */
  path?: string;
  /** Files on this PC, in play order. */
  paths?: string[];
};

export type PodcastShow = { id: string; title: string; author?: string | null; art?: string | null; feed: string };
export type PodcastProgress = { position: number; duration: number; at: number; show: string; title: string; audio: string; art?: string | null };

type Saved = {
  recent: MusicRef[];
  searches: string[];
  /** 2.1.0: what you opened from Search lately (Search's Recent searches, with their art). */
  searchPicks: MusicRef[];
  shows: PodcastShow[];
  progress: Record<string, PodcastProgress>;
  played: Record<string, number>;
  speed: number;
};

const KEY = "core.music.v14";
const EMPTY: Saved = { recent: [], searches: [], searchPicks: [], shows: [], progress: {}, played: {}, speed: 1 };

function load(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!raw || typeof raw !== "object") return EMPTY;
    const { speedDial: _old, ...rest } = raw as Saved & { speedDial?: unknown }; // 1.4.0 builds before the merge kept pins here
    return { ...EMPTY, ...rest };
  } catch { return EMPTY; }
}

export const useMusicMemory = create<Saved>(() => load());
useMusicMemory.subscribe((state) => {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* the session keeps it */ }
});

const trimPaths = (ref: MusicRef): MusicRef => ref.paths && ref.paths.length > 400 ? { ...ref, paths: ref.paths.slice(0, 400) } : ref;

export const isPinned = (key: string) => pinnedOnDial(key);

/** Pins to Speed dial (the one the Control Center shows too), or unpins. Answers what happened, for the toast. */
export function togglePin(ref: MusicRef & { tracks?: Track[] }): "pinned" | "unpinned" | "full" {
  return toggleSpeedDial(pinOf(ref, ref.tracks));
}

export function rememberPlayed(ref: MusicRef) {
  const recent = [trimPaths(ref), ...useMusicMemory.getState().recent.filter((item) => item.key !== ref.key)].slice(0, 12);
  useMusicMemory.setState({ recent });
}

export function rememberSearch(query: string) {
  const text = query.trim();
  if (!text) return;
  const searches = [text, ...useMusicMemory.getState().searches.filter((item) => item.toLowerCase() !== text.toLowerCase())].slice(0, 10);
  useMusicMemory.setState({ searches });
}
export function rememberSearchPick(ref: MusicRef) {
  const searchPicks = [trimPaths(ref), ...useMusicMemory.getState().searchPicks.filter((item) => item.key !== ref.key)].slice(0, 8);
  useMusicMemory.setState({ searchPicks });
}
export function forgetSearchPick(key: string) {
  useMusicMemory.setState({ searchPicks: useMusicMemory.getState().searchPicks.filter((item) => item.key !== key) });
}
export function forgetSearch(query: string) {
  useMusicMemory.setState({ searches: useMusicMemory.getState().searches.filter((item) => item !== query) });
}

export const isFollowing = (feed: string) => useMusicMemory.getState().shows.some((show) => show.feed === feed);
export function toggleFollow(show: PodcastShow) {
  const { shows } = useMusicMemory.getState();
  useMusicMemory.setState({ shows: shows.some((item) => item.feed === show.feed) ? shows.filter((item) => item.feed !== show.feed) : [...shows, show] });
}

export function saveProgress(id: string, progress: PodcastProgress) {
  const all = { ...useMusicMemory.getState().progress, [id]: progress };
  // The 40 most recent are plenty for Continue listening.
  const kept = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 40);
  useMusicMemory.setState({ progress: Object.fromEntries(kept) });
}

export function markPlayed(id: string, played: boolean) {
  const marks = { ...useMusicMemory.getState().played };
  const progress = { ...useMusicMemory.getState().progress };
  if (played) { marks[id] = Date.now(); delete progress[id]; } else delete marks[id];
  const kept = Object.entries(marks).sort((a, b) => b[1] - a[1]).slice(0, 2000);
  useMusicMemory.setState({ played: Object.fromEntries(kept), progress });
}

export const SPEEDS = [1, 1.25, 1.5, 1.75, 2, 0.75] as const;
export function nextSpeed() {
  const { speed } = useMusicMemory.getState();
  const next = SPEEDS[(SPEEDS.indexOf(speed as typeof SPEEDS[number]) + 1) % SPEEDS.length] ?? 1;
  useMusicMemory.setState({ speed: next });
  return next;
}
