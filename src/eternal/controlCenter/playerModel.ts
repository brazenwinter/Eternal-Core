// The Player's data (Core 2.1.0). build/2.1-music adds the Player's whole contract to src/eternal/music/source.ts
// (usePlayerNow, playerControl, usePlayerUpNext, playUpNext, openFullPlayer, useSongExtras). Where that file has them,
// the card and its extended view use them (seek, YouTube Music's Up next, Save); otherwise they read the Control
// Center's own player (useCorePlayer in ControlCenterMusic.tsx). Which one is decided once, when the module loads, so
// the hooks below are always called in the same order.
import { useCorePlayer } from "../../components/ControlCenterMusic";
import { toSrc } from "../../api";
import { followsEpisode } from "../music/ytmEpisode";
import { dpadMode } from "./playerDpad";

type Source = "local" | "youtubeMusic" | "podcast" | string;
type Now = {
  source: Source; title: string; artist?: string | null; album?: string | null; art?: string | null; playing: boolean;
  elapsed: number; duration: number; shuffle: boolean; repeat: "off" | "all" | "one"; volume: number; videoId: string | null;
  podcast: boolean; canShuffle: boolean; canRepeat: boolean;
};
type UpNext = { id: string; uri: string; title: string; artist?: string | null; art?: string | null; source: "local" | "youtubeMusic" };
type Extras = { state: string; saved: boolean | null; canSave: boolean; toggleSave: () => Promise<void> };
type MusicApi = {
  usePlayerNow?: (active?: boolean) => Now | null;
  playerControl?: (now: Now | null, action: "toggle" | "next" | "previous" | "shuffle" | "repeat" | "seek" | "volume", value?: number) => Promise<void>;
  usePlayerUpNext?: (active?: boolean) => UpNext[];
  playUpNext?: (item: UpNext) => Promise<void>;
  openFullPlayer?: (now: Now | null) => void;
  useSongExtras?: (videoId: string | null | undefined, active?: boolean) => Extras;
};
const music = (import.meta.glob("../music/source.ts", { eager: true })["../music/source.ts"] ?? {}) as MusicApi;
const RICH = typeof music.usePlayerNow === "function" && typeof music.playerControl === "function" && typeof music.usePlayerUpNext === "function";

export type PlayerModel = {
  source: Source;
  title?: string; artist?: string | null; album?: string | null; cover?: string;
  playing: boolean; elapsed?: number; duration?: number;
  volume: number | null; shuffle: boolean; repeat: string;
  canSkip: boolean; canShuffle: boolean; canRepeat: boolean; signedOut: boolean;
  /** Sources the widget can switch between (only without build/2.1-music's contract). */
  sources: { id: string; label: string }[];
  choose?: (id: string) => void;
  toggle: () => void; next: () => void; previous: () => void; toggleShuffle: () => void; nextRepeat: () => void;
  setVolume: (level: number) => void;
  /** Seconds, where the source can seek. */
  seek?: (seconds: number) => void;
  /** 3.3.0 (M2): what left and right do on the compact card: songs skip, long items (episodes, over 20 min) seek 10 s. */
  dpad: "skip" | "seek";
  queue: { id: string; title: string; subtitle?: string; cover?: string }[];
  playQueued: (id: string) => void;
  /** Save to the library (YouTube Music), where known. */
  saved?: { on: boolean; toggle: () => void };
  /** The full-screen player for what plays. */
  openFull?: () => void;
};

const art = (value?: string | null) => !value ? undefined : /^(https?:|data:|blob:|asset:|http:)/.test(value) ? value : toSrc(value);

function useRichModel(active: boolean): PlayerModel {
  const now = music.usePlayerNow!(active);
  const upNext = music.usePlayerUpNext!(active);
  const extras = music.useSongExtras?.(now?.videoId, active && !!now?.videoId);
  const control = (action: Parameters<NonNullable<MusicApi["playerControl"]>>[1], value?: number) => void music.playerControl!(now, action, value);
  return {
    source: now?.source ?? "local", title: now?.title, artist: now?.artist, album: now?.album, cover: art(now?.art),
    playing: !!now?.playing, elapsed: now?.elapsed, duration: now?.duration, volume: now ? now.volume : null,
    shuffle: !!now?.shuffle, repeat: now?.repeat ?? "off", canSkip: !!now, canShuffle: !!now?.canShuffle, canRepeat: !!now?.canRepeat, signedOut: false,
    sources: [], toggle: () => control("toggle"), next: () => control("next"), previous: () => control("previous"),
    toggleShuffle: () => control("shuffle"), nextRepeat: () => control("repeat"),
    setVolume: (level) => control("volume", Math.max(0, Math.min(100, Math.round(level)))),
    // 3.3.0 (M2): a feed's podcast seeks too (its player jumps by the difference), so its 10 s back and on are real seeks.
    seek: now ? (seconds) => control("seek", Math.max(0, Math.min(now.duration || seconds, seconds))) : undefined,
    dpad: now ? dpadMode({ episode: now.podcast || followsEpisode(now.videoId), duration: now.duration }) : "skip",
    queue: upNext.slice(0, 12).map((item) => ({ id: item.id, title: item.title, subtitle: item.artist ?? undefined, cover: art(item.art) })),
    playQueued: (id) => { const item = upNext.find((entry) => entry.id === id); if (item) void music.playUpNext?.(item); },
    saved: extras && extras.canSave && extras.saved != null ? { on: extras.saved, toggle: () => void extras.toggleSave() } : undefined,
    openFull: music.openFullPlayer && now ? () => music.openFullPlayer!(now) : undefined,
  };
}

function useBasicModel(active: boolean): PlayerModel {
  const player = useCorePlayer(active);
  return {
    source: player.source, title: player.title, artist: player.artist, album: player.album, cover: player.cover,
    playing: player.playing, elapsed: player.elapsed, duration: player.duration, volume: player.volume,
    shuffle: player.shuffle, repeat: player.repeat, canSkip: player.canSkip, canShuffle: player.canShuffle, canRepeat: player.canRepeat,
    signedOut: player.signedOut, sources: player.connected, choose: (id) => player.choose(id as Parameters<typeof player.choose>[0]),
    toggle: () => player.change({ action: "toggle" }), next: () => player.change({ action: "next" }), previous: () => player.change({ action: "previous" }),
    toggleShuffle: () => player.change({ shuffle: !player.shuffle }), nextRepeat: () => player.change({ repeat: player.nextRepeat(player.repeat) }),
    setVolume: (level) => player.change({ volume: Math.max(0, Math.min(100, level)) / 100 }),
    queue: player.queue, playQueued: player.playQueued, dpad: "skip",
  };
}

export const usePlayerModel: (active: boolean) => PlayerModel = RICH ? useRichModel : useBasicModel;
