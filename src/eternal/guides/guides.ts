// Guides for the game being played (1.4.0, T13NowPlaying): a chaptered walkthrough video from YouTube and
// Steam Community guides, read by Core's Rust side (src-tauri/src/eternal/guides.rs) from the public pages,
// with no sign-in and no key. Each answer is kept for a day; what you picked (the video, the chapter you
// reached) is kept per game so the walkthrough picks up where you stopped.
import { core } from "../coreApi";
import type { Game } from "../../types";

export type GuideVideo = { id: string; title: string; channel?: string | null; seconds?: number | null };
export type GuideChapter = { title: string; at: number };
export type CommunityGuide = { id: string; title: string; summary?: string | null; rating?: number | null; author?: string | null };
export type GuideSection = { title: string; text: string };
export type GuideText = { title: string; sections: GuideSection[] };

const DAY = 24 * 3600 * 1000;
const memory = new Map<string, Promise<unknown>>();

const PREFIX = "core.guides.v1:";

/** Core 3.4.0 (code check N0409): guides older than a day are deleted, not only skipped, so read guides never fill
 *  the storage that walkthrough progress and other choices are kept in. Once a session, and again when a write fails. */
export function pruneExpiredGuides(now = Date.now()): number {
  let removed = 0;
  try {
    for (let index = localStorage.length - 1; index >= 0; index--) {
      const name = localStorage.key(index);
      if (!name?.startsWith(PREFIX)) continue;
      let at = 0;
      try { at = (JSON.parse(localStorage.getItem(name) ?? "null") as { at?: number } | null)?.at ?? 0; } catch { /* broken: removed */ }
      if (!(now - at < DAY)) { localStorage.removeItem(name); removed++; }
    }
  } catch { /* storage unavailable */ }
  return removed;
}
let pruned = false;
/** Writes, and when the storage is full, clears old guides and tries once more. */
function store(name: string, value: string) {
  if (!pruned) { pruned = true; pruneExpiredGuides(); }
  try { localStorage.setItem(name, value); return; } catch { /* full */ }
  pruneExpiredGuides();
  try { localStorage.setItem(name, value); } catch { /* still full */ }
}

function remembered<T>(key: string, ask: () => Promise<T>): Promise<T> {
  const storageKey = PREFIX + key;
  try {
    const entry = JSON.parse(localStorage.getItem(storageKey) ?? "null") as { at: number; value: T } | null;
    if (entry && Date.now() - entry.at < DAY) return Promise.resolve(entry.value);
  } catch { /* asked again */ }
  const running = memory.get(key) as Promise<T> | undefined;
  if (running) return running;
  const request = ask().then((value) => {
    try { store(storageKey, JSON.stringify({ at: Date.now(), value })); } catch { /* unserialisable */ }
    return value;
  }).finally(() => memory.delete(key));
  memory.set(key, request);
  return request;
}

const query = (game: Game) => `${game.name.replace(/[™®©]/g, "").trim()} full walkthrough`;
export const walkthroughs = (game: Game) => remembered(`videos:${game.id}`, () => core<GuideVideo[]>("guide_videos", { query: query(game) }));
export const chaptersOf = (video: string) => remembered(`chapters:${video}`, () => core<GuideChapter[]>("guide_chapters", { video }));
export const communityGuides = (appid: number) => remembered(`steam:${appid}`, () => core<CommunityGuide[]>("guide_list", { appid }));
export const readGuide = (id: string) => remembered(`guide:${id}`, () => core<GuideText>("guide_read", { id }));

/** Per game: the video picked and the chapter reached. */
type Progress = { video?: string; chapter?: number; at?: number };
const progressKey = (game: Game) => "core.guides.progress:" + game.id;
export function guideProgress(game: Game): Progress {
  try { return JSON.parse(localStorage.getItem(progressKey(game)) ?? "{}") as Progress; } catch { return {}; }
}
export function saveGuideProgress(game: Game, progress: Progress) {
  store(progressKey(game), JSON.stringify({ ...guideProgress(game), ...progress, at: Date.now() }));
}

const words = (text: string) => new Set(text.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, " ").split(/\s+/).filter((word) => word.length > 2));

/** "Where am I?": the chapter that shares the most words with the newest unlock, or, failing that, the one
 *  as far through the walkthrough as the hours played are through HowLongToBeat's main story. */
export function whereAmI(chapters: GuideChapter[], lastUnlock: string | null | undefined, hoursPlayed: number, mainHours: number | null | undefined):
  { index: number; reason: "unlock" | "hours" } | null {
  if (!chapters.length) return null;
  if (lastUnlock) {
    const wanted = words(lastUnlock);
    let best = -1, score = 0;
    chapters.forEach((chapter, index) => {
      const shared = [...words(chapter.title)].filter((word) => wanted.has(word)).length;
      if (shared > score) { score = shared; best = index; }
    });
    if (best >= 0) return { index: best, reason: "unlock" };
  }
  if (mainHours && mainHours > 0 && hoursPlayed > 0) {
    const share = Math.min(.999, hoursPlayed / mainHours);
    return { index: Math.floor(share * chapters.length), reason: "hours" };
  }
  return null;
}

export const clock = (seconds = 0) => {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = total % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
};
