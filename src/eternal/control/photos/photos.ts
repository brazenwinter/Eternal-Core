// Core 3.0.0 (Mark III plan, "Pictures of the ones you own"): his controller pictures, kept on this PC from the one packed
// file he picks in Settings › Controllers (src-tauri/src/eternal/pad_pictures.rs). Read once when something shows a
// controller, and again after he picks a file. Nothing here ever ships a picture: without the pack, Core draws its plain
// drawings. "Use my pictures" (on by default once a pack is kept) lets him go back to the drawings without losing the pack.
import { useEffect } from "react";
import { create } from "zustand";
import { api, isTauri, toSrc } from "../../../api";
import { core } from "../../coreApi";
import { eternalSettings, useEternal } from "../../settings";
import type { Picture, View } from "./photoModel";
import { setFor } from "./photoModel";

type State = { installed: boolean; made: string | null; pictures: Picture[]; problem: string | null };
type Store = State & { loaded: boolean };

export const usePictureStore = create<Store>(() => ({ loaded: false, installed: false, made: null, pictures: [], problem: null }));
let loading: Promise<void> | null = null;

/** Reads what's kept (once; again with `force`). */
export function loadPictures(force = false): Promise<void> {
  if (!isTauri) return Promise.resolve();
  if (loading && !force) return loading;
  loading = core<State>("pad_pictures_state").then((state) => {
    usePictureStore.setState({ ...state, pictures: state.pictures.map((picture) => ({ ...picture, path: toSrc(picture.path) })), loaded: true });
    if (state.problem) void api.log("warn", `[core:pads] controller pictures: ${state.problem}`);
  }).catch((error) => {
    usePictureStore.setState({ loaded: true });
    void api.log("warn", `[core:pads] controller pictures couldn't be read: ${error instanceof Error ? error.message : String(error)}`);
  });
  return loading;
}

/** Settings › Controllers › Controller pictures: Windows' file picker, then the pack is checked and kept. Null when he
 *  closed the picker; throws with what was wrong with the file. */
export async function pickPictures(): Promise<number | null> {
  const state = await core<State | null>("pad_pictures_pick");
  if (!state) return null;
  usePictureStore.setState({ ...state, pictures: state.pictures.map((picture) => ({ ...picture, path: toSrc(picture.path) })), loaded: true });
  void api.log("info", `[core:pads] controller pictures picked: ${state.pictures.length} pictures`);
  return state.pictures.length;
}

/** The pictures this pad gets, by view (only those the pack has), or null for the drawing. */
export function picturesFor(kind: string | null | undefined, variant?: string | null): Partial<Record<View, Picture>> | null {
  const { pictures } = usePictureStore.getState();
  if (!pictures.length || eternalSettings().padPictures === false) return null;
  const set = setFor(kind, variant);
  if (!set) return null;
  const out: Partial<Record<View, Picture>> = {};
  for (const [view, name] of Object.entries(set) as [View, string][]) {
    const picture = pictures.find((entry) => entry.name === name);
    if (picture) out[view] = picture;
  }
  return out.front ? out : null;
}

/** The same, kept fresh for a screen (and reads the pack the first time anything asks). */
export function usePicturesFor(kind: string | null | undefined, variant?: string | null): Partial<Record<View, Picture>> | null {
  const pictures = usePictureStore((state) => state.pictures);
  const loaded = usePictureStore((state) => state.loaded);
  const on = useEternal("padPictures");
  useEffect(() => { if (!loaded) void loadPictures(); }, [loaded]);
  void pictures; void on;
  return picturesFor(kind, variant);
}
