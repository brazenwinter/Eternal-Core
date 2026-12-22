// YouTube Music podcast episodes in Core (Core 2.3.0, 2.2.0 tour "Podcasts: Continue listening starts from the
// beginning; video podcasts open as video"): where an episode carries on, keeping Core's own place in it while it
// plays (saved like an RSS episode's, keyed "ytm:<id>"), and watching a video podcast in Core's YouTube page.
import { t } from "../../i18n";
import { toast, useStore } from "../../store";
import { youtubeMusicOpen, youtubeMusicPlayer, youtubeMusicQueue } from "../../youtubeMusic";
import { openFailed } from "./catalog";
import { resumeFrom } from "./resume";
import { markPlayed, saveProgress, useMusicMemory } from "./state";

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
  if (player.elapsed > 5) saveProgress(`ytm:${episode.id}`, { position: player.elapsed, duration: player.duration, at: Date.now(),
    show: episode.show, title: episode.title, audio: "", art: episode.art });
}
