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
};

export const useCoreShell = create<Shell>(() => ({ ready: false, available: false, navigationBusy: false, activities: 0 }));

/** R3: open the Activities drop-down, or close it when it's open. */
export const toggleActivities = () => useCoreShell.setState((state) => ({ activities: state.activities + 1 }));
