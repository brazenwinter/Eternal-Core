// Core 2.3.0 (controls map; causes-shell §12): Settings' categories are its one row of tabs, so they move on L1/R1 (Aster's
// L2/R2 stay in Aster mode; in Core L2/R2 are the ends of the list), and the right stick scrolls the rows panel while the
// focus stays where it is, also with the focus on the categories. Two hooks for src/views/Settings.tsx's SettingsInput.
// Core 2.4.0 (2.3.0 tour: "super slow"): the stick goes through the shared scroll helper (./useStickScroll.ts), which scrolls
// instantly instead of starting a smooth scroll every frame.
import { Layer, type Action } from "../../input";
import { coreMarksOn } from "../shell/marks";
import { useStickScroll } from "./useStickScroll";

/** The step a button makes through Settings' categories, or undefined when it doesn't. */
export function coreSettingsCategoryStep(action: Action): -1 | 1 | undefined {
  const [back, on] = coreMarksOn() ? ["lb", "rb"] : ["lt", "rt"];
  return action === back ? -1 : action === on ? 1 : undefined;
}

const settingsPanel = () => document.querySelector<HTMLElement>(".setup-scroll-viewport.aster-settings-list");

/** The right stick scrolls Settings' rows panel. */
export function useCoreSettingsScroll(active: boolean) {
  // App's shortcuts layer (19) sits over every tab; a page over Settings (20+) wins.
  useStickScroll(settingsPanel, Layer.shortcuts, active && coreMarksOn());
}
