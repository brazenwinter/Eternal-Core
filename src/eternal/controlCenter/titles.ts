// Widget names Core changes (2.0.0, 1.4.0 tour): Aster's Music card holds video too (picture in picture), so in
// Core it's the Player. Aster mode keeps Aster's names. Wrapped round Aster's own name lists by one hook in
// ControlCenterWidgets.tsx and Settings.tsx; the names are read each time, so Aster mode switches them at once.
import { coreMarksOn } from "../shell/marks";

// Core 2.1.0: "Your game" is the game slot, Now Playing while a game runs and Quick Resume otherwise (slot.tsx).
// Core 3.3.0: the Discord card has pages for Steam and Xbox too, so it is Friends.
const RENAMED: Record<string, string> = { music: "Player", activity: "Now Playing", discord: "Friends" };

export function withCoreTitles<T extends Record<string, string>>(titles: T): T {
  for (const [id, name] of Object.entries(RENAMED)) {
    if (!(id in titles)) continue;
    const aster = titles[id];
    Object.defineProperty(titles, id, { enumerable: true, configurable: true, get: () => coreMarksOn() ? name : aster });
  }
  return titles;
}

/** Core 2.1.0: the game slot's title on its card (QuickMenu.tsx): Now Playing while a game runs, Quick Resume otherwise. */
export function coreActivityTitle(running: boolean, aster: string): string {
  if (!coreMarksOn()) return aster;
  return running ? "Now Playing" : "Quick Resume";
}
