// Core 3.3.0 (his 3.2.0 tour M3, "PIP podcast doesn't follow the playback bar"; his answer on the question, 25 Dec: keep the
// video in PIP, pause YouTube Music's page player, the top indicator follows PIP). While picture in picture plays an episode
// Core opened itself (Music › Podcasts, Watch in picture in picture), the player Core shows everywhere (the top indicator,
// the Music page's card, every screen that reads usePlayer) is that episode in picture in picture, and their buttons drive
// picture in picture. Stremio's videos in picture in picture carry no episode, so they never take the bar.
// Pure, no imports with values, so node tests load it as it is (pipFollow.test.mjs).

/** The episode picture in picture plays, as pipPlayer.ts publishes it (PipState.episode). */
export type PipEpisode = { id: string; title: string; show?: string | null; art?: string | null };

/** The parts of picture in picture's state this needs (media/pip.ts PipState). */
export type PipLook = { active: boolean; episode?: PipEpisode; position?: number; duration?: number; playing?: boolean; volume?: number };

/** What the bar shows while it follows picture in picture, or null when it doesn't. */
export type PipFollowed = { id: string; title: string; show: string | null; art: string | null; position: number; duration: number; playing: boolean };

export function pipFollowed(pip: PipLook | null | undefined): PipFollowed | null {
  const episode = pip?.active ? pip.episode : undefined;
  if (!episode?.id || !episode.title) return null;
  const duration = Number.isFinite(pip?.duration) ? Math.max(0, pip!.duration!) : 0;
  const position = Number.isFinite(pip?.position) ? Math.max(0, duration ? Math.min(duration, pip!.position!) : pip!.position!) : 0;
  return { id: episode.id, title: episode.title, show: episode.show ?? null, art: episode.art ?? null, position, duration, playing: pip?.playing !== false };
}

/** Picture in picture's place is saved this often while it plays an episode (and once more when it closes). */
export const PIP_SAVE_MS = 10_000;

/** Whether to save picture in picture's place now: every 10 s while it has moved past the first 5 s. */
export function pipSaveDue(followed: PipFollowed | null, lastSavedAt: number, now: number): boolean {
  return !!followed && followed.position > 5 && now - lastSavedAt >= PIP_SAVE_MS;
}

/** Whether the episode is as good as finished (the last 20 s of one longer than 30 s): it's marked played instead. */
export function pipEpisodeDone(followed: PipFollowed): boolean {
  return followed.duration > 30 && followed.position > followed.duration - 20;
}

/** What a button on the bar does to picture in picture. Previous goes back 10 s and Next on 30 s, as the bar's −10 and +30
 *  read for episodes (never past the end); play and pause only flip when they'd change something. */
export type PipPress = { cmd: "play-pause" } | { cmd: "seek-to"; level: number };
export function pipCommandFor(action: "play" | "pause" | "toggle" | "next" | "previous", followed: PipFollowed): PipPress | null {
  if (action === "next" || action === "previous") {
    const to = followed.position + (action === "next" ? 30 : -10);
    const end = followed.duration > 0 ? Math.max(0, followed.duration - 1) : Infinity;
    return { cmd: "seek-to", level: Math.round(Math.max(0, Math.min(end, to))) };
  }
  if (action === "toggle") return { cmd: "play-pause" };
  return (action === "play") !== followed.playing ? { cmd: "play-pause" } : null;
}
