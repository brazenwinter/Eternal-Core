// Core 4.0.0 (his 3.5.0 tour 13): music that stops for a film or a game comes back after it (musicHoldRules.ts has the
// rules). A film: cinemaState.ts's full-screen hold calls holdMusic("film") as it opens and releaseMusic("film") as it
// closes. A game: the launch's fade (motion/launchMusic.ts) pauses the song itself and tells this file (noteMusicHeld);
// the song comes back once that game has left the running list. Every stop and every return is logged with its reason.
import { api, isTauri } from "../../api";
import { pauseLocalMusicForPreview, toggleTrack, useMusic } from "../../music";
import { useStore } from "../../store";
import { youtubeMusicPlayer } from "../../youtubeMusic";
import { eternalSettings } from "../settings";
import { addHold, dropHold, resumeVerdict, stopLine, type Hold, type HoldSource, type HoldWhy } from "./musicHoldRules";
import { notePausedOnPurpose, useYtmPlayer } from "./playerEngine";
import { togglePodcast, usePodcastPlayer } from "./podcastPlayer";

const log = (line: string) => { if (isTauri) void api.log("info", line); else console.info(line); };

let holds: Hold[] = [];
let first: Hold | undefined;
let resumeLocal: ((fadeMs?: number) => Promise<void>) | undefined;
let gameWatch: (() => void) | null = null;

const switchOn = () => eternalSettings().musicResume !== false;

/** What plays now, and its song. A song still loading counts (it was asked to play; before 4.0.0 a film always paused it). */
function playingNow(): { source: HoldSource; song: string | null } | null {
  const ytm = useYtmPlayer.getState().now;
  if (ytm?.playing && !ytm.elsewhere) return { source: "youtubeMusic", song: ytm.videoId ?? null };
  const music = useMusic.getState();
  if (music.playing) return { source: "local", song: music.queue[music.index]?.path ?? null };
  const podcast = usePodcastPlayer.getState();
  if (podcast.playing) return { source: "podcast", song: podcast.episode?.id ?? null };
  return null;
}

function remember(hold: Hold) {
  const was = holds.length;
  holds = addHold(holds, hold);
  if (!was) first = holds[0];
  notePausedOnPurpose();
  log(stopLine(holds[holds.length - 1], switchOn()));
}

/** A film starts: whatever plays pauses (and its song is kept to come back). */
export function holdMusic(why: HoldWhy, id: string | null = null) {
  const now = playingNow();
  const hold: Hold = { why, id, source: now?.source ?? null, song: now?.song ?? null, at: Date.now() };
  if (now?.source === "youtubeMusic") void youtubeMusicPlayer({ action: "pause" }).catch(() => null);
  if (now?.source === "local") resumeLocal = pauseLocalMusicForPreview();
  if (now?.source === "podcast") togglePodcast();
  remember(hold);
}

/** A launch's fade paused the song itself for game `id` (motion/launchMusic.ts): it comes back when that game ends. */
export function noteMusicHeld(why: HoldWhy, id: string | null, source: HoldSource, resume?: (fadeMs?: number) => Promise<void>) {
  // A file paused by the launch's own fade comes back through that fade's resume (music.ts keeps its place and level).
  if (source === "local" && resume && !holds.length) resumeLocal = resume;
  const song = source === "youtubeMusic" ? useYtmPlayer.getState().now?.videoId ?? null
    : source === "local" ? (() => { const music = useMusic.getState(); return music.queue[music.index]?.path ?? null; })()
    : usePodcastPlayer.getState().episode?.id ?? null;
  remember({ why, id, source, song, at: Date.now() });
  if (why === "game" && id) watchGame(id);
}

/** The game left the running list (and isn't launching): its stop goes. */
function watchGame(id: string) {
  gameWatch?.();
  const gone = () => {
    const state = useStore.getState();
    return !state.running.some((entry) => entry.id === id) && state.launching?.id !== id;
  };
  let seen = !gone();
  gameWatch = useStore.subscribe(() => {
    if (!gone()) { seen = true; return; }
    if (!seen) return; // the game hasn't shown as running yet
    gameWatch?.();
    gameWatch = null;
    releaseMusic("game", id);
  });
}

/** A film closed or a game ended: once nothing else holds the music, his song carries on where it was. */
export function releaseMusic(why: HoldWhy, id?: string | null) {
  if (!holds.some((hold) => hold.why === why && (id === undefined || hold.id === id))) return;
  holds = dropHold(holds, why, id);
  const kept = first;
  const verdict = resumeVerdict(kept, holds, { switchOn: switchOn(), sameSongPaused: !!kept && samePaused(kept) });
  if (holds.length) { log(`[core:music] ${why === "film" ? "the film" : "the game"} ended; the music stays paused (${verdict.resume ? "" : verdict.why})`); return; }
  first = undefined;
  const local = resumeLocal;
  resumeLocal = undefined;
  if (!verdict.resume) { log(`[core:music] ${why === "film" ? "the film" : "the game"} ended; the music doesn't carry on (${verdict.why})`); return; }
  log(`[core:music] ${why === "film" ? "the film" : "the game"} ended; his song carries on where it was (${kept!.source}${kept!.song ? `, ${kept!.song}` : ""})`);
  if (kept!.source === "youtubeMusic") void youtubeMusicPlayer({ action: "play" }).catch(() => null);
  else if (kept!.source === "local") { if (local) void local(400).catch(() => {}); else if (!useMusic.getState().playing) toggleTrack(); }
  else if (kept!.source === "podcast" && !usePodcastPlayer.getState().playing) togglePodcast();
}

/** The song that stopped is still the one loaded, and still paused (nothing else started meanwhile). */
function samePaused(hold: Hold): boolean {
  if (playingNow()) return false;
  if (hold.source === "youtubeMusic") { const now = useYtmPlayer.getState().now; return !!now && (now.videoId ?? null) === hold.song && !now.playing; }
  if (hold.source === "local") { const music = useMusic.getState(); return (music.queue[music.index]?.path ?? null) === hold.song; }
  if (hold.source === "podcast") return (usePodcastPlayer.getState().episode?.id ?? null) === hold.song;
  return false;
}

/** Whether a film or a game holds the music now. */
export const musicHeld = () => holds.length > 0;
