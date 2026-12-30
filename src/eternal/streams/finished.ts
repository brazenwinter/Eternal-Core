// Core 4.0.0 (drawing 71): what he finished in Stremio, newest first, so "More like <the last thing he finished>" has a
// start and finished titles never come back in the new rows (fitRules.ts). A film or a show's last episode watched past
// its credits (finishedAt) lands here from the player; a film his Stremio account counts as watched (timesWatched, no
// place left) counts too. Kept in this PC's storage per Stremio profile, like Stremio's own history. Names and ids only.
import { create } from "zustand";
import { addFinished, type FinishedTitle } from "./fitRules";

const key = (profile: string) => `core.cinema.finished.${profile}`;

function read(profile: string): FinishedTitle[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key(profile)) ?? "[]");
    return Array.isArray(value) ? value.filter((item): item is FinishedTitle => !!item && typeof item.id === "string"
      && typeof item.type === "string" && typeof item.name === "string" && Number.isFinite(item.at)) : [];
  } catch { return []; }
}

type State = { profile: string; list: FinishedTitle[] };
export const useFinished = create<State>(() => ({ profile: "", list: [] }));

/** Reads the profile's list once it's the one shown. */
export function loadFinished(profile: string) {
  if (useFinished.getState().profile === profile) return;
  useFinished.setState({ profile, list: read(profile) });
}

/** A title he just finished: newest first, written straight away (a short list). */
export function noteFinished(profile: string, item: FinishedTitle) {
  loadFinished(profile);
  const list = addFinished(useFinished.getState().list, item);
  useFinished.setState({ list });
  try { localStorage.setItem(key(profile), JSON.stringify(list)); } catch { /* storage may be full or off */ }
}
