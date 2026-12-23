// The Store tab's icon (Core 1.4.0, Vonn's pick on the Buy board, T13Buy): a shopping bag, drawn in Aster's icon style
// (stroked 24px paths), so Orbit measures it like the others.
// Core 2.5.0: the one Store (Steam, Xbox, Epic and GOG) is Core's own tab now, so the bag is plain (no Steam mark inside),
// as on board T24Store; Aster's Steam Store tab, back in Aster mode only, keeps Aster's own Steam icon.
import { BUILTIN_TABS } from "../../aster";

/** The icon kind HomeMediaIcon draws as the bag (one line there, marked `Core:`). */
export const STORE_ICON = "core-store";

export function StoreBagIcon() {
  return <svg className="aster-icon core-store-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 8h16l-1.2 11a1.5 1.5 0 0 1-1.5 1.3H6.7a1.5 1.5 0 0 1-1.5-1.3z" />
    <path d="M9 11V6.5a3 3 0 0 1 6 0V11" />
  </svg>;
}

/** Aster's Steam Store tab keeps Aster's Steam icon (1.4.0 drew the bag on it; the bag is the Store's now). */
export function watchStoreIcon() {
  const steam = BUILTIN_TABS.find((tab) => tab.id === "steam");
  if (steam) steam.icon = "steam";
}
