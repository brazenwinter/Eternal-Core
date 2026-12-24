// Core 3.1.0 (U3; his choice 23 Dec: LRCLIB only): a song's lyrics, timed where they can be. First LRCLIB's line-timed
// lyrics (src-tauri/src/eternal/lyrics.rs, kept on disk); where LRCLIB has no timed lines, YouTube Music's own plain
// lyrics (the page's Lyrics tab, as before); where YouTube Music has none either, LRCLIB's plain text. Plain lyrics keep
// the right stick's scroll. Asked once per song per run.
import { useEffect, useState } from "react";
import { isTauri } from "../../api";
import { core } from "../coreApi";
import type { TimedLine } from "./lyricsTiming";

export type SongLyrics = { state: "idle" | "loading" | "ready" | "none"; synced: boolean; lines: TimedLine[]; plain: string[]; source: string | null };
const NONE: SongLyrics = { state: "none", synced: false, lines: [], plain: [], source: null };
const IDLE: SongLyrics = { state: "idle", synced: false, lines: [], plain: [], source: null };

type Timed = { source: string | null; synced: boolean; lines: TimedLine[]; plain: string[]; instrumental?: boolean };
const asked = new Map<string, Promise<Timed | null>>();

function lrclib(song: { id: string | null; title: string; artist?: string | null; album?: string | null; duration?: number }): Promise<Timed | null> {
  const key = song.id ?? `${song.title}|${song.artist ?? ""}|${Math.round(song.duration ?? 0)}`;
  let answer = asked.get(key);
  if (!answer) {
    answer = core<Timed>("music_lyrics_timed", { id: song.id, title: song.title, artist: song.artist ?? null, album: song.album ?? null,
      duration: song.duration && song.duration > 0 ? song.duration : null }).catch(() => null);
    asked.set(key, answer);
    if (asked.size > 200) asked.delete(asked.keys().next().value as string);
  }
  return answer;
}

/** The song's lyrics. `ytmPlain`: YouTube Music's own lyrics for it, already asked by the caller (useLyrics). */
export function useSongLyrics(song: { id: string | null; title: string; artist?: string | null; album?: string | null; duration?: number } | null,
  ytmPlain: { state: string; lines: string[]; source: string | null }, active = true): SongLyrics {
  const [timed, setTimed] = useState<{ key: string; value: Timed | null } | null>(null);
  const key = song ? song.id ?? `${song.title}|${song.artist ?? ""}` : "";
  useEffect(() => {
    if (!active || !song || !isTauri || song.title.trim() === "") return;
    let live = true;
    void lrclib(song).then((value) => { if (live) setTimed({ key, value }); });
    return () => { live = false; };
  }, [key, active]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!song) return IDLE;
  const mine = timed?.key === key ? timed.value : undefined;
  if (mine?.synced && mine.lines.length) return { state: "ready", synced: true, lines: mine.lines, plain: [], source: "LRCLIB" };
  if (ytmPlain.state === "ready" && ytmPlain.lines.length) return { state: "ready", synced: false, lines: [], plain: ytmPlain.lines, source: ytmPlain.source };
  if (mine && mine.plain.length) return { state: "ready", synced: false, lines: [], plain: mine.plain, source: "LRCLIB" };
  if (mine === undefined || ytmPlain.state === "loading") return { ...IDLE, state: "loading" };
  return NONE;
}
