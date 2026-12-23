// Core (1.4.0, Vonn's 1.3.0 tour): Core plays its music itself (files on this PC and YouTube Music inside
// Core), so in Windows' mixer it hides in the Core row. This is the player's own volume, for the Music row
// at the top of the Sound mixer and for L2/R2 on the Music card.
// Core 2.4.0: it follows the one player (music/playerEngine.ts): what plays decides whose volume it is, read from the
// player's events (no 2-second poll).
// Core 2.4.0 (the page player): YouTube Music plays in its own player inside Core's page, so this row is that player's
// own volume and is named for it ("YouTube Music"); files and podcasts keep "Music".
import { useEffect, useRef, useState } from "react";
import { usePlayerState, playerActions } from "./playerEngine";

const SOURCE_KEY = "aster.controlCenter.musicSource";
export type MusicVolumeSource = "local" | "youtubeMusic";

export function musicCardSource(): MusicVolumeSource {
  try { return localStorage.getItem(SOURCE_KEY) === "youtubeMusic" ? "youtubeMusic" : "local"; }
  catch { return "local"; }
}

/** The player's volume (0–100) and a setter; null while nothing plays. */
export function useMusicPlayerVolume(on: boolean) {
  const view = usePlayerState(on);
  const source: MusicVolumeSource = view.current?.source === "file" ? "local" : view.current ? "youtubeMusic" : musicCardSource();
  const [shown, setShown] = useState<number | null>(null);
  const pending = useRef<number | undefined>(undefined);
  useEffect(() => () => { if (pending.current) window.clearTimeout(pending.current); }, []);
  const level = shown ?? (view.current ? view.volume : null);
  const set = (value: number) => {
    const next = Math.max(0, Math.min(100, Math.round(value)));
    setShown(next);
    if (pending.current) window.clearTimeout(pending.current);
    // The player hears one change per pause, not one per step.
    pending.current = window.setTimeout(() => { pending.current = undefined; playerActions.setVolume(next); setShown(null); }, 120);
  };
  const label = view.current?.source === "ytm" ? "YouTube Music" : "Music";
  return { source, level, set, label };
}
