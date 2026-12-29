// YouTube Music podcast episodes in Core (Core 2.3.0, 2.2.0 tour "Podcasts: Continue listening starts from the
// beginning; video podcasts open as video"): where an episode carries on, keeping Core's own place in it while it
// plays (saved like an RSS episode's, keyed "ytm:<id>"), and watching a video podcast in Core's YouTube page.
import { t } from "../../i18n";
import { toast, useStore } from "../../store";
import { youtubeMusicOpen, youtubeMusicPlayer, youtubeMusicQueue } from "../../youtubeMusic";
import { openFailed } from "./catalog";
import { core } from "../coreApi";
import { resumeFrom } from "./resume";
import { markPlayed, saveProgress, useMusicMemory } from "./state";
import { PIP_STATE_EVENT, type PipState } from "../media/pip";
import { pipEpisodeDone, pipFollowed, pipSaveDue } from "./pipFollow";
import { reportProblem } from "../notices/problem";

export type EpisodeLike = { id: string; title: string; show?: string | null; art?: string | null; start?: number; seconds?: number };

const videoOf = (uri?: string | null) => /[?&]v=([0-9A-Za-z_-]{11})/.exec(uri ?? "")?.[1] ?? null;

/** Plays a YouTube Music episode on its own, from where you stopped: Core's own place in it if it has one, else
 *  YouTube Music's. */
export function playYouTubeEpisode(episode: EpisodeLike, showTitle?: string | null) {
  const path = `/watch?v=${episode.id}`;
  const show = episode.show ?? showTitle ?? null;
  const start = resumeFrom(useMusicMemory.getState().progress[`ytm:${episode.id}`], episode.start, episode.seconds);
  void youtubeMusicOpen(path, [{ id: episode.id, title: episode.title, subtitle: show, art: episode.art ?? null, kind: "track", path }], false, start || undefined)
    .then(() => follow({ id: episode.id, title: episode.title, show: show ?? "", art: episode.art ?? null }), openFailed);
}

/** Watches a video podcast's episode in Core's YouTube page (YouTube carries on where your account stopped). */
export function watchYouTubeEpisode(episode: EpisodeLike) {
  void youtubeMusicPlayer().then((player) => player?.playing ? youtubeMusicPlayer({ action: "pause" }) : null).catch(() => undefined);
  useStore.setState({ youtubeSiteOpen: true, youtubeSiteBackground: false, youtubeSiteVideo: episode.id, overlay: null, gameMenu: null });
  toast(t("Opening the video of “{title}”", { title: episode.title }), "info");
}

/** 2.5.0 (2.4.0 tour, "watch should just open it in PIP"): a video podcast's episode straight into picture in picture,
 *  from where you stopped, with the music paused. Core's PiP player has no YouTube sign-in or YouTube reader of its own,
 *  so the video is looked up with no account (as the backup player does, Rust `ytm_watch_stream`). If that fails, the
 *  episode opens in Core's YouTube page as before, with one calm line.
 *  3.0.0 (L10, 2.5.0 tour: "PIP works, just very slow to open"): the corner window shows at once with the episode's art
 *  while the address is looked up (or taken from the look-up made ahead, see prefetchEpisodeVideo), then the video takes
 *  its place in the same window. Each step's time goes to the log under [core:music]. */
export async function watchEpisodeInPip(episode: EpisodeLike, showTitle?: string | null) {
  // 3.4.0 (code check N0477/N1236): a newer press, or the window being closed, ends this one's work after each wait.
  const mine = ++pipRequest;
  const show = episode.show ?? showTitle ?? null;
  const title = show ? `${show} · ${episode.title}` : episode.title;
  const pressed = performance.now();
  const since = () => Math.round(performance.now() - pressed);
  const kept = episodeVideos.get(episode.id);
  const ready = !!kept && kept.at > Date.now() - EPISODE_VIDEO_KEEP_MS && kept.found !== undefined;
  try {
    const { fillPip, openInPip } = await import("../media/pipPlayer");
    const guess = resumeFrom(useMusicMemory.getState().progress[`ytm:${episode.id}`], episode.start, episode.seconds);
    const lookup = episodeVideo(episode.id);
    // 3.3.0 (M3, his answer: keep the video in picture in picture): the bar and the top indicator follow it, its place is
    // saved every 10 s and when it closes, and closing doesn't jump YouTube Music's page back to its old place.
    const extra = { episode: { id: episode.id, title: episode.title, show, art: episode.art ?? null }, closed: episodeClosed(episode.id) };
    watchPipEpisode();
    const opened = await openInPip({ kind: "waiting", at: guess || 0, title, art: episode.art ?? null }, "Podcasts (video episode)", "YouTube Music", extra);
    if (mine !== pipRequest) return;
    if (opened) musicLog(`pip: window up ${since()} ms after the press, ${ready ? "the address already found ahead" : "looking up the address"}`);
    const found = await lookup;
    if (mine !== pipRequest) { musicLog("pip: a newer press (or a close) came while the address was looked up; nothing more to do"); return; }
    if (found) {
      const start = resumeFrom(useMusicMemory.getState().progress[`ytm:${episode.id}`], episode.start, episode.seconds ?? found.duration ?? undefined);
      const source = { kind: "mpv" as const, url: found.url, at: start || 0, title };
      if (opened) {
        const how = fillPip(source);
        if (how === "filled") { musicLog(`pip: the video took the window's place ${since()} ms after the press`); return; }
        if (how === "gone") { musicLog("pip: the window was closed before the video was found; nothing more to do"); return; }
      } else if (await openInPip(source, "Podcasts (video episode)", "YouTube Music", extra)) return;
    } else {
      // 3.4.0 (his 3.3.0 tour 6): YouTube refused Core's own look-up, so the video plays in Core's signed-in YouTube page,
      // inside the same small window (B, holding B and Home + Start work as for any video; full screen only on ask).
      // 3.3.0 opened Core's YouTube page full screen here, with no way out but closing it.
      const youtube = { kind: "youtube" as const, id: episode.id, at: guess || 0, title, art: episode.art ?? null };
      if (opened) {
        const how = fillPip(youtube);
        if (how === "filled") { musicLog(`pip: no address for Core's own player; Core's signed-in YouTube page plays it in the window (${since()} ms)`); return; }
        if (how === "gone") { musicLog("pip: the window was closed before the video was found; nothing more to do"); return; }
      } else if (await openInPip(youtube, "Podcasts (video episode, YouTube page)", "YouTube Music", extra)) return;
    }
  } catch (error) { console.warn("[core:music] watch in picture in picture", error); }
  if (mine !== pipRequest) return; // 3.4.0 (code check N1236, fixes slice): closed or pressed again meanwhile
  musicLog(`pip: the episode's video didn't open in the window after ${since()} ms; offered full screen`);
  // 3.4.0 (tour 6): full screen only when he asks for it.
  reportProblem({ area: "pip", what: t("That video wouldn't open in the corner just now."), why: t("Core's YouTube page can show it full screen."),
    action: { label: t("Full screen"), run: () => watchYouTubeEpisode(episode) } });
}

// ---- 3.3.0 (M3): an episode in picture in picture keeps its place ----

/** What closing picture in picture does with YouTube Music's page player: if the page holds this same episode (he started
 *  it as audio first, as on his tour), it's moved to where the video got to and left paused, instead of playing on from its
 *  old place; anything else that was playing carries on as before. */
let pipRequest = 0;
function episodeClosed(id: string) {
  return (report: { position: number }, resume: () => void) => {
    // N1238 (fixes slice) needed no flag after the join: the steady slice's tour 6 keeps the window for Core's YouTube page
    // instead of closing it for a full-screen fallback, so every close here is his.
    pipRequest++; // N1236: closed by him: a look-up still running for it does nothing when it ends
    void youtubeMusicQueue().then((queue) => {
      const same = videoOf(queue?.current?.uri) === id;
      if (!same) { resume(); return; }
      musicLog(`pip episode: closed at ${Math.round(report.position)} s; YouTube Music's page holds it too, moved there and left paused`);
      return youtubeMusicPlayer({ position: Math.max(0, report.position) });
    }).catch(() => resume());
  };
}

let pipWatching = false;
/** Saves picture in picture's place in the episode every 10 s while it plays, and once more as it closes. */
function watchPipEpisode() {
  if (pipWatching || typeof window === "undefined") return;
  pipWatching = true;
  let last: ReturnType<typeof pipFollowed> = null;
  let savedAt = 0;
  let told = "";
  const save = (episode: NonNullable<typeof last>, why: string) => {
    if (pipEpisodeDone(episode)) { markPlayed(`ytm:${episode.id}`, true); musicLog(`pip episode: finished (${why})`); return; }
    if (episode.position <= 5) return;
    saveProgress(`ytm:${episode.id}`, { position: episode.position, duration: episode.duration, at: Date.now(), show: episode.show ?? "",
      title: episode.title, audio: "", art: episode.art });
    if (why !== "every 10 s") musicLog(`pip episode: saved at ${Math.round(episode.position)} s (${why})`);
  };
  window.addEventListener(PIP_STATE_EVENT, (event) => {
    const state = (event as CustomEvent<PipState>).detail;
    const now = pipFollowed(state);
    if (now) {
      if (told !== now.id) { told = now.id; musicLog(`pip episode: bar follows picture in picture (${now.id})`); }
      if (pipSaveDue(now, savedAt, Date.now())) { savedAt = Date.now(); save(now, "every 10 s"); }
      last = now;
      return;
    }
    if (last && state && !state.active) save(last, "on close");
    last = null;
    told = "";
  });
}

// ---- 3.0.0 (L10): video addresses looked up ahead and kept a few minutes ----
type EpisodeVideo = { url: string; duration?: number | null };
const EPISODE_VIDEO_KEEP_MS = 5 * 60_000;
const episodeVideos = new Map<string, { at: number; ask: Promise<EpisodeVideo | null>; found?: EpisodeVideo | null }>();
const musicLog = (line: string) => { void import("../../api").then(({ api }) => api.log("info", `[core:music] ${line}`)).catch(() => {}); };

/** The episode's video address: the one found in the last five minutes, the look-up already running, or a new one. */
export function episodeVideo(id: string): Promise<EpisodeVideo | null> {
  const kept = episodeVideos.get(id);
  if (kept && kept.at > Date.now() - EPISODE_VIDEO_KEEP_MS && kept.found !== null) return kept.ask;
  const started = performance.now();
  const entry: { at: number; ask: Promise<EpisodeVideo | null>; found?: EpisodeVideo | null } = { at: Date.now(), ask: Promise.resolve(null) };
  entry.ask = core<EpisodeVideo>("ytm_watch_stream", { id }).then((found) => {
    entry.found = found?.url ? found : null;
    musicLog(`pip: a video address for an episode ${entry.found ? "found" : "not found"} in ${Math.round(performance.now() - started)} ms`);
    return entry.found;
  }, (error) => {
    entry.found = null;
    musicLog(`pip: the episode's video address wasn't found (${String(error).slice(0, 120)})`);
    return null;
  });
  episodeVideos.set(id, entry);
  for (const [key, value] of episodeVideos) if (value.at < Date.now() - EPISODE_VIDEO_KEEP_MS) episodeVideos.delete(key);
  return entry.ask;
}

/** Looks the address up ahead (a video episode that has had focus a moment, or the one after the episode just opened),
 *  so Watch in picture in picture has it at once. A failed look-up isn't kept, so the press asks again. */
export function prefetchEpisodeVideo(id: string) {
  if (!id) return;
  void episodeVideo(id);
}

// ---- Core's own place in the episode playing ----
let following: { id: string; title: string; show: string; art: string | null } | null = null;
let timer: ReturnType<typeof setInterval> | undefined;
let misses = 0;

function follow(episode: NonNullable<typeof following>) {
  following = episode;
  misses = 0;
  timer ??= setInterval(() => void check(), 10_000);
}
function stop() {
  following = null;
  if (timer) clearInterval(timer);
  timer = undefined;
}
async function check() {
  const episode = following;
  if (!episode) { stop(); return; }
  const [player, queue] = await Promise.all([youtubeMusicPlayer().catch(() => null), youtubeMusicQueue().catch(() => null)]);
  if (!player || videoOf(queue?.current?.uri) !== episode.id) { if (++misses > 3) stop(); return; }
  misses = 0;
  if (player.duration > 30 && player.elapsed > player.duration - 20) { markPlayed(`ytm:${episode.id}`, true); stop(); return; }
  // 3.4.0 (code check N1237): paused audio (picture in picture may be playing the same episode) doesn't overwrite the place.
  if (!player.playing) return;
  if (player.elapsed > 5) saveProgress(`ytm:${episode.id}`, { position: player.elapsed, duration: player.duration, at: Date.now(),
    show: episode.show, title: episode.title, audio: "", art: episode.art });
}

/** 3.3.0 (M2, the Player widget's left and right): whether `videoId` is the YouTube Music episode Core opened and
 *  follows now (an episode keeps 10 s back and on, where a song skips). */
export function followsEpisode(videoId: string | null | undefined): boolean {
  return !!videoId && following?.id === videoId;
}
