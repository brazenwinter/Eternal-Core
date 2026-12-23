// Core 2.4.0: where the Music tab is beyond its four tabs: an album, artist or playlist page (several deep: an artist's
// album, then that album's artist…), and the full player on Start. B goes back one step. Other parts of Core open them
// with openMusicPage / openMusicPlayer (the Control Center's Player, Warp's music card).
import { create } from "zustand";
import { useStore } from "../../store";
import type { MusicItem } from "./item";

export type MusicPage = { kind: "collection"; item: MusicItem } | { kind: "player" };

export const useMusicNav = create<{ stack: MusicPage[] }>(() => ({ stack: [] }));

const show = () => useStore.setState({ view: "music", detailsId: null });

/** Opens an album, artist or playlist page over the Music tab. */
export function openMusicPage(item: MusicItem) {
  const stack = useMusicNav.getState().stack.filter((page) => page.kind !== "player");
  const top = stack[stack.length - 1];
  if (top?.kind === "collection" && top.item.key === item.key) return show();
  useMusicNav.setState({ stack: [...stack, { kind: "collection" as const, item }].slice(-8) });
  show();
}

/** Opens the full player (Start in Music; the Player's Full player elsewhere). */
export function openMusicPlayer() {
  const stack = useMusicNav.getState().stack;
  if (stack[stack.length - 1]?.kind !== "player") useMusicNav.setState({ stack: [...stack.filter((page) => page.kind !== "player"), { kind: "player" }] });
  show();
}

/** One step back; false when already on a tab. */
export function musicBack(): boolean {
  const stack = useMusicNav.getState().stack;
  if (!stack.length) return false;
  useMusicNav.setState({ stack: stack.slice(0, -1) });
  return true;
}

export function closeMusicPages() { if (useMusicNav.getState().stack.length) useMusicNav.setState({ stack: [] }); }
