// Core 2.3.0 (controls map; causes-shell §12): Settings' categories are its one row of tabs, so they move on L1/R1 (Aster's
// L2/R2 stay in Aster mode; in Core L2/R2 are the ends of the list), and the right stick scrolls the rows panel while the
// focus stays where it is, also with the focus on the categories. Two hooks for src/views/Settings.tsx's SettingsInput.
import { Layer, useRightStickScroll, type Action } from "../../input";
import { coreMarksOn } from "../shell/marks";

/** About 150 rem a second at full tilt (the stick's value is already eased). */
const SPEED_REM = 150;

/** The step a button makes through Settings' categories, or undefined when it doesn't. */
export function coreSettingsCategoryStep(action: Action): -1 | 1 | undefined {
  const [back, on] = coreMarksOn() ? ["lb", "rb"] : ["lt", "rt"];
  return action === back ? -1 : action === on ? 1 : undefined;
}

/** The right stick scrolls Settings' rows panel. */
export function useCoreSettingsScroll(active: boolean) {
  useRightStickScroll((value, seconds) => {
    const panel = document.querySelector<HTMLElement>(".setup-scroll-viewport.aster-settings-list");
    if (!panel) return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    panel.scrollTop += value * SPEED_REM * rem * seconds;
  }, Layer.shortcuts, active && coreMarksOn()); // App's shortcuts layer (19) sits over every tab; a page over Settings (20+) wins
}
