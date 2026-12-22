// Core 2.2.0 (owner's sign-off, 21 Dec: "working subtitle and audio-track switching in picture in picture"): the
// subtitle and audio tracks of the video in picture in picture, as values the Player's buttons show ("English",
// "Off") and the track a press moves to. Pure (no imports), so node's test runner reads it (src/pipTracks.test.mjs);
// PipWindow.tsx feeds it mpv's track-list or a web video's own tracks.

export type PipTrack = {
  id: number | string;
  type: "audio" | "sub" | "video" | string;
  lang?: string;
  title?: string;
  selected?: boolean;
  forced?: boolean;
};

/** What the Player's buttons show: undefined greys a button out (nothing to switch), null is "Off". */
export type PipTrackState = { subtitles?: string | null; audio?: string };

const unknown = (lang?: string) => !lang || /^(und|zxx|mis|mul)$/i.test(lang.trim());

/** "English", "English · Commentary", "Japanese · Forced", or "Audio 2" when the track says nothing of itself. */
export function trackName(track: PipTrack, all: PipTrack[], nameOf: (lang: string) => string): string {
  const same = all.filter((other) => other.type === track.type);
  const index = same.indexOf(track);
  const language = unknown(track.lang) ? "" : nameOf(track.lang!.trim());
  const title = track.title?.trim() ?? "";
  const parts = [language || title || `${track.type === "sub" ? "Subtitles" : "Audio"} ${index + 1}`];
  // A second track in the same language needs its own title to tell them apart.
  const twin = !!language && same.some((other) => other !== track && !unknown(other.lang) && nameOf(other.lang!.trim()) === language);
  if (language && title && title.toLowerCase() !== language.toLowerCase() && (twin || !/^forced$/i.test(title))) parts.push(title);
  if (track.forced && !parts.some((part) => /forced/i.test(part))) parts.push("Forced");
  return parts.join(" · ");
}

/** The buttons' values for this track list. */
export function trackState(tracks: PipTrack[], nameOf: (lang: string) => string): PipTrackState {
  const subs = tracks.filter((track) => track.type === "sub");
  const audio = tracks.filter((track) => track.type === "audio");
  const sub = subs.find((track) => track.selected);
  const sound = audio.find((track) => track.selected) ?? (audio.length === 1 ? audio[0] : undefined);
  return {
    subtitles: subs.length ? (sub ? trackName(sub, tracks, nameOf) : null) : undefined,
    audio: audio.length ? (sound ? trackName(sound, tracks, nameOf) : trackName(audio[0], tracks, nameOf)) : undefined,
  };
}

/** The subtitle a press moves to: Off, then each track in order, then Off again. "no" is Off; undefined: none to pick. */
export function nextSubtitle(tracks: PipTrack[]): number | string | "no" | undefined {
  const subs = tracks.filter((track) => track.type === "sub");
  if (!subs.length) return undefined;
  const at = subs.findIndex((track) => track.selected);
  if (at < 0) return subs[0].id;
  return at + 1 < subs.length ? subs[at + 1].id : "no";
}

/** The audio track a press moves to (round the list); undefined when there's only one. */
export function nextAudio(tracks: PipTrack[]): number | string | undefined {
  const audio = tracks.filter((track) => track.type === "audio");
  if (audio.length < 2) return undefined;
  const at = audio.findIndex((track) => track.selected);
  return audio[(at + 1) % audio.length].id;
}

/** The track to choose for a wish carried over from Streaming's player ("the English one"): the same language and
 *  title, else the same language, else none. */
export function matchTrack(tracks: PipTrack[], type: "audio" | "sub", wish: { lang?: string; title?: string } | undefined,
  same: (a: string, b: string) => boolean = (a, b) => a.toLowerCase() === b.toLowerCase()): PipTrack | undefined {
  if (!wish || unknown(wish.lang) && !wish.title) return undefined;
  const list = tracks.filter((track) => track.type === type);
  const byLang = unknown(wish.lang) ? list : list.filter((track) => !unknown(track.lang) && same(track.lang!.trim(), wish.lang!.trim()));
  const byTitle = wish.title ? byLang.find((track) => track.title?.trim().toLowerCase() === wish.title!.trim().toLowerCase()) : undefined;
  return byTitle ?? (unknown(wish.lang) ? undefined : byLang[0]);
}
