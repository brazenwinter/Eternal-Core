// Core 2.1.0: where the picture-in-picture video sits while the Control Center is open. Over a game the Control
// Center is a separate popup window, so a query of Core's own page never found the card's slot and the card showed an
// empty black box (his photo IMG_9425).
// - The Player card and its extended view both have a slot; only the newest one mounted carries the attribute
//   data-core-pip-dock (usePipDockSlot), so the video grows into the extended view while it's open and goes back to
//   the card after.
// - pipPlayer.ts asks pipDockSlot() first (a slot registered with registerPipDock, in whichever window draws it), then
//   looks for [data-core-pip-dock] in the Control Center's own window, then on Core's page.
import { useEffect, useId } from "react";
import { create } from "zustand";

const slots: HTMLElement[] = [];

/** Registers a slot element while it's mounted; the newest wins. Returns the release. */
export function registerPipDock(slot: HTMLElement): () => void {
  slots.push(slot);
  return () => { const at = slots.lastIndexOf(slot); if (at >= 0) slots.splice(at, 1); };
}

/** The registered slot the video should sit on now (newest first), or null. */
export function pipDockSlot(): HTMLElement | null {
  for (let at = slots.length - 1; at >= 0; at--) {
    const slot = slots[at];
    if (slot.isConnected && !slot.ownerDocument.hidden && slot.getClientRects().length) return slot;
  }
  return null;
}

const useSlots = create<{ order: string[] }>(() => ({ order: [] }));

/** True while this slot is the one the video should sit on (it then carries data-core-pip-dock). */
export function usePipDockSlot(on: boolean): boolean {
  const id = useId();
  useEffect(() => {
    if (!on) return;
    useSlots.setState((state) => ({ order: [...state.order.filter((entry) => entry !== id), id] }));
    return () => useSlots.setState((state) => ({ order: state.order.filter((entry) => entry !== id) }));
  }, [id, on]);
  return useSlots((state) => on && state.order[state.order.length - 1] === id);
}
