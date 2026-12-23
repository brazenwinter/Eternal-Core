// Core 2.4.0: a show's own choices, kept in Core's settings file (eternal.streamShows), never in the window's storage.
import { useStore } from "../../store";
import { eternalSettings, setEternal } from "../settings";
import { keepShows, showAutoplay, type ShowPrefs } from "./showRules";

export type { ShowPrefs };

export const showPrefs = (id: string | undefined): ShowPrefs | undefined => id ? eternalSettings().streamShows[id] : undefined;
export function useShowPrefs(id: string | undefined): ShowPrefs | undefined {
  return useStore((state) => id ? (state.settings?.aster?.eternal as { streamShows?: Record<string, ShowPrefs> } | undefined)?.streamShows?.[id] : undefined);
}
export function setShowPrefs(id: string, change: ShowPrefs) {
  return setEternal({ streamShows: keepShows(eternalSettings().streamShows, id, change) });
}
/** Whether the next episode of this show plays by itself (its own choice, or Settings › Stremio's). */
export const autoplayFor = (id: string | undefined) => showAutoplay(showPrefs(id), eternalSettings().autoPlayNext);
