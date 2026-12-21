// Widget names Core changes (2.0.0, 1.4.0 tour): Aster's Music card holds video too (picture in picture), so in
// Core it's the Player. Aster mode keeps Aster's names. Wrapped round Aster's own name lists by one hook in
// ControlCenterWidgets.tsx and Settings.tsx; the names are read each time, so Aster mode switches them at once.
import { coreMarksOn } from "../shell/marks";

const RENAMED: Record<string, string> = { music: "Player" };

export function withCoreTitles<T extends Record<string, string>>(titles: T): T {
  for (const [id, name] of Object.entries(RENAMED)) {
    if (!(id in titles)) continue;
    const aster = titles[id];
    Object.defineProperty(titles, id, { enumerable: true, configurable: true, get: () => coreMarksOn() ? name : aster });
  }
  return titles;
}
