// Core 3.1.0 (U3): the full-screen Lyrics view over the full player (a song's X sheet: Lyrics). Opened from anywhere in
// Music; the full player opens first.
import { create } from "zustand";
import { openMusicPlayer } from "./nav";

export const useLyricsView = create<{ open: boolean }>(() => ({ open: false }));

export function openLyricsView() {
  openMusicPlayer();
  useLyricsView.setState({ open: true });
}
export const closeLyricsView = () => useLyricsView.setState({ open: false });
