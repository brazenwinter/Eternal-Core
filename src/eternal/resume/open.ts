// Core 2.4.0: the Quick Resume page opens over whatever tab is showing, like Activities.
import { create } from "zustand";
import { useStore } from "../../store";

export const useQuickResumePage = create<{ open: boolean }>(() => ({ open: false }));

export function openQuickResumePage() {
  useStore.setState({ overlay: null, gameMenu: null });
  useQuickResumePage.setState({ open: true });
}

export function closeQuickResumePage() {
  useQuickResumePage.setState({ open: false });
}
