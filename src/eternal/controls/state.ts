// What the shell's own buttons need to know about the screen (Core 2.0.0, T15Controls): whether Core can take them now
// (outside a game, past setup, no text being typed), whether Orbit is open, and requests for Activities that arrive
// from anywhere (R3, the logo, a notice). App.tsx feeds it through <CoreControls />.
import { create } from "zustand";

type Shell = {
  /** Set once App has reported; until then CoreActivities keeps its own idea of when it can open. */
  ready: boolean;
  /** Core can take the shell's buttons now: everywhere outside a game, setup, the welcome and text entry. */
  available: boolean;
  /** Orbit is open or closing. */
  navigationBusy: boolean;
  /** R3 presses for the Activities drop-down (each one toggles it). */
  activities: number;
  /** Core 3.1.0: the drop-down is open now (CoreActivities reports it), so the log can tell an R3 that closes it. */
  dropOpen?: boolean;
  /** Core 3.2.0 (tour P5): what the last R3 meant, decided by the shell from what is on screen, so a press never counts
   *  as a second open (3.1.0, from Search: the drop thought it was open while nothing showed). Taken once. */
  activitiesIntent?: "open" | "close";
  /** 2.3.0: the search group to open on (the screen's own results first); taken once by Core's search when it opens. */
  searchFirst?: SearchFirst;
};

export const useCoreShell = create<Shell>(() => ({ ready: false, available: false, navigationBusy: false, activities: 0 }));

/** Core's search groups (src/eternal/search/sources.ts GROUPS) that a screen's own results fall in. */
export type SearchFirst = "all" | "games" | "apps" | "store" | "music" | "watch" | "settings";
const FIRST: Record<string, SearchFirst> = {
  settings: "settings", apps: "apps", music: "music", spotify: "music", youtubeMusic: "music",
  streaming: "watch", livetv: "watch", cinema: "watch",
  store: "store", steam: "store", gamepass: "store", xboxstore: "store",
  library: "games", emulation: "games",
};
/** The group Y's search opens on, from the screen it was pressed on. */
export const searchFirstFor = (view: string): SearchFirst => FIRST[view] ?? "all";
/** Core's search, opening: the group asked for (then forgotten), or All. */
export function takeSearchFirst(): SearchFirst {
  const first = useCoreShell.getState().searchFirst ?? "all";
  if (first !== "all") useCoreShell.setState({ searchFirst: undefined });
  return first;
}

/** R3: open the Activities drop-down, or close it when it's open. */
export const toggleActivities = () => useCoreShell.setState((state) => ({ activities: state.activities + 1 }));

/** Core 3.0.0 (review B3: Forge's "Search mods" couldn't be reached, Core's shell took Y first): a page with a search of its
 *  own claims Y while it's open, on every one of its tabs (call the answer to let go). Pages that bind Y themselves already
 *  win: Core's Y now sits under every page (CoreControls.tsx). */
const searchClaims: (() => void)[] = [];
export function claimSearch(open: () => void): () => void {
  searchClaims.push(open);
  return () => { const at = searchClaims.lastIndexOf(open); if (at >= 0) searchClaims.splice(at, 1); };
}
/** The newest page's own search, if one is open. */
export const claimedSearch = (): (() => void) | undefined => searchClaims.at(-1);
