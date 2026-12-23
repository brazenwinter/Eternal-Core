// Core 2.4.0 (his 2.3.0 tour: "named Recently played for games not in Quick Resume, switching back and forth"; board
// T23QuickResume): the game slot's title follows the page on show. A suspended game is under "Quick Resume", any other
// game you played lately under "Recently played", and the game you're in under "Now Playing". The title cross-fades as
// the right stick turns the pages; it never fades in when the Control Center opens (no flash on mount).
// The card's faces (slot.tsx) say which page shows; the Control Center's card header (one hook in QuickMenu.tsx) and the
// extended view (slotPanels.tsx) read it. Aster mode keeps Aster's own title.
import { useLayoutEffect, useRef } from "react";
import { create } from "zustand";
import { t } from "../../i18n";
import { useCoreMarks } from "../shell/marks";
import { SLOT_TITLES, slotTitleKind, type SlotTitleKind } from "./cc24";

export { SLOT_TITLES, slotTitleKind, type SlotTitleKind };

const useSlotTitleStore = create<{ kind: SlotTitleKind | null }>(() => ({ kind: null }));

/** A face of the card says which kind of page it shows; null while no face is mounted. */
export function usePublishSlotTitle(kind: SlotTitleKind) {
  // Before paint, so the header never shows the wrong name for a frame.
  useLayoutEffect(() => { useSlotTitleStore.setState({ kind }); }, [kind]);
  useLayoutEffect(() => () => useSlotTitleStore.setState({ kind: null }), []);
}

/** The card header's title: the page's name, cross-fading when it changes; `fallback` before a face says (and in Aster mode). */
export function SlotTitle({ fallback }: { fallback: string }) {
  const core = useCoreMarks();
  const kind = useSlotTitleStore((state) => state.kind);
  // The first name shown never fades in; only a change of page does.
  const seen = useRef(kind);
  const turned = useRef(false);
  if (kind !== seen.current) { if (seen.current && kind) turned.current = true; seen.current = kind; }
  if (!core || !kind) return <>{fallback}</>;
  return <span key={kind} className={`core-slot-title${turned.current ? " is-fading" : ""}`}>{t(SLOT_TITLES[kind])}</span>;
}

// Core 2.5.0 (his 2.4.0 tour: "no way to tell if it's focused"): Quick Resume keeps its own "entered" state (A on the card,
// slot.tsx), so the Control Center never marked the card entered and nothing changed on screen. The face says so here and
// the card takes `is-entered` (one hook in QuickMenu.tsx), so A visibly lifts it like the other widgets.
const useSlotEnteredStore = create<{ entered: boolean }>(() => ({ entered: false }));
export const setSlotEntered = (entered: boolean) => useSlotEnteredStore.setState({ entered });
export const useSlotEntered = () => useSlotEnteredStore((state) => state.entered);
