// Which player the Music widget, the bar and the full player follow (Core 2.0.0, review "Music"; moved here from
// source.ts in 2.4.0): whatever started last (YouTube Music, your files, or a podcast), or the source chosen on the
// widget since.
import { useEffect } from "react";
import { create } from "zustand";
import { useMusic } from "../../music";
import { noteMusicSource } from "../../musicLastSource";
import { onUserMusicStarted } from "../../userMusicPlayback";
import { usePodcastPlayer } from "./podcastPlayer";

export type ActiveMusicSource = "local" | "youtubeMusic" | "podcast";

const useActive = create<{ source?: ActiveMusicSource; checked: boolean }>(() => ({ checked: false }));
const follow = (source: ActiveMusicSource) => {
  if (useActive.getState().source !== source) useActive.setState({ source });
  // 3.3.0: kept across restarts and windows too (Aster 1.2), so the widget opens on what played last.
  if (source !== "podcast") noteMusicSource(source);
};

let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  onUserMusicStarted((source) => { if (source === "local" || source === "youtubeMusic") follow(source); });
  useMusic.subscribe((state, previous) => { if (state.playing && !previous.playing && state.index >= 0) follow("local"); });
  usePodcastPlayer.subscribe((state, previous) => { if (state.playing && !previous.playing) follow("podcast"); });
}

/** Which source the player shows: the one that started last (playing or paused), or the one chosen on the widget
 *  since. Undefined until anything has played this session. */
export function useActiveMusicSource(): ActiveMusicSource | undefined {
  const source = useActive((state) => state.source);
  useEffect(() => {
    listen();
    if (useActive.getState().checked) return;
    useActive.setState({ checked: true });
    if (usePodcastPlayer.getState().episode) { follow("podcast"); return; }
    if (useMusic.getState().index >= 0) follow("local");
  }, []);
  return source;
}

/** The same, outside React. */
export const activeChosen = () => { listen(); return useActive.getState().source; };

/** The widget's own pick (a source button), or the source a press just started: shown until something else starts. */
export function chooseWidgetSource(source: ActiveMusicSource) { useActive.setState({ source }); }
